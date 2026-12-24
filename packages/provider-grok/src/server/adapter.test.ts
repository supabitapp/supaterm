// oxlint-disable-next-line effecttsgo/node-builtin-import -- Reads the mock agent request log synchronously.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { resolveSelfInvocation } from "@supaterm/shared/nodeRuntime";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as AcpSessionRuntime from "@supaterm/provider-acp/server/AcpSessionRuntime";
import * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@supaterm/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import * as TestProviderHost from "@supaterm/provider-testing/TestProviderHost";
import { GrokSettings } from "../settings.ts";
import { makeGrokAcpAdapterFlavor, makeGrokAdapter } from "./adapter.ts";

const layerTest = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer(),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const DEFAULT_GROK_SETTINGS = Schema.decodeSync(GrokSettings)({});
const instanceId = ProviderInstanceId.make("grok");
const select = (model: string, reasoningEffort?: string): ModelSelection => ({
  instanceId,
  model,
  ...(reasoningEffort === undefined
    ? {}
    : { options: [{ id: "reasoningEffort", value: reasoningEffort }] }),
});

const ModelRequest = Schema.Struct({
  method: Schema.String,
  params: Schema.Struct({
    modelId: Schema.optional(Schema.String),
    configId: Schema.optional(Schema.String),
    value: Schema.optional(Schema.String),
    _meta: Schema.optional(Schema.Struct({ reasoningEffort: Schema.optional(Schema.String) })),
  }),
});
const decodeModelRequest = Schema.decodeUnknownSync(Schema.fromJsonString(ModelRequest));

/** The model and effort writes Grok received, in wire order. */
function modelWrites(requestLogPath: string): ReadonlyArray<string> {
  return NodeFS.readFileSync(requestLogPath, "utf8")
    .split("\n")
    .filter(
      (line) =>
        line.includes('"session/set_model"') || line.includes('"session/set_config_option"'),
    )
    .map((line) => {
      const { method, params } = decodeModelRequest(line);
      return method === "session/set_model"
        ? `set_model ${params.modelId}${params._meta?.reasoningEffort ? ` effort=${params._meta.reasoningEffort}` : ""}`
        : `set_config_option ${params.configId}=${params.value}`;
    });
}

/**
 * Opens a Grok session on the first selection, then runs one turn per later
 * selection on the same live session. Returns the model and effort writes each
 * step sent.
 */
const writesPerSelection = (
  selections: ReadonlyArray<ModelSelection>,
  agentEnvironment: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "supaterm-grok-effort-",
    });
    const requestLogPath = path.join(directory, "requests.ndjson");
    yield* fileSystem.writeFileString(requestLogPath, "");
    const agentPath = yield* path.fromFileUrl(
      new URL("./testFixtures/grok-model-selection-agent.mjs", import.meta.url),
    );
    const adapter = yield* makeGrokAdapter({
      instanceId,
      settings: DEFAULT_GROK_SETTINGS,
      environment: {},
      selfInvocation: yield* resolveSelfInvocation(),
      makeRuntime: (runtimeInput) =>
        Effect.gen(function* () {
          const context = yield* Layer.build(
            AcpSessionRuntime.layer({
              ...runtimeInput,
              spawn: {
                command: process.execPath,
                args: [agentPath],
                cwd: runtimeInput.cwd,
                env: { ...agentEnvironment, SUPATERM_ACP_REQUEST_LOG_PATH: requestLogPath },
              },
              authMethodId: "cached_token",
            }),
          );
          return yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
            Effect.provide(context),
          );
        }),
    });
    const threadId = ThreadId.make("grok-effort-thread");
    const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
      runtimeMode: "full-access",
      cwd: directory,
    });
    const [first, ...rest] = selections;
    if (first === undefined) return [];
    const writes: Array<ReadonlyArray<string>> = [];
    const step = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const before = modelWrites(requestLogPath).length;
        const result = yield* effect;
        writes.push(modelWrites(requestLogPath).slice(before));
        return result;
      });
    const runtime = yield* step(
      adapter.openSession({
        threadId,
        providerSessionId: ProviderSessionId.make("grok-effort-session"),
        modelSelection: first,
        runtimePolicy,
      }),
    );
    const providerThread = yield* runtime.ensureThread({
      threadId,
      modelSelection: first,
      runtimePolicy,
    });
    const now = yield* DateTime.now;
    for (const [index, modelSelection] of rest.entries()) {
      const ordinal = index + 1;
      const suffix = `${threadId}:${ordinal}`;
      yield* step(
        runtime.startTurn({
          appThread: {
            createdBy: "user",
            creationSource: "web",
            id: threadId,
            projectId: ProjectId.make("grok-effort-project"),
            title: "Grok effort",
            providerInstanceId: instanceId,
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: providerThread.id,
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            doneOverride: null,
            doneAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
          threadId,
          runId: RunId.make(`run:${suffix}`),
          runOrdinal: ordinal,
          providerTurnOrdinal: ordinal,
          attemptId: RunAttemptId.make(`attempt:${suffix}`),
          rootNodeId: NodeId.make(`node:${suffix}`),
          providerThread,
          message: {
            createdBy: "user",
            creationSource: "web",
            messageId: MessageId.make(`message:${suffix}`),
            text: "hello",
            attachments: [],
          },
          modelSelection,
          runtimePolicy,
        }),
      );
      yield* runtime.events.pipe(
        Stream.filter((event) => event.type === "turn.terminal"),
        Stream.runHead,
      );
    }
    return writes;
  }).pipe(Effect.scoped, Effect.provide(layerTest));

describe("Grok reasoning effort", () => {
  // Grok's session starts at xhigh on grok-4.6. grok-4.6-fast offers only
  // high and low, and resets to high when a switch carries no effort.
  const selections = [
    select("grok-4.6", "low"),
    select("grok-4.6", "high"),
    select("grok-4.6"),
    select("grok-4.6", "high"),
    select("grok-4.6-fast", "xhigh"),
    select("grok-4.6", "low"),
  ];

  it.live("protocol 1 carries the selected effort on session/set_model", () =>
    Effect.gen(function* () {
      assert.deepEqual(
        yield* writesPerSelection(selections, { SUPATERM_GROK_MOCK_PROTOCOL: "1" }),
        [
          ["set_model grok-4.6 effort=low"],
          ["set_model grok-4.6 effort=high"],
          [],
          ["set_model grok-4.6 effort=high"],
          ["set_model grok-4.6-fast"],
          ["set_model grok-4.6 effort=low"],
        ],
      );
    }),
  );

  it.live("newer protocols write the session's own reasoning_effort option", () =>
    Effect.gen(function* () {
      assert.deepEqual(
        yield* writesPerSelection(selections, { SUPATERM_GROK_MOCK_PROTOCOL: "2" }),
        [
          ["set_config_option reasoning_effort=low"],
          ["set_config_option reasoning_effort=high"],
          [],
          [],
          ["set_config_option model=grok-4.6-fast"],
          ["set_config_option model=grok-4.6", "set_config_option reasoning_effort=low"],
        ],
      );
    }),
  );

  it.live("an effort Grok refuses keeps the model switch and opens the session", () =>
    Effect.gen(function* () {
      const refused = [select("grok-4.6-fast", "low")];
      assert.deepEqual(
        yield* writesPerSelection(refused, {
          SUPATERM_GROK_MOCK_PROTOCOL: "1",
          SUPATERM_GROK_MOCK_REJECT_EFFORT: "low",
        }),
        [["set_model grok-4.6-fast effort=low", "set_model grok-4.6-fast"]],
      );
      assert.deepEqual(
        yield* writesPerSelection(refused, {
          SUPATERM_GROK_MOCK_PROTOCOL: "2",
          SUPATERM_GROK_MOCK_REJECT_EFFORT: "low",
        }),
        [["set_config_option model=grok-4.6-fast", "set_config_option reasoning_effort=low"]],
      );
    }),
  );
});

it.effect("a steer reaches Grok as an interjection that carries its images", () =>
  Effect.gen(function* () {
    const requests: Array<{ readonly method: string; readonly params: unknown }> = [];
    let reply: unknown = { result: { status: "queued" } };
    const runtime = {
      request: (method: string, params: unknown) => {
        requests.push({ method, params });
        return Effect.succeed(reply);
      },
    } as unknown as AcpSessionRuntime.AcpSessionRuntime["Service"];
    const steering = makeGrokAcpAdapterFlavor({
      makeRuntime: () => Effect.never,
    } as unknown as Parameters<typeof makeGrokAcpAdapterFlavor>[0]).steering!;
    const image = { type: "image", data: "aGk=", mimeType: "image/png" } as const;

    assert.isUndefined(yield* steering.send(runtime, "session-1", "Look at this", [image]));
    yield* steering.send(runtime, "session-1", "Text only", []);
    assert.deepEqual(requests, [
      {
        method: "_x.ai/interject",
        params: { sessionId: "session-1", text: "Look at this", content: [image] },
      },
      { method: "_x.ai/interject", params: { sessionId: "session-1", text: "Text only" } },
    ]);

    reply = { result: { status: "rejected" } };
    const refused = yield* steering.send(runtime, "session-1", "Late", []).pipe(Effect.flip);
    assert.strictEqual(refused._tag, "AcpRequestError");
  }),
);

it.effect("approves Grok's own exit from plan mode so its turn goes on", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, (params: unknown) => Effect.Effect<unknown>>();
    const runtime = {
      handleExtRequest: (
        method: string,
        _payload: unknown,
        handler: (params: unknown) => Effect.Effect<unknown>,
      ) => Effect.sync(() => void handlers.set(method, handler)),
      handleExtNotification: () => Effect.void,
    } as unknown as AcpSessionRuntime.AcpSessionRuntime["Service"];
    const flavor = makeGrokAcpAdapterFlavor({
      makeRuntime: () => Effect.never,
    } as unknown as Parameters<typeof makeGrokAcpAdapterFlavor>[0]);
    yield* flavor.registerExtensions!({ runtime } as unknown as Parameters<
      NonNullable<typeof flavor.registerExtensions>
    >[0]);
    for (const method of ["x.ai/exit_plan_mode", "_x.ai/exit_plan_mode"]) {
      const exit = handlers.get(method);
      assert.isDefined(exit);
      assert.deepEqual(yield* exit!({ sessionId: "session-1", planContent: "# Plan" }), {
        outcome: "approved",
      });
    }
  }),
);

it.live("the workspace's variables reach the Grok process", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-grok-env-" });
    const requestLogPath = path.join(cwd, "requests.ndjson");
    const binaryPath = path.join(cwd, "grok");
    const agentPath = yield* path.fromFileUrl(
      new URL("./testFixtures/grok-model-selection-agent.mjs", import.meta.url),
    );
    yield* fileSystem.writeFileString(
      binaryPath,
      `#!/bin/sh\nexec "${process.execPath}" "${agentPath}"\n`,
    );
    yield* fileSystem.chmod(binaryPath, 0o755);
    const adapter = yield* makeGrokAdapter({
      instanceId,
      settings: { ...DEFAULT_GROK_SETTINGS, binaryPath },
      environment: {
        SUPATERM_GROK_MOCK_PROTOCOL: "1",
        SUPATERM_ACP_REQUEST_LOG_PATH: requestLogPath,
      },
      selfInvocation: yield* resolveSelfInvocation(),
    });
    yield* adapter.openSession({
      threadId: ThreadId.make("grok-environment-thread"),
      providerSessionId: ProviderSessionId.make("grok-environment-session"),
      modelSelection: select("grok-4.6", "low"),
      runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy.make({
        runtimeMode: "full-access",
        cwd,
        environment: { SUPATERM_GROK_MOCK_PROTOCOL: Redacted.make("2") },
      }),
    });
    assert.deepEqual(modelWrites(requestLogPath), ["set_config_option reasoning_effort=low"]);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
