import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  McpCapabilityUnavailableError,
  PreviewAutomationUnavailableError,
} from "@supaterm/contracts/previewAutomation";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as McpSchema from "effect/ai/McpSchema";

import * as McpInvocationContext from "./McpInvocationContext.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";

it.effect("reports other missing capabilities with the neutral error", () => {
  const invocation: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "provider-session-1",
    thread: {
      threadId: ThreadId.make("thread-1"),
      providerSessionId: "provider-session-1",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["preview"]),
    issuedAt: 1,
  };

  return Effect.gen(function* () {
    const error = yield* McpInvocationContext.requireMcpCapability("pull-requests").pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
      Effect.flip,
    );

    expect(error).toBeInstanceOf(McpCapabilityUnavailableError);
    expect(error).toMatchObject({
      capability: "pull-requests",
      threadId: invocation.thread?.threadId,
    });

    const scope = yield* McpInvocationContext.requireMcpCapability("preview").pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
    );
    expect(scope).toBe(invocation);
  });
});

it.effect("refuses thread-owned capabilities to a caller signed in from outside a thread", () => {
  const invocation: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "client:session-1",
    thread: undefined,
    client: { sessionId: "session-1", label: "Claude Code", access: "auto" },
    capabilities: new Set(["preview", "orchestration"]),
    issuedAt: 1,
  };

  return Effect.gen(function* () {
    const error = yield* McpInvocationContext.requireThreadMcpCapability("preview").pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
      Effect.flip,
    );
    expect(error).toBeInstanceOf(PreviewAutomationUnavailableError);
    expect(error).toMatchObject({ capability: "preview", environmentId: "environment-1" });
    expect(error.threadId).toBeUndefined();
  });
});

it("acts at an administrator's ceiling for a client approved above it", () => {
  const scope = (
    access: McpInvocationContext.McpClientCaller["access"],
    narrowedTo?: McpInvocationContext.ClientModes,
  ): McpInvocationContext.McpInvocationScope => ({
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "client:session-1",
    thread: undefined,
    client: { sessionId: "session-1", label: "Claude Code", access, narrowedTo },
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  });
  const modes = (invocation: McpInvocationContext.McpInvocationScope, ceiling?: "auto") =>
    McpInvocationContext.clientModeCeiling(
      McpInvocationContext.withRuntimeModeCeiling(invocation, ceiling).client,
    );

  expect(modes(scope("full-access"), "auto")).toEqual({ runtimeMode: "auto" });
  // A narrower request and the approved mode still win below the ceiling.
  expect(modes(scope("full-access", { runtimeMode: "approval-required" }), "auto")).toEqual({
    runtimeMode: "approval-required",
  });
  expect(modes(scope("auto-accept-edits"), "auto").runtimeMode).toBe("auto-accept-edits");
  expect(modes(scope("full-access")).runtimeMode).toBe("full-access");
});

it.effect("offers link tools only while policy allows links, and handoff only to threads", () => {
  const thread: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "provider-session-1",
    thread: {
      threadId: ThreadId.make("thread-1"),
      providerSessionId: "provider-session-1",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };
  const outside: McpInvocationContext.McpInvocationScope = {
    ...thread,
    thread: undefined,
    client: { sessionId: "session-1", label: "Claude Code", access: "auto" },
  };
  const offered = (scope: McpInvocationContext.McpInvocationScope) =>
    Effect.sync(() =>
      Object.values(OrchestratorToolkit.tools)
        .filter(
          (tool) =>
            Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen)?.({} as never) !==
            false,
        )
        .map((tool) => tool.name)
        .filter((name) => /environment_|handoff/u.test(name)),
    ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, scope));
  const links = [
    "supaterm_environment_links",
    "supaterm_environment_link",
    "supaterm_environment_unlink",
  ];

  return Effect.gen(function* () {
    expect(yield* offered({ ...thread, linkedEnvironments: true })).toEqual(
      expect.arrayContaining(["supaterm_thread_handoff", ...links]),
    );
    expect((yield* offered({ ...outside, linkedEnvironments: true })).toSorted()).toEqual(
      links.toSorted(),
    );
    expect(yield* offered({ ...thread, linkedEnvironments: false })).toEqual([]);
  });
});
