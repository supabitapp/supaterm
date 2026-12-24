import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderCapabilities,
  OrchestrationV2ThreadProjection,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as Effect from "effect/Effect";

import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import { CursorProviderCapabilities } from "@supaterm/provider-cursor/testing";
import { makeGrokAcpAdapterFlavor } from "@supaterm/provider-grok/testing";
import * as CommandPolicy from "./CommandPolicy.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";

const commandId = CommandId.make("command-policy-test");
const threadId = ThreadId.make("command-policy-thread");
const activeRunId = RunId.make("command-policy-active-run");
const activeAttemptId = RunAttemptId.make("command-policy-active-attempt");
const rootNodeId = NodeId.make("command-policy-root-node");
const userMessageId = MessageId.make("command-policy-user-message");

const baseCapabilities: OrchestrationV2ProviderCapabilities = CodexProviderCapabilities;

function capabilities(
  override: (current: OrchestrationV2ProviderCapabilities) => OrchestrationV2ProviderCapabilities,
): OrchestrationV2ProviderCapabilities {
  return override(baseCapabilities);
}

function dispatchProjection(
  sessionCapabilities?: OrchestrationV2ProviderCapabilities,
): OrchestrationV2ThreadProjection {
  const providerThreadId = ProviderThreadId.make("command-policy-provider-thread");
  const providerSessionId = ProviderSessionId.make("command-policy-provider-session");
  return {
    runs:
      sessionCapabilities === undefined
        ? []
        : [
            {
              id: activeRunId,
              status: "running",
              providerThreadId,
              activeAttemptId,
              rootNodeId,
              userMessageId,
            },
          ],
    providerTurns:
      sessionCapabilities === undefined
        ? []
        : [{ runAttemptId: activeAttemptId, nodeId: rootNodeId, ordinal: 1, status: "running" }],
    messages: [{ id: userMessageId, text: "first", attachments: [] }],
    providerThreads:
      sessionCapabilities === undefined ? [] : [{ id: providerThreadId, providerSessionId }],
    providerSessions:
      sessionCapabilities === undefined
        ? []
        : [{ id: providerSessionId, capabilities: sessionCapabilities }],
  } as unknown as OrchestrationV2ThreadProjection;
}

it("resolves automatic message delivery from authoritative provider capabilities", () => {
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      dispatchProjection(),
      { type: "start_immediately" },
      "auto",
    ),
    { type: "start_immediately" },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      dispatchProjection(baseCapabilities),
      { type: "start_immediately" },
      "auto",
    ),
    { type: "steer_active", targetRunId: activeRunId },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      dispatchProjection(
        capabilities((current) => ({
          ...current,
          turns: {
            ...current.turns,
            supportsActiveSteering: false,
            supportsQueuedMessages: true,
            supportsSteeringByInterruptRestart: true,
          },
        })),
      ),
      { type: "start_immediately" },
      "auto",
    ),
    { type: "queue_after_active" },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      dispatchProjection(
        capabilities((current) => ({
          ...current,
          turns: {
            ...current.turns,
            supportsActiveSteering: false,
            supportsQueuedMessages: false,
            supportsSteeringByInterruptRestart: true,
          },
        })),
      ),
      { type: "start_immediately" },
      "auto",
    ),
    { type: "restart_active", targetRunId: activeRunId },
  );
});

it.each(["preparing", "waiting"] as const)(
  "queues an automatic message while the run is %s",
  (status) => {
    const projection = dispatchProjection(baseCapabilities);
    assert.deepEqual(
      CommandPolicy.resolveMessageDispatchIntent(
        { ...projection, runs: projection.runs.map((run) => ({ ...run, status })) },
        { type: "start_immediately" },
        "auto",
      ),
      { type: "queue_after_active" },
    );
  },
);

it.each([
  { state: "interrupted", override: { status: "interrupted" } },
  { state: "failed", override: { status: "failed" } },
  { state: "cancelled", override: { status: "cancelled" } },
  { state: "previous-attempt", override: { runAttemptId: RunAttemptId.make("previous-attempt") } },
  { state: "child-node", override: { nodeId: NodeId.make("child-node") } },
] as const)("queues automatic delivery when the root provider turn is $state", ({ override }) => {
  const projection = dispatchProjection(baseCapabilities);
  const providerTurns = projection.providerTurns.map((turn) => ({ ...turn, ...override }));
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      { ...projection, providerTurns },
      { type: "start_immediately" },
      "auto",
    ),
    { type: "queue_after_active" },
  );
  for (const deliveryIntent of ["steer", "restart"] as const) {
    assert.deepEqual(
      CommandPolicy.resolveMessageDispatchIntent(
        { ...projection, providerTurns },
        { type: "start_immediately" },
        deliveryIntent,
      ),
      {
        type: deliveryIntent === "steer" ? "steer_active" : "restart_active",
        targetRunId: activeRunId,
      },
    );
  }
});

it.each([
  { earlierStatus: "completed", latestStatus: "pending", expected: "queue_after_active" },
  { earlierStatus: "pending", latestStatus: "running", expected: "steer_active" },
] as const)(
  "uses the latest root provider turn when it is $latestStatus",
  ({ earlierStatus, latestStatus, expected }) => {
    const projection = dispatchProjection(baseCapabilities);
    const turn = projection.providerTurns[0]!;
    for (const providerTurns of [
      [
        { ...turn, ordinal: 1, status: earlierStatus },
        { ...turn, ordinal: 2, status: latestStatus },
      ],
      [
        { ...turn, ordinal: 2, status: latestStatus },
        { ...turn, ordinal: 1, status: earlierStatus },
      ],
    ]) {
      assert.deepEqual(
        CommandPolicy.resolveMessageDispatchIntent(
          { ...projection, providerTurns },
          { type: "start_immediately" },
          "auto",
        ),
        expected === "steer_active"
          ? { type: "steer_active", targetRunId: activeRunId }
          : { type: "queue_after_active" },
      );
    }
  },
);

it.each([
  { status: "running", expected: "steer_active" },
  { status: "waiting", expected: "steer_active" },
  { status: "preparing", expected: "queue_after_active" },
  { status: "starting", expected: "queue_after_active" },
] as const)("resolves completed-turn delivery while the run is $status", ({ status, expected }) => {
  const projection = dispatchProjection(baseCapabilities);
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      {
        ...projection,
        runs: projection.runs.map((run) => ({ ...run, status })),
        providerTurns: projection.providerTurns.map((turn) => ({ ...turn, status: "completed" })),
      },
      { type: "start_immediately" },
      "auto",
    ),
    expected === "steer_active"
      ? { type: "steer_active", targetRunId: activeRunId }
      : { type: "queue_after_active" },
  );
});

// regression: #26695 an interrupt-restart steer cancels Copilot's background agents
it("queues a steer for a provider that cannot steer either way", () => {
  const projection = dispatchProjection(
    capabilities((current) => ({
      ...current,
      turns: {
        ...current.turns,
        supportsActiveSteering: false,
        supportsSteeringByInterruptRestart: false,
        supportsQueuedMessages: true,
      },
    })),
  );
  for (const deliveryIntent of ["auto", "steer"] as const) {
    assert.deepEqual(
      CommandPolicy.resolveMessageDispatchIntent(
        projection,
        { type: "start_immediately" },
        deliveryIntent,
      ),
      { type: "queue_after_active" },
    );
  }
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(projection, {
      type: "steer_active",
      targetRunId: activeRunId,
    }),
    { type: "queue_after_active" },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      projection,
      { type: "start_immediately" },
      "restart",
    ),
    { type: "restart_active", targetRunId: activeRunId },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(projection, {
      type: "steer_active",
      targetRunId: RunId.make("command-policy-missing-run"),
    }),
    { type: "steer_active", targetRunId: RunId.make("command-policy-missing-run") },
  );
});

// regression: #27014 a Grok follow-up cancels the foreground tool the user wanted to finish
it("does not steer a Grok follow-up by interrupting its running turn", () => {
  const grok = makeGrokAcpAdapterFlavor({
    makeRuntime: () => Effect.never,
  } as unknown as Parameters<typeof makeGrokAcpAdapterFlavor>[0]).capabilities;
  const projection = dispatchProjection(grok);
  for (const deliveryIntent of ["auto", "steer"] as const) {
    const mode = CommandPolicy.resolveMessageDispatchIntent(
      projection,
      { type: "start_immediately" },
      deliveryIntent,
    );
    assert.isFalse(
      mode.type === "steer_active" && !grok.turns.supportsActiveSteering,
      `${deliveryIntent} follow-up resolved to ${mode.type} by interrupt-restart`,
    );
  }
});

// regression: #37326 a steered Grok follow-up waits for the turn to end instead of interjecting
it("steers a Grok follow-up into its running turn without restarting it", () => {
  const grok = makeGrokAcpAdapterFlavor({
    makeRuntime: () => Effect.never,
  } as unknown as Parameters<typeof makeGrokAcpAdapterFlavor>[0]).capabilities;
  const mode = CommandPolicy.resolveMessageDispatchIntent(
    dispatchProjection(grok),
    { type: "start_immediately" },
    "steer",
  );
  assert.strictEqual(mode.type, "steer_active");
  assert.isTrue(grok.turns.supportsActiveSteering);
});

// regression: #32606 a slash command steered into a running turn replaced the task
it.each([
  ["/compact", { type: "queue_after_active" }],
  ["/home/me/x.ts fails", { type: "steer_active", targetRunId: activeRunId }],
] as const)("steers %j only when it is not a slash command", (text, expected) => {
  const projection = dispatchProjection(baseCapabilities);
  for (const deliveryIntent of ["auto", "steer"] as const) {
    assert.deepEqual(
      CommandPolicy.resolveMessageDispatch(projection, {
        dispatchMode: { type: "start_immediately" },
        deliveryIntent,
        text,
        attachments: [],
      }),
      expected,
    );
  }
});

it.each(["/compact"])("queues a steer sent while %s runs", (text) => {
  const projection = dispatchProjection(baseCapabilities);
  const maintenance = {
    ...projection,
    messages: [{ id: userMessageId, text, attachments: [] }],
  } as unknown as OrchestrationV2ThreadProjection;
  for (const deliveryIntent of ["auto", "steer"] as const) {
    assert.deepEqual(
      CommandPolicy.resolveMessageDispatchIntent(
        maintenance,
        { type: "start_immediately" },
        deliveryIntent,
      ),
      { type: "queue_after_active" },
    );
  }
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(maintenance, {
      type: "steer_active",
      targetRunId: activeRunId,
    }),
    { type: "queue_after_active" },
  );
  assert.deepEqual(
    CommandPolicy.resolveMessageDispatchIntent(
      maintenance,
      { type: "start_immediately" },
      "restart",
    ),
    { type: "restart_active", targetRunId: activeRunId },
  );
});

const layer = it.layer(CommandPolicy.layer);

layer("CommandPolicyV2", (it) => {
  it.effect("falls back to portable context when Cursor cannot fork natively", () =>
    Effect.gen(function* () {
      const policy = yield* CommandPolicy.CommandPolicyV2;

      const result = yield* policy.decideForkExecution({
        commandId,
        threadId,
        providerInstanceId: ProviderInstanceId.make("cursor"),
        capabilities: CursorProviderCapabilities,
        sameProvider: true,
        hasStrongNativeSource: true,
        hasNativeTurnBoundary: false,
        sourceRunStatus: "completed",
        fromSpecificTurn: true,
        sourceBusy: false,
      });

      assert.equal(result, "portable_context");
    }),
  );

  it.effect.each([
    {
      provider: "codex",
      capabilities: CodexProviderCapabilities,
      hasNativeTurnBoundary: true,
      busyStrategy: "native_fork",
    },
    {
      provider: "codex without busy forks",
      capabilities: {
        ...CodexProviderCapabilities,
        threads: { ...CodexProviderCapabilities.threads, forkWhileSourceActive: "none" },
      },
      hasNativeTurnBoundary: true,
      busyStrategy: "portable_context",
    },
    {
      provider: "codex",
      capabilities: CodexProviderCapabilities,
      hasNativeTurnBoundary: false,
      busyStrategy: "portable_context",
    },
    {
      provider: "codex with live forks",
      capabilities: {
        ...CodexProviderCapabilities,
        threads: { ...CodexProviderCapabilities.threads, forkWhileSourceActive: "live" },
      },
      hasNativeTurnBoundary: false,
      busyStrategy: "native_fork",
    },
    {
      provider: "claudeAgent",
      capabilities: ClaudeProviderCapabilities,
      hasNativeTurnBoundary: false,
      busyStrategy: "native_fork",
    },
  ] satisfies ReadonlyArray<{
    provider: string;
    capabilities: OrchestrationV2ProviderCapabilities;
    hasNativeTurnBoundary: boolean;
    busyStrategy: CommandPolicy.ForkExecutionPolicyV2;
  }>)(
    "forks a busy $provider source with hasNativeTurnBoundary=$hasNativeTurnBoundary as $busyStrategy",
    ({ capabilities, hasNativeTurnBoundary, busyStrategy }) =>
      Effect.gen(function* () {
        const policy = yield* CommandPolicy.CommandPolicyV2;
        const decide = (sourceBusy: boolean) =>
          policy.decideForkExecution({
            commandId,
            threadId,
            providerInstanceId: ProviderInstanceId.make("custom-instance"),
            capabilities,
            sameProvider: true,
            hasStrongNativeSource: true,
            hasNativeTurnBoundary,
            sourceRunStatus: "completed",
            fromSpecificTurn: true,
            sourceBusy,
          });

        assert.equal(yield* decide(false), "native_fork");
        assert.equal(yield* decide(true), busyStrategy);
      }),
  );
});
