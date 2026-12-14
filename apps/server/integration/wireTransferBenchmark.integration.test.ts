// oxlint-disable effecttsgo/node-builtin-import -- Measures real local HTTP, SSE, and WebSocket sockets.
import * as NodeHttp from "node:http";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthEnvironmentScope,
  CALM_HOST_PRESSURE,
  type HostPressure,
  type RelayConnectionInfo,
  AuthOrchestrationReadScope,
  AuthSessionId,
  CheckpointId,
  CheckpointScopeId,
  CommandId,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ShellResumable,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadHistoryPage,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  PullRequestDiffResult,
  RunId,
  SERVER_SETTINGS_DEFAULTS_DIGEST,
  SourceControlProviderKind,
  ThreadId,
  TurnItemId,
  WS_METHODS,
  type EnvironmentOrchestrationShellSnapshotQuery,
  type EnvironmentOrchestrationThreadBoundedSnapshotQuery,
  type EnvironmentOrchestrationThreadHistoryQuery,
  type IsoDateTime,
  type ModelCapabilities,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2SubscribeShellInput,
  type OrchestrationV2SubscribeThreadInput,
  type OrchestrationV2ThreadStreamItem,
  type ProjectEntry,
  type PullRequestDiffInput,
  type ResourceMonitorProcessSample,
  type ResourceMonitorSnapshotEvent,
  type ReviewDiffPreviewResult,
  type ServerConfigStreamEvent,
  type ServerProvider,
  type TerminalAttachStreamEvent,
  type VcsStatusLocalResult,
  type VcsStatusRemoteResult,
  type VcsStatusStreamEvent,
  type WsSubscribeServerConfigRpc,
} from "@supaterm/contracts";
import { KEYBINDINGS_DEFAULTS_DIGEST } from "@supaterm/shared/keybindings";
import * as PtyAdapter from "@supaterm/shared/PtyAdapter";
import { SpawnExecutableResolution } from "@supaterm/shared/shell";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../src/orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServer } from "effect/http";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as AssetSigner from "../src/assets/AssetSigner.ts";
import * as WorkspacePreviewRevisions from "../src/assets/WorkspacePreviewRevisions.ts";
import * as EnvironmentAuth from "../src/auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../src/auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../src/background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../src/background/HostPowerMonitor.ts";
import * as ServerConfigModule from "../src/config.ts";
import * as DirectEndpoints from "../src/environment/DirectEndpoints.ts";
import * as RemoteOpenTargets from "../src/environment/RemoteOpenTargets.ts";
import * as ServerEnvironment from "../src/environment/ServerEnvironment.ts";
import * as EnvironmentTheme from "../src/environmentTheme.ts";
import { eventStreamResponse } from "../src/eventStreamResponse.ts";
import * as GitWorkflowService from "../src/git/GitWorkflowService.ts";
import * as ServerHttp from "../src/http.ts";
import * as Keybindings from "../src/keybindings.ts";
import * as CommandOutputHub from "../src/orchestration-v2/CommandOutputHub.ts";
import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import * as OrchestrationHttp from "../src/orchestration-v2/http.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ThreadViewers from "../src/orchestration-v2/ThreadViewers.ts";
import * as OrchestrationEventStore from "../src/persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";
import * as ManagedPolicy from "../src/policy/ManagedPolicy.ts";
import * as ExternalLauncher from "../src/process/externalLauncher.ts";
import * as ProcessRunner from "../src/processRunner.ts";
import * as ManagedProjectFolders from "../src/project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../src/project/ProjectEnrichmentService.ts";
import * as ProjectService from "../src/project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../src/provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../src/provider/ProviderRegistry.ts";
import * as PullRequestHttp from "../src/pullRequest/http.ts";
import * as PullRequestService from "../src/pullRequest/PullRequestService.ts";
import * as DesktopTelemetryReceiver from "../src/resourceTelemetry/DesktopTelemetryReceiver.ts";
import * as HostResources from "../src/resourceTelemetry/HostResources.ts";
import * as NativeTelemetryClient from "../src/resourceTelemetry/NativeTelemetryClient.ts";
import * as ResourceAttribution from "../src/resourceTelemetry/ResourceAttribution.ts";
import * as ResourceTelemetry from "../src/resourceTelemetry/ResourceTelemetry.ts";
import * as ReviewService from "../src/review/ReviewService.ts";
import * as ServerLifecycleEvents from "../src/serverLifecycleEvents.ts";
import * as ServerRuntimeStartup from "../src/serverRuntimeStartup.ts";
import * as ServerSettings from "../src/serverSettings.ts";
import * as TerminalManager from "../src/terminal/Manager.ts";
import * as VcsAutomaticFetchInterval from "../src/vcs/VcsAutomaticFetchInterval.ts";
import * as VcsStatusBroadcaster from "../src/vcs/VcsStatusBroadcaster.ts";
import * as WorkspaceEntries from "../src/workspace/WorkspaceEntries.ts";
import * as Ws from "../src/ws.ts";
import { layerSocketServices } from "../src/ws.testkit.ts";
import * as ProviderReplayHarness from "../src/orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ProviderAdapterRegistry from "../src/orchestration-v2/ProviderAdapterRegistry.ts";
import * as RelayAccess from "../src/relay/RelayAccess.ts";
import {
  diffWebSocketTransferTotals,
  measureHttpGet,
  measureHttpPost,
  openMeasuredWsClient,
  type HttpTransferMeasurement,
  type MeasuredWsClient,
} from "./NetworkTransferMeasurement.integration.ts";
import {
  FLEET_PROJECT_IDENTITY,
  fleetProjectCreated,
  shellFleetEvents,
  threadCreated,
  turnEvents,
} from "./TransferBudgetV2Fixture.integration.ts";
import {
  WIRE_BENCHMARK_BUCKETS,
  buildWireTransferBenchmarkReport,
  formatWireBenchmarkJson,
  formatWireBenchmarkMarkdown,
  httpScenarioInput,
  wireTransferBenchmarkViolations,
  wsScenarioInput,
  type WireModeRun,
  type WireScenarioInput,
  type WireTransportMode,
} from "./WireTransferBenchmarkReport.integration.ts";

const CLIENT_BOUNDED_OPT_INS = {
  compactTurnItems: "1",
  compactItemBodies: "1",
  dedupeBodies: "1",
  compactIds: "1",
  deferWork: "1",
  deferTurns: "1",
  pruneOffWindowMessages: "1",
} satisfies Required<typeof EnvironmentOrchestrationThreadBoundedSnapshotQuery.Type>;
const CLIENT_HISTORY_OPT_INS = {
  dedupeBodies: "1",
  compactIds: "1",
  compactItemBodies: "1",
  deferWork: "1",
  deferTurns: "1",
} satisfies Required<
  Omit<
    typeof EnvironmentOrchestrationThreadHistoryQuery.Type,
    "cursor" | "throughEntryId" | "throughStart" | "view" | "detach"
  >
>;
const CLIENT_SHELL_OPT_INS = {
  omitIdleSubagents: "1",
  omitOlderDone: "1",
  compactShell: "1",
  compactIds: "1",
} satisfies Required<Omit<typeof EnvironmentOrchestrationShellSnapshotQuery.Type, "resumeFrom">>;
const CLIENT_THREAD_SUBSCRIPTION = {
  requestCompletionMarker: true,
  acceptBoundedSnapshot: true,
  acceptDeferredWork: true,
  acceptDeferredTurns: true,
  acceptCompactTurnItems: true,
  acceptCompactItemBodies: true,
  acceptCompactIds: true,
  acceptDedupedBodies: true,
  acceptTextDeltas: true,
  acceptPrunedOffWindowMessages: true,
} satisfies Required<Omit<OrchestrationV2SubscribeThreadInput, "threadId" | "afterSequence">>;
const CLIENT_SHELL_SUBSCRIPTION = {
  requestCompletionMarker: true,
  omitIdleSubagents: true,
  omitOlderDone: true,
  compactShell: true,
  compactIds: true,
  acceptShellDeltas: true,
} satisfies Required<
  Omit<
    OrchestrationV2SubscribeShellInput,
    "afterSequence" | "httpSnapshotFallback" | "knownProjectIdentities"
  >
>;
const CLIENT_SERVER_CONFIG_OPT_INS = {
  omitKeybindings: false,
  keybindingsOverridesOnly: true,
  keybindingsDefaultsDigest: KEYBINDINGS_DEFAULTS_DIGEST,
  sparseSettings: true,
  settingsDefaultsDigest: SERVER_SETTINGS_DEFAULTS_DIGEST,
  environmentThemes: true,
  hostPressure: true,
  workspaceSnapshotsOnDemand: true,
  providerCatalogsOnDemand: true,
  providerCatalogDigests: true,
  providerStatusDeltas: true,
  modelCapabilityProfiles: true,
  discoveryDeltas: true,
  checkStampDeltas: true,
} satisfies Required<typeof WsSubscribeServerConfigRpc.payloadSchema.Type>;

const query = (optIns: Readonly<Record<string, string>>) => new URLSearchParams(optIns).toString();
const CLIENT_BOUNDED_QUERY = query(CLIENT_BOUNDED_OPT_INS);
const CLIENT_HISTORY_QUERY = query(CLIENT_HISTORY_OPT_INS);
const CLIENT_SHELL_QUERY = query(CLIENT_SHELL_OPT_INS);

const decodeBoundedSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot)),
);
const decodeHistoryPage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage)),
);
const decodeShellSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot)),
);
const decodeShellResumable = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ShellResumable)),
);
const decodePullRequestDiff = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(PullRequestDiffResult)),
);

const BENCH_ENV_ID = EnvironmentId.make("wire-benchmark-env");
const BENCH_PROJECT_ID = ProjectId.make("transfer-project");
const FOLDED_THREAD_ID = ThreadId.make("bench-folded-thread");
const RUNNING_THREAD_ID = ThreadId.make("bench-running-thread");
const STREAM_THREAD_ID = ThreadId.make("bench-stream-thread");
const TERMINAL_THREAD_ID = ThreadId.make("bench-terminal-thread");
const BENCH_WORKSPACE_ROOT = "/workspace/supaterm-bench";
const FIXED_ISO: IsoDateTime = "2026-06-01T12:00:00.000Z";
const FIXED_TIME = DateTime.makeUnsafe("2026-06-01T12:00:00.000Z");
const REFRESHED_ISO_A: IsoDateTime = "2026-06-01T12:01:00.000Z";
const CODEX_PROVIDER = ProviderDriverKind.make("codex");
const CLAUDE_PROVIDER = ProviderDriverKind.make("claudeAgent");

const SHARED_MODEL_CAPABILITIES: ModelCapabilities = {
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Reasoning effort",
      description: "Controls how much thinking budget the model spends before answering.",
      type: "select",
      role: "reasoning",
      currentValue: "high",
      options: [
        { id: "low", label: "Low", description: "Fast responses for simple edits" },
        { id: "medium", label: "Medium", description: "Balanced reasoning and speed" },
        { id: "high", label: "High", description: "Deep multi-file reasoning", isDefault: true },
        { id: "xhigh", label: "Extra high", description: "Maximum deliberation for hard bugs" },
      ],
    },
    {
      id: "fastMode",
      label: "Fast mode",
      description: "Prefer lower latency decoding when available on this provider.",
      type: "boolean",
      currentValue: false,
    },
  ],
};

function makeBenchmarkProviders(
  checkedAt: IsoDateTime,
  overrides?: { readonly cursorDegraded?: boolean },
): ReadonlyArray<ServerProvider> {
  const drivers = [
    { driver: "codex", displayName: "Codex", version: "0.98.0", modelPrefix: "gpt-5" },
    { driver: "claudeAgent", displayName: "Claude", version: "2.1.40", modelPrefix: "claude-4" },
    { driver: "cursor", displayName: "Cursor", version: "1.5.3", modelPrefix: "composer" },
    { driver: "opencode", displayName: "OpenCode", version: "1.3.15", modelPrefix: "opencode" },
    {
      driver: "antigravity",
      displayName: "Antigravity",
      version: "2.0.1",
      modelPrefix: "gemini-3",
    },
  ] as const;

  return drivers.map(({ driver, displayName, version, modelPrefix }) => {
    const degraded = driver === "cursor" && overrides?.cursorDegraded === true;
    return {
      instanceId: ProviderInstanceId.make(driver),
      driver: ProviderDriverKind.make(driver),
      displayName,
      enabled: true,
      installed: true,
      version,
      status: degraded ? "warning" : "ready",
      ...(degraded ? { message: "Rate limit approaching on secondary endpoint." } : {}),
      auth: { status: "authenticated", label: `${displayName} account` },
      checkedAt,
      models: Array.from({ length: 8 }, (_, index) => ({
        slug: `${modelPrefix}-variant-${index + 1}`,
        name: `${displayName} Model ${index + 1}`,
        shortName: `M${index + 1}`,
        isCustom: false,
        ...(index === 0 ? { isDefault: true } : {}),
        capabilities: SHARED_MODEL_CAPABILITIES,
      })),
      slashCommands: Array.from({ length: 6 }, (_, index) => ({
        name: `/${driver}-cmd-${index + 1}`,
        description: `Run ${displayName} workflow command ${index + 1}`,
      })),
      skills: Array.from({ length: 6 }, (_, index) => ({
        name: `${driver}-skill-${index + 1}`,
        description: `Workspace helper skill ${index + 1} for ${displayName}`,
        path: `${BENCH_WORKSPACE_ROOT}/.agents/skills/${driver}-${index + 1}/SKILL.md`,
        enabled: true,
      })),
    } satisfies ServerProvider;
  });
}

function makeRichMultiTurnThreadBatches(input: {
  readonly threadId: ThreadId;
  readonly completedTurns: number;
  readonly leaveLastTurnRunning: boolean;
}): ReadonlyArray<ReadonlyArray<OrchestrationV2DomainEvent>> {
  const providerInstanceId = ProviderInstanceId.make("claudeAgent");
  const modelSelection = {
    instanceId: providerInstanceId,
    model: "claude-sonnet-4-6",
  };
  const batches: Array<ReadonlyArray<OrchestrationV2DomainEvent>> = [
    [
      threadCreated(CLAUDE_PROVIDER, input.threadId, {
        projectId: BENCH_PROJECT_ID,
        title: input.leaveLastTurnRunning ? "Long running audit" : "Folded multi-turn audit",
      }),
    ],
  ];
  let ordinal = 1;
  let eventIndex = 0;
  const nextEventId = () => EventId.make(`${input.threadId}:ev:${++eventIndex}`);
  const at = (seconds: number) =>
    DateTime.makeUnsafe(DateTime.toEpochMillis(FIXED_TIME) + seconds * 1_000);

  const totalTurns = input.completedTurns + (input.leaveLastTurnRunning ? 1 : 0);
  for (let turn = 0; turn < totalTurns; turn++) {
    const isRunningTurn = input.leaveLastTurnRunning && turn === totalTurns - 1;
    const runId = RunId.make(`run:thread:${input.threadId}:ordinal:${turn + 1}`);
    const nodeId = NodeId.make(`node:run:${encodeURIComponent(runId)}:root`);
    const providerThreadId = ProviderThreadId.make(
      `provider-thread:provider:claudeAgent:native-thread:${encodeURIComponent(`pending:${runId}`)}`,
    );
    const providerTurnId = ProviderTurnId.make(
      `provider-turn:provider:claudeAgent:native-turn:${encodeURIComponent(`turn:run-attempt:${encodeURIComponent(runId)}:attempt:1`)}`,
    );
    const userMessageId = MessageId.make(`${input.threadId}:u:${turn}`);
    const events: OrchestrationV2DomainEvent[] = [];
    const baseSec = turn * 180;
    const runStartAt = at(baseSec);
    const common = (occurredAt: DateTime.Utc) => ({
      threadId: input.threadId,
      runId,
      nodeId,
      driver: CLAUDE_PROVIDER,
      providerInstanceId,
      occurredAt,
    });
    const runRecord = {
      id: runId,
      threadId: input.threadId,
      ordinal: turn + 1,
      providerInstanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId,
      rootNodeId: nodeId,
      activeAttemptId: null,
      status: "running" as const,
      requestedAt: runStartAt,
      startedAt: runStartAt,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    };
    const itemBase = (idSuffix: string, title: string | null, timestamp: DateTime.Utc) => ({
      id: TurnItemId.make(
        `turn-item:provider:claudeAgent:native-item:${input.threadId}_${turn}_${idSuffix}`,
      ),
      threadId: input.threadId,
      runId,
      nodeId,
      providerThreadId,
      providerTurnId,
      nativeItemRef: {
        driver: CLAUDE_PROVIDER,
        nativeId: `${input.threadId}_${turn}_${idSuffix}`,
        strength: "strong" as const,
      },
      parentItemId: null,
      ordinal: ordinal++,
      status: "completed" as const,
      title,
      startedAt: timestamp,
      completedAt: timestamp,
      updatedAt: timestamp,
    });

    const userText = `Turn ${turn + 1}: inspect the transport layer, isolate repeated serialization work, and verify compression ratios across routes.`;
    events.push(
      { ...common(runStartAt), id: nextEventId(), type: "run.created", payload: runRecord },
      {
        ...common(at(baseSec + 2)),
        id: nextEventId(),
        type: "message.updated",
        payload: {
          id: userMessageId,
          threadId: input.threadId,
          runId,
          nodeId,
          role: "user",
          text: userText,
          attachments: [],
          streaming: false,
          createdAt: at(baseSec + 2),
          updatedAt: at(baseSec + 2),
          createdBy: "user",
          creationSource: "web",
        },
      },
      {
        ...common(at(baseSec + 2)),
        id: nextEventId(),
        type: "turn-item.updated",
        payload: {
          ...itemBase("prompt", null, at(baseSec + 2)),
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: userMessageId,
          inputIntent: "turn_start",
          text: userText,
          attachments: [],
        },
      },
    );

    const isFinalTurn = turn === totalTurns - 1;
    const stepCount = isRunningTurn ? 175 : isFinalTurn ? 90 : 16;
    for (let step = 0; step < stepCount; step++) {
      const sec = baseSec + 5 + step * 6;
      const reasoningBody = [
        `## Step ${step + 1} analysis for turn ${turn + 1}`,
        `Inspecting socket payload framing, schema defaults, and projection joins for segment ${step + 1}.`,
        ...Array.from(
          { length: 10 },
          (_, line) =>
            `- Observation ${turn}.${step}.${line}: field repetition across turn items and snapshots contributes measurable serialized overhead on both compressed and raw transports.`,
        ),
      ].join("\n");

      events.push(
        {
          ...common(at(sec)),
          id: nextEventId(),
          type: "turn-item.updated",
          payload: {
            ...itemBase(`r_${step}`, "Reasoning", at(sec)),
            type: "reasoning",
            text: reasoningBody,
            streaming: false,
          },
        },
        {
          ...common(at(sec + 1)),
          id: nextEventId(),
          type: "turn-item.updated",
          payload: {
            ...itemBase(`cmd_${step}`, `Inspect module ${step + 1}`, at(sec + 1)),
            type: "command_execution",
            input: `rg -n "serialize|encode" apps/server/src/module-${step + 1}.ts`,
            output: `apps/server/src/module-${step + 1}.ts:42: encodeWirePayload\n`.repeat(30),
            exitCode: 0,
          },
        },
      );

      if (step % 2 === 0) {
        const subagentResult = [
          `Subagent audit ${turn + 1}.${step + 1} completed across 14 source modules.`,
          ...Array.from(
            { length: 12 },
            (_, row) =>
              `Finding ${turn}.${step}.${row}: apps/server/src/area-${row}.ts emits verbose default properties and repeated object metadata.`,
          ),
        ].join("\n");
        events.push({
          ...common(at(sec + 2)),
          id: nextEventId(),
          type: "turn-item.updated",
          payload: {
            ...itemBase(`sub_${step}`, `Wire auditor ${turn + 1}.${step + 1}`, at(sec + 2)),
            type: "subagent",
            subagentId: NodeId.make(`${input.threadId}:subnode:${turn}:${step}`),
            origin: "app_owned",
            driver: CLAUDE_PROVIDER,
            providerInstanceId,
            childThreadId: null,
            prompt: `Audit wire serialization overhead in package slice ${step + 1}.`,
            result: subagentResult,
          },
        });
      }

      if (step % 2 === 1) {
        const midMsgId = MessageId.make(`${input.threadId}:am:${turn}:${step}`);
        const progressText = [
          `Intermediate progress update ${turn + 1}.${step + 1}: completed pass over batch ${step + 1}.`,
          `Found duplicated fields across projection snapshots, message lists, and turn item payloads that can be omitted or compacted.`,
          `Continuing to the next subsystem before finalizing the turn summary.`,
        ].join(" ");
        events.push(
          {
            ...common(at(sec + 3)),
            id: nextEventId(),
            type: "message.updated",
            payload: {
              id: midMsgId,
              threadId: input.threadId,
              runId,
              nodeId,
              role: "assistant",
              text: progressText,
              attachments: [],
              streaming: false,
              createdAt: at(sec + 3),
              updatedAt: at(sec + 3),
              createdBy: "agent",
              creationSource: "web",
            },
          },
          {
            ...common(at(sec + 3)),
            id: nextEventId(),
            type: "turn-item.updated",
            payload: {
              ...itemBase(`ami_${step}`, null, at(sec + 3)),
              type: "assistant_message",
              messageId: midMsgId,
              text: progressText,
              streaming: false,
            },
          },
        );
      }

      if (step === 2 || step === stepCount - 1) {
        const cpId = CheckpointId.make(`${input.threadId}:cp:${turn}:${step}`);
        const files = Array.from({ length: 12 }, (_, fileIndex) => ({
          path: `apps/server/src/subsystem-${turn}/file-${step}-${fileIndex}.ts`,
          kind: "modified" as const,
          additions: 14 + fileIndex,
          deletions: 6 + (fileIndex % 5),
        }));
        events.push({
          ...common(at(sec + 4)),
          id: nextEventId(),
          type: "turn-item.updated",
          payload: {
            ...itemBase(`cpi_${step}`, "Checkpoint", at(sec + 4)),
            type: "checkpoint",
            checkpointId: cpId,
            scopeId: CheckpointScopeId.make(`${input.threadId}:scope`),
            files,
          },
        });
      }
    }

    if (!isRunningTurn) {
      const finalAt = at(baseSec + 170);
      const finalMsgId = MessageId.make(`${input.threadId}:final:${turn}`);
      const finalText = `Completed turn ${turn + 1}: audited ${stepCount} slices, recorded checkpoints, and verified wire invariants across HTTP and WebSocket routes.`;
      events.push(
        {
          ...common(finalAt),
          id: nextEventId(),
          type: "message.updated",
          payload: {
            id: finalMsgId,
            threadId: input.threadId,
            runId,
            nodeId,
            role: "assistant",
            text: finalText,
            attachments: [],
            streaming: false,
            createdAt: finalAt,
            updatedAt: finalAt,
            createdBy: "agent",
            creationSource: "web",
          },
        },
        {
          ...common(finalAt),
          id: nextEventId(),
          type: "turn-item.updated",
          payload: {
            ...itemBase("final", null, finalAt),
            type: "assistant_message",
            messageId: finalMsgId,
            text: finalText,
            streaming: false,
          },
        },
        {
          ...common(at(baseSec + 173)),
          id: nextEventId(),
          type: "run.updated",
          payload: { ...runRecord, status: "completed", completedAt: at(baseSec + 173) },
        },
      );
    }
    batches.push(events);
  }
  return batches;
}

function makeUnifiedPrDiff(fileCount: number, hunksPerFile = 3): string {
  return Array.from({ length: fileCount }, (_, fileIndex) => {
    const file = `apps/server/src/subsystem/handler-${String(fileIndex + 1).padStart(2, "0")}.ts`;
    const hunks = Array.from({ length: hunksPerFile }, (_, hunk) => {
      const start = 20 + hunk * 35;
      return [
        `@@ -${start},5 +${start},6 @@ export function handleRequest${fileIndex}_${hunk}(payload: WirePayload) {`,
        `   const cursor = payload.cursor ?? null;`,
        `-  const serialized = encodeLegacyEnvelope(payload, cursor);`,
        `-  return emitRawResponse(serialized);`,
        `+  const compacted = compactWireEnvelope(payload, { cursor, omitDefaults: true });`,
        `+  const encoded = encodeNegotiatedPayload(compacted);`,
        `+  return emitCompressedResponse(encoded);`,
        `   // preserve backwards-compatible framing for older clients`,
        ` }`,
      ].join("\n");
    }).join("\n");
    return `diff --git a/${file} b/${file}\nindex 1111111..2222222 100644\n--- a/${file}\n+++ b/${file}\n${hunks}`;
  }).join("\n");
}

function makeReviewDiffPreviewFixture(cwd: string): ReviewDiffPreviewResult {
  const fileCount = 12;
  const diff = makeUnifiedPrDiff(fileCount, 10);
  const files = Array.from({ length: fileCount }, (_, fileIndex) => ({
    path: `apps/server/src/subsystem/handler-${String(fileIndex + 1).padStart(2, "0")}.ts`,
    previousPath: null,
    changeType: "change" as const,
    additions: 30,
    deletions: 20,
  }));
  return {
    cwd,
    generatedAt: FIXED_TIME,
    sources: [
      {
        id: "working-tree",
        kind: "working-tree",
        title: "Working Tree",
        baseRef: null,
        headRef: null,
        diff,
        diffHash: "bench-review-diff-hash-v1",
        truncated: false,
        files,
      },
    ],
  };
}

const WORKSPACE_ENTRIES_FIXTURE: ReadonlyArray<ProjectEntry> = Array.from(
  { length: 80 },
  (_, index) => ({
    path:
      index % 8 === 0
        ? `packages/client-runtime/src/module-${String(index + 1).padStart(2, "0")}`
        : `packages/client-runtime/src/module-${String(Math.floor(index / 8) + 1).padStart(2, "0")}/file-${String(index + 1).padStart(2, "0")}.ts`,
    kind: index % 8 === 0 ? "directory" : "file",
  }),
);

const TERMINAL_KEYSTROKES: ReadonlyArray<string> = [
  "g",
  "i",
  "t",
  " ",
  "s",
  "t",
  "a",
  "t",
  "u",
  "s\r",
];

function makeVcsLocalStatus(fileCount: number, editRevision: number): VcsStatusLocalResult {
  const files = Array.from({ length: fileCount }, (_, index) => ({
    path: `apps/server/src/module-${String(index + 1).padStart(2, "0")}/service.ts`,
    insertions: 12 + index + (index === 0 ? editRevision * 3 : 0),
    deletions: 4 + (index % 7),
  }));
  const insertions = files.reduce((total, file) => total + file.insertions, 0);
  const deletions = files.reduce((total, file) => total + file.deletions, 0);
  return {
    isRepo: true,
    sourceControlProvider: {
      kind: SourceControlProviderKind.make("github"),
      name: "GitHub",
      baseUrl: "https://github.com",
    },
    hasPrimaryRemote: true,
    isDefaultRef: false,
    refName: "feat/wire-transfer-benchmarks",
    hasWorkingTreeChanges: true,
    workingTree: { files, insertions, deletions },
    branchChanges: { baseRef: "main", insertions, deletions },
  };
}

const VCS_REMOTE_STATUS: VcsStatusRemoteResult = {
  hasUpstream: true,
  aheadCount: 4,
  behindCount: 0,
  pr: {
    number: 48500,
    title: "perf(wire): benchmark bidirectional RX+TX transfer across real handlers",
    url: "https://github.com/example/supaterm/pull/48500",
    baseRef: "main",
    headRef: "feat/wire-transfer-benchmarks",
    state: "open",
  },
};

function makeResourceTelemetrySnapshots(
  nowMs: number,
): ReadonlyArray<ResourceMonitorSnapshotEvent> {
  const rootPid = 420_000;
  const sampleCount = 60;
  return Array.from({ length: sampleCount }, (_, sampleIndex) => {
    const sampledAtUnixMs = nowMs - (sampleCount - sampleIndex) * 5_000;
    const processes: ResourceMonitorProcessSample[] = [
      {
        pid: rootPid,
        ppid: 1,
        startTimeMs: 100,
        runTimeMs: (sampleIndex + 1) * 5_000,
        name: "node",
        command: "node apps/server/dist/bin.mjs",
        status: "Running",
        cpuPercent: 4.5 + (sampleIndex % 5),
        cpuTimeMs: (sampleIndex + 1) * 120,
        residentBytes: 180 * 1024 * 1024 + sampleIndex * 4096,
        virtualBytes: 512 * 1024 * 1024,
        ioReadBytes: (sampleIndex + 1) * 4096,
        ioWriteBytes: (sampleIndex + 1) * 8192,
        ioSemantics: "storage",
      },
      ...Array.from({ length: 14 }, (_, workerIndex): ResourceMonitorProcessSample => ({
        pid: rootPid + 10 + workerIndex,
        ppid: rootPid,
        startTimeMs: 200 + workerIndex * 10,
        runTimeMs: (sampleIndex + 1) * 5_000,
        name: workerIndex % 2 === 0 ? "claude" : "codex",
        command:
          workerIndex % 2 === 0
            ? `claude --session bench-${workerIndex} --workspace ${BENCH_WORKSPACE_ROOT}`
            : `codex app-server --thread bench-${workerIndex}`,
        status: "Running",
        cpuPercent: 1.2 + ((sampleIndex + workerIndex) % 7),
        cpuTimeMs: (sampleIndex + 1) * (40 + workerIndex * 5),
        residentBytes: (48 + workerIndex * 6) * 1024 * 1024,
        virtualBytes: (160 + workerIndex * 12) * 1024 * 1024,
        ioReadBytes: (sampleIndex + 1) * (2048 + workerIndex * 256),
        ioWriteBytes: (sampleIndex + 1) * (1024 + workerIndex * 128),
        ioSemantics: "storage",
      })),
    ];
    return {
      version: 3,
      type: "snapshot",
      sequence: sampleIndex + 1,
      sampledAtUnixMs,
      collectionDurationMicros: 420,
      scannedProcessCount: 120,
      retainedProcessCount: processes.length,
      inaccessibleProcessCount: 0,
      externalProcesses: [{ pid: rootPid, startTimeMs: 100 }],
      processes,
    };
  });
}

const SseBenchmarkEventSchema = Schema.Struct({
  sequence: Schema.Int,
  type: Schema.String,
  threadId: Schema.String,
  summary: Schema.String,
  payload: Schema.String,
});
const encodeSseBenchmarkEvent = Schema.encodeEffect(Schema.fromJsonString(SseBenchmarkEventSchema));
const SSE_BENCHMARK_EVENTS = Array.from({ length: 25 }, (_, index) => ({
  sequence: index + 1,
  type: index % 3 === 0 ? "thread.turn.progress" : "thread.item.updated",
  threadId: String(STREAM_THREAD_ID),
  summary: `Peer relay status update ${index + 1} for shared coding session`,
  payload:
    `Streaming delta chunk ${index + 1}: verifying peer and guest SSE compression over remote transport links. `.repeat(
      6,
    ),
}));

class InMemoryPtyProcess implements PtyAdapter.PtyProcess {
  readonly pid: number;
  readonly writes: Array<string | Buffer> = [];
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(event: PtyAdapter.PtyExitEvent) => void>();

  constructor(pid: number) {
    this.pid = pid;
  }

  write(data: string | Buffer): void {
    this.writes.push(data);
  }

  resize(): void {}

  kill(): void {
    for (const listener of this.exitListeners) listener({ exitCode: 0, signal: null });
  }

  onData(callback: (data: string) => void): () => void {
    this.dataListeners.add(callback);
    return () => {
      this.dataListeners.delete(callback);
    };
  }

  onExit(callback: (event: PtyAdapter.PtyExitEvent) => void): () => void {
    this.exitListeners.add(callback);
    return () => {
      this.exitListeners.delete(callback);
    };
  }

  emitData(chunk: string): void {
    for (const listener of this.dataListeners) listener(chunk);
  }
}

class InMemoryPtyAdapter {
  private nextPid = 91_000;
  readonly processes: InMemoryPtyProcess[] = [];

  readonly spawn = (_input: PtyAdapter.PtySpawnInput) =>
    Effect.sync(() => {
      const pty = new InMemoryPtyProcess(this.nextPid++);
      this.processes.push(pty);
      return pty;
    });
}

const collectUntil = Effect.fn("wireBench.collectUntil")(function* <T>(
  queue: Queue.Queue<T>,
  done: (item: T) => boolean,
) {
  const items: T[] = [];
  while (true) {
    const item = yield* Queue.take(queue);
    items.push(item);
    if (done(item)) return items;
  }
});

const runModeBenchmark = Effect.fn("wireBench.runModeBenchmark")(function* (
  mode: WireTransportMode,
) {
  const remote = mode === "remote";
  const acceptEncoding = remote ? "zstd, gzip" : "identity";
  const sessionSubject = remote ? "one-time-token" : "desktop-bootstrap";

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: `supaterm-wire-bench-${mode}-` });
      const terminalCwd = path.join(tempDir, "workspace");
      const terminalLogsDir = path.join(tempDir, "terminal-logs");
      yield* fs.makeDirectory(terminalCwd, { recursive: true });
      yield* fs.makeDirectory(terminalLogsDir, { recursive: true });

      const pressures = yield* Queue.unbounded<HostPressure>();
      const advertisements = yield* Queue.unbounded<RelayConnectionInfo | null>();
      const lateEditorsGate = yield* Deferred.make<void>();
      const lateRemoteTargetsGate = yield* Deferred.make<void>();
      const lateDirectEndpointsGate = yield* Deferred.make<void>();
      const providerChanges = yield* Queue.unbounded<ReadonlyArray<ServerProvider>>();
      const initialProviders = makeBenchmarkProviders(FIXED_ISO);
      let currentVcsLocalStatus = makeVcsLocalStatus(40, 0);
      let vcsRefStamp = "refs-rev-0";

      const ptyAdapter = new InMemoryPtyAdapter();
      const terminalManager = yield* TerminalManager.makeWithOptions({
        logsDir: terminalLogsDir,
        historyLineLimit: 2_000,
        ptyAdapter,
        foregroundProcessGroup: (pid) => Effect.succeed(pid),
        processKillGraceMs: 1,
      }).pipe(
        Effect.provideService(SpawnExecutableResolution, (command) => command),
        Effect.provide(ProcessRunner.layer),
      );

      const telemetryNowMs = DateTime.toEpochMillis(FIXED_TIME);
      const telemetrySnapshots = makeResourceTelemetrySnapshots(telemetryNowMs);
      const realClock = yield* Clock.Clock;
      const fixedTelemetryClock: Clock.Clock = {
        ...realClock,
        currentTimeMillis: Effect.succeed(telemetryNowMs),
        currentTimeMillisUnsafe: () => telemetryNowMs,
        currentTimeNanos: Effect.succeed(BigInt(telemetryNowMs) * 1_000_000n),
        currentTimeNanosUnsafe: () => BigInt(telemetryNowMs) * 1_000_000n,
      };
      const prDiffFixture = {
        patch: makeUnifiedPrDiff(15),
        truncated: false,
        nextCursor: null,
      } satisfies PullRequestDiffResult;

      const layerCoreServices = Layer.mergeAll(
        ProviderReplayHarness.layerWithRegistry(
          { name: "wire-benchmark" },
          ProviderAdapterRegistry.layerFromAdapters([
            makeCapturingCodexAdapter(yield* Ref.make<ReadonlyArray<CapturedTurn>>([]), {
              response: "",
              modelSelection: {
                instanceId: ProviderInstanceId.make(CODEX_PROVIDER),
                model: "gpt-5.4",
              },
            }),
          ]),
          { runEffectWorker: false },
        ),
        ProjectStore.layer,
        OrchestrationEventStore.layer,
        ServerConfigModule.layerTest(terminalCwd, { prefix: `supaterm-wire-bench-cfg-${mode}-` }),
        NodeCrypto.layer,
      ).pipe(
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provideMerge(NodeServices.layer),
      );

      const layerDesktopTelemetry = DesktopTelemetryReceiver.layerTest();
      const layerSettingsAndPower = Layer.mergeAll(
        ServerSettings.layer.pipe(
          Layer.provide(Layer.merge(ServerSecretStore.layer, ManagedPolicy.layerTest())),
        ),
        HostPowerMonitor.layer.pipe(Layer.provide(layerDesktopTelemetry)),
        layerDesktopTelemetry,
      ).pipe(Layer.provideMerge(layerCoreServices));

      const layerConfigAndAuth = Layer.mergeAll(
        Keybindings.layer,
        AssetSigner.layer.pipe(Layer.provide(ServerSecretStore.layer)),
        WorkspacePreviewRevisions.layer,
        ServerLifecycleEvents.layer,
        BackgroundPolicy.layer,
        ThreadViewers.layer,
      ).pipe(Layer.provideMerge(layerSettingsAndPower));

      const reviewDiffFixture = makeReviewDiffPreviewFixture(BENCH_WORKSPACE_ROOT);
      const socketServices = layerSocketServices(sessionSubject);
      const fixture = <I, A>(key: Context.Key<I, A>, fields: Partial<NoInfer<A>>) =>
        Layer.effect(
          key,
          Effect.map(Effect.service(key), (base) => ({ ...base, ...fields })),
        );

      const layerGitWorkflow = fixture(GitWorkflowService.GitWorkflowService, {
        localStatus: () => Effect.sync(() => currentVcsLocalStatus),
        repositoryRoot: () => Effect.succeed(BENCH_WORKSPACE_ROOT),
        currentBranch: () => Effect.sync(() => currentVcsLocalStatus.refName),
        readStatusRefreshRefs: () => Effect.sync(() => vcsRefStamp),
        readStatusPoll: (_cwd, branch) =>
          Effect.sync(() => ({
            inputStamp: vcsRefStamp,
            inputStampAfterLookup: Effect.succeed(vcsRefStamp),
            refsGeneration: 1,
            details: {
              isRepo: true,
              branch,
              hasPrimaryRemote: true,
              defaultBranch: "main",
              isDefaultBranch: false,
              upstreamRef: "origin/feat/wire-transfer-benchmarks",
              hasUpstream: true,
              aheadCount: 4,
              behindCount: 0,
              aheadOfDefaultCount: 4,
            },
          })),
        readRefSnapshot: () => Effect.sync(() => `${vcsRefStamp}\0wt`),
        upstreamDivergence: () =>
          Effect.succeed({
            refName: "feat/wire-transfer-benchmarks",
            aheadCount: 4,
            behindCount: 0,
            details: {
              isRepo: true,
              hasPrimaryRemote: true,
              defaultBranch: "main",
              isDefaultBranch: false,
              branch: "feat/wire-transfer-benchmarks",
              upstreamRef: "origin/feat/wire-transfer-benchmarks",
              hasUpstream: true,
              aheadCount: 4,
              behindCount: 0,
              aheadOfDefaultCount: 4,
            },
          }),
        remoteStatus: () => Effect.succeed(VCS_REMOTE_STATUS),
        invalidateLocalStatus: () => Effect.void,
        invalidateRemoteStatus: () => Effect.void,
        invalidateStatus: () => Effect.void,
        headPath: () => Effect.succeed(null),
      });

      const layerVcs = VcsStatusBroadcaster.layer.pipe(
        Layer.provide(
          Layer.succeed(
            VcsAutomaticFetchInterval.VcsAutomaticFetchInterval,
            Effect.succeed(Duration.hours(1)),
          ),
        ),
        Layer.provide(layerGitWorkflow),
      );

      const layerTelemetry = Layer.effect(
        ResourceTelemetry.ResourceTelemetry,
        Effect.map(ResourceTelemetry.ResourceTelemetry, (service) => ({
          ...service,
          readHistory: (input) =>
            service
              .readHistory(input)
              .pipe(Effect.provideService(Clock.Clock, fixedTelemetryClock)),
        })),
      ).pipe(
        Layer.provide(
          ResourceTelemetry.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                NativeTelemetryClient.layerTest({
                  readHistory: () => Effect.succeed(telemetrySnapshots),
                }),
                layerDesktopTelemetry,
                ResourceAttribution.layer,
              ),
            ),
          ),
        ),
      );

      const enrichment = {
        repositoryIdentity: FLEET_PROJECT_IDENTITY,
        faviconPath: null,
        repositoryIdentityResolved: true,
      };
      const changes = yield* PubSub.unbounded<never>();
      const layerAllServices = Layer.mergeAll(
        layerGitWorkflow,
        layerVcs,
        layerTelemetry,
        Layer.succeed(TerminalManager.TerminalManager, terminalManager),
        ProviderInstanceRegistry.layerEmpty,
        fixture(ProjectEnrichmentService.ProjectEnrichmentService, {
          getAvailable: () => Effect.succeed(enrichment),
          subscribeChanges: PubSub.subscribe(changes),
        }),
        Layer.effect(
          ProjectService.ProjectService,
          Effect.gen(function* () {
            const base = yield* ProjectService.ProjectService;
            const store = yield* ProjectStore.ProjectStoreV2;
            return ProjectService.ProjectService.of({
              ...base,
              getShell: () => Effect.succeedNone,
              listShells: (options) => store.listShells(options).pipe(Effect.orDie),
            });
          }),
        ),
        fixture(ReviewService.ReviewService, {
          getDiffPreview: () => Effect.succeed(reviewDiffFixture),
        }),
        fixture(WorkspaceEntries.WorkspaceEntries, {
          list: () => Effect.succeed({ entries: WORKSPACE_ENTRIES_FIXTURE, truncated: false }),
        }),
        fixture(ServerRuntimeStartup.ServerRuntimeStartup, { enqueueCommand: (effect) => effect }),
        fixture(PullRequestService.PullRequestService, {
          diff: () => Effect.succeed(prDiffFixture),
        }),
        fixture(ManagedProjectFolders.ManagedProjectFolders, {
          scratchRoot: Effect.succeedNone,
          namedProjectsRoot: terminalCwd,
        }),
        fixture(EnvironmentTheme.EnvironmentThemeService, { streamChanges: Stream.never }),
        fixture(RelayAccess.RelayAccess, { advertisements: Stream.fromQueue(advertisements) }),
        fixture(HostResources.HostResources, { pressure: Stream.fromQueue(pressures) }),
        fixture(ProviderRegistry.ProviderRegistry, {
          getProviders: Effect.succeed(initialProviders),
          streamChanges: Stream.fromQueue(providerChanges),
        }),
        fixture(ExternalLauncher.ExternalLauncher, {
          resolveAvailableEditors: () =>
            Deferred.await(lateEditorsGate).pipe(
              Effect.as(["cursor", "vscode", "zed", "file-manager"] as const),
            ),
          resolveSettledAvailableEditors: () =>
            Deferred.await(lateEditorsGate).pipe(
              Effect.as(["cursor", "vscode", "zed", "file-manager"] as const),
            ),
          resolveFileManagerRevealKind: () => Effect.succeed("file-explorer" as const),
          resolveSettledFileManagerRevealKind: () => Effect.succeed("file-explorer" as const),
        }),
        Layer.succeed(RemoteOpenTargets.RemoteOpenTargets, {
          resolveTargets: () =>
            Deferred.await(lateRemoteTargetsGate).pipe(
              Effect.as([{ kind: "mdns" as const, host: "bench.local" }]),
            ),
          resolveSettledTargets: () =>
            Deferred.await(lateRemoteTargetsGate).pipe(
              Effect.as([{ kind: "mdns" as const, host: "bench.local" }]),
            ),
        }),
        Layer.succeed(DirectEndpoints.DirectEndpoints, {
          resolveAvailable: () =>
            Effect.succeed([{ kind: "lan" as const, httpBaseUrl: "http://127.0.0.1:3773/" }]),
          resolve: () =>
            Deferred.await(lateDirectEndpointsGate).pipe(
              Effect.as([
                { kind: "lan" as const, httpBaseUrl: "http://127.0.0.1:3773/" },
                { kind: "tailnet" as const, httpBaseUrl: "https://bench.ts.net/" },
              ]),
            ),
        }),
        Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(BENCH_ENV_ID),
        }),
        Layer.succeed(ServerEnvironment.ServerEnvironment, {
          getEnvironmentId: Effect.succeed(BENCH_ENV_ID),
          getDescriptor: Effect.succeed({
            environmentId: BENCH_ENV_ID,
            label: "Wire Benchmark Host",
            platform: { os: "linux", arch: "x64", machine: "server" } as const,
            serverVersion: "0.1.14",
            orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
            capabilities: {
              shellThreadFamilies: true,
              shellOlderDone: true,
            },
          }),
        }),
        fixture(EnvironmentAuth.EnvironmentAuth, {
          getDescriptor: () =>
            Effect.succeed({
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: ["browser-session-cookie"],
              sessionCookieName: "wire-bench-session",
            }),
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make(`wire-bench-${mode}`),
              subject: sessionSubject,
              method: "bearer-access-token",
              scopes: [...AuthEnvironmentScope.literals],
            }),
        }),
      ).pipe(Layer.provideMerge(Layer.merge(socketServices, layerConfigAndAuth)));

      class BenchmarkHttpApi extends HttpApi.make("environment")
        .add(EnvironmentHttpApi.groups.orchestration)
        .add(EnvironmentHttpApi.groups.pullRequests) {}

      const layerHttpAuth = Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
        effect.pipe(
          Effect.provideService(EnvironmentAuthenticatedPrincipal, {
            sessionId: AuthSessionId.make(`wire-bench-http-${mode}`),
            subject: sessionSubject,
            method: "browser-session-cookie",
            scopes: new Set([AuthOrchestrationReadScope]),
          }),
        ),
      );

      const layerSseRoute = HttpRouter.add(
        "GET",
        "/api/benchmark/sse",
        Effect.succeed(
          eventStreamResponse(Stream.fromIterable(SSE_BENCHMARK_EVENTS), encodeSseBenchmarkEvent),
        ),
      );

      const layerRoutes = Layer.mergeAll(
        HttpApiBuilder.layer(BenchmarkHttpApi).pipe(
          Layer.provide(OrchestrationHttp.layer),
          Layer.provide(PullRequestHttp.layer),
          Layer.provide(layerHttpAuth),
        ),
        layerSseRoute,
        Ws.layer,
      ).pipe(Layer.provide(ServerHttp.layerHttpCompression), Layer.provide(NodeHttpPlatform.layer));

      const serviceContext = yield* Layer.build(layerAllServices);
      const sink = Context.get(serviceContext, EventSink.EventSinkV2);
      const projectStore = Context.get(serviceContext, ProjectStore.ProjectStoreV2);
      const projectionStore = Context.get(serviceContext, ProjectionStore.ProjectionStoreV2);
      const commandOutputHub = Context.get(serviceContext, CommandOutputHub.CommandOutputHub);
      const vcsBroadcaster = Context.get(serviceContext, VcsStatusBroadcaster.VcsStatusBroadcaster);
      const lifecycleEvents = Context.get(
        serviceContext,
        ServerLifecycleEvents.ServerLifecycleEvents,
      );

      const lifecycleEnvironment = {
        environmentId: BENCH_ENV_ID,
        label: "wire-benchmark-env",
        platform: { os: "linux" as const, arch: "x64" as const },
        serverVersion: "0.0.0-benchmark",
        orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
        capabilities: { shellOlderDone: true },
      };
      yield* lifecycleEvents.publish({
        version: 1,
        type: "welcome",
        payload: {
          environment: lifecycleEnvironment,
          cwd: BENCH_WORKSPACE_ROOT,
          projectName: "supaterm",
          bootstrapStatus: "complete",
          bootstrapProjectId: BENCH_PROJECT_ID,
          bootstrapThreadId: STREAM_THREAD_ID,
        },
      });
      yield* lifecycleEvents.publish({
        version: 1,
        type: "ready",
        payload: {
          at: REFRESHED_ISO_A,
          environment: lifecycleEnvironment,
        },
      });

      yield* projectStore.apply(fleetProjectCreated);
      for (const batch of makeRichMultiTurnThreadBatches({
        threadId: FOLDED_THREAD_ID,
        completedTurns: 4,
        leaveLastTurnRunning: false,
      })) {
        yield* sink.write({ events: batch });
      }
      for (const batch of makeRichMultiTurnThreadBatches({
        threadId: RUNNING_THREAD_ID,
        completedTurns: 3,
        leaveLastTurnRunning: true,
      })) {
        yield* sink.write({ events: batch });
      }
      yield* sink.write({
        events: [
          threadCreated(CODEX_PROVIDER, STREAM_THREAD_ID, {
            projectId: BENCH_PROJECT_ID,
            title: "Streaming turn benchmark",
          }),
          threadCreated(CODEX_PROVIDER, TERMINAL_THREAD_ID, {
            projectId: BENCH_PROJECT_ID,
            title: "Terminal session benchmark",
            worktreePath: terminalCwd,
          }),
        ],
      });
      yield* sink.write({
        events: turnEvents(CODEX_PROVIDER, 0, false).map((event) => ({
          ...event,
          threadId: STREAM_THREAD_ID,
          payload:
            "threadId" in event.payload
              ? { ...event.payload, threadId: STREAM_THREAD_ID }
              : event.payload,
        })) as ReadonlyArray<OrchestrationV2DomainEvent>,
      });
      yield* sink.write({ events: shellFleetEvents(CODEX_PROVIDER) });

      const server = yield* Layer.build(
        HttpRouter.serve(layerRoutes, { disableListenLog: true }).pipe(
          Layer.provide(Layer.succeedContext(serviceContext)),
          Layer.provideMerge(
            NodeHttpServer.layer(NodeHttp.createServer, {
              host: "127.0.0.1",
              port: 0,
              websocket: { perMessageDeflate: true },
            }),
          ),
        ),
      );
      const address = Context.get(server, HttpServer.HttpServer).address;
      if (!("port" in address)) return yield* Effect.die("Expected TCP server");
      const base = `http://127.0.0.1:${address.port}`;
      const wsUrl = `${base.replace("http:", "ws:")}/ws?${ORCHESTRATION_PROTOCOL_QUERY_PARAM}=${ORCHESTRATION_PROTOCOL_VERSION}`;

      const httpGet = (
        route: string,
        headers?: Readonly<Record<string, string>>,
      ): Effect.Effect<HttpTransferMeasurement> =>
        measureHttpGet({
          url: `${base}${route}`,
          acceptEncoding,
          headers: {
            [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
            ...headers,
          },
        }).pipe(Effect.orDie);

      const openWs = () =>
        openMeasuredWsClient({
          url: wsUrl,
          cookie: "",
          perMessageDeflate: remote,
          frameParts: true,
        }).pipe(
          Effect.tap((socket) =>
            Effect.sync(() => {
              if (remote) {
                assert.include(socket.recorder.negotiatedExtensions(), "permessage-deflate");
              } else {
                assert.equal(socket.recorder.negotiatedExtensions(), "");
              }
            }),
          ),
        );

      const subscribeThread = Effect.fn("wireBench.subscribeThread")(function* (
        client: MeasuredWsClient,
        input: { readonly threadId: ThreadId; readonly afterSequence?: number },
      ) {
        const queue = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
        yield* client.client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
          ...CLIENT_THREAD_SUBSCRIPTION,
          ...input,
        }).pipe(
          Stream.runForEach((item) => Queue.offer(queue, item)),
          Scope.provide(client.scope),
          Effect.forkIn(client.scope),
        );
        return queue;
      });

      const scenarios: WireScenarioInput[] = [];

      const wsConfig = yield* openWs();
      const configQueue = yield* Queue.unbounded<ServerConfigStreamEvent>();
      yield* wsConfig.client[WS_METHODS.subscribeServerConfig](CLIENT_SERVER_CONFIG_OPT_INS).pipe(
        Stream.runForEach((event) => Queue.offer(configQueue, event)),
        Scope.provide(wsConfig.scope),
        Effect.forkIn(wsConfig.scope),
      );
      const isCompactSnapshotEvent = (
        event: ServerConfigStreamEvent,
      ): event is Extract<ServerConfigStreamEvent, { type: "compactSnapshot" }> =>
        event.type === "compactSnapshot";

      yield* collectUntil(configQueue, isCompactSnapshotEvent);
      yield* wsConfig.recorder.awaitFlushed;
      const afterConfigColdOpen = wsConfig.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "config-cold-open",
          label: "WS subscribeServerConfig cold open",
          totals: afterConfigColdOpen,
        }),
      );

      yield* Deferred.succeed(lateEditorsGate, undefined);
      yield* collectUntil(
        configQueue,
        (event) =>
          (isCompactSnapshotEvent(event) && event.config.availableEditors.includes("cursor")) ||
          (event.type === "discoveryUpdated" &&
            (event.payload.availableEditors?.includes("cursor") ?? false)),
      );
      yield* Deferred.succeed(lateRemoteTargetsGate, undefined);
      yield* collectUntil(
        configQueue,
        (event) =>
          (isCompactSnapshotEvent(event) && (event.config.remoteOpenTargets?.length ?? 0) > 0) ||
          (event.type === "discoveryUpdated" && (event.payload.remoteOpenTargets?.length ?? 0) > 0),
      );
      yield* Deferred.succeed(lateDirectEndpointsGate, undefined);
      yield* collectUntil(
        configQueue,
        (event) =>
          (isCompactSnapshotEvent(event) && (event.config.directEndpoints?.length ?? 0) >= 2) ||
          (event.type === "discoveryUpdated" && (event.payload.directEndpoints?.length ?? 0) >= 2),
      );
      yield* wsConfig.recorder.awaitFlushed;
      const afterLateDiscovery = wsConfig.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "config-late-discovery",
          label: "WS ServerConfig late discovery updates",
          totals: diffWebSocketTransferTotals(afterLateDiscovery, afterConfigColdOpen),
        }),
      );

      yield* Queue.offer(
        providerChanges,
        makeBenchmarkProviders(REFRESHED_ISO_A, { cursorDegraded: true }),
      );
      const providerEvents = yield* collectUntil(configQueue, (event) => {
        if (event.type === "providerStatuses") {
          return event.payload.providers.some(
            (provider) => provider.driver === "cursor" && provider.status === "warning",
          );
        }
        if (event.type === "providerStatusDeltas") {
          return event.payload.providers.some(
            (provider) => provider.driver === "cursor" && provider.status === "warning",
          );
        }
        return false;
      });
      assert.isAbove(providerEvents.length, 0);
      yield* wsConfig.recorder.awaitFlushed;
      const afterProviderRefresh = wsConfig.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "config-provider-refresh",
          label: "WS provider refresh tick and delta",
          totals: diffWebSocketTransferTotals(afterProviderRefresh, afterLateDiscovery),
        }),
      );

      const updatedSettings = yield* wsConfig.client[WS_METHODS.serverUpdateSettings]({
        patch: { sidebarAutoMarkDoneOnMerge: false },
        sparseResult: true,
        settingsDefaultsDigest: SERVER_SETTINGS_DEFAULTS_DIGEST,
      }).pipe(Effect.orDie);
      assert.isFalse(updatedSettings.sidebarAutoMarkDoneOnMerge);
      const settingsEvent = yield* collectUntil(
        configQueue,
        (event) =>
          event.type === "settingsPatched" &&
          event.payload.set.sidebarAutoMarkDoneOnMerge === false,
      );
      assert.isAbove(settingsEvent.length, 0);
      yield* wsConfig.recorder.awaitFlushed;
      const afterSettingsEdit = wsConfig.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "settings-single-field-edit",
          label: "WS single-field updateSettings and broadcast",
          totals: diffWebSocketTransferTotals(afterSettingsEdit, afterProviderRefresh),
        }),
      );
      const relay = {
        relayEndpoint: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
        relayUrl: "wss://relay.example.test",
      };
      yield* Queue.offerAll(advertisements, [relay, relay, null]);
      const relayUpdates = yield* collectUntil(
        configQueue,
        (event) => event.type === "relayAdvertisementUpdated" && event.payload === null,
      );
      assert.deepEqual(
        relayUpdates
          .filter((event) => event.type === "relayAdvertisementUpdated")
          .map((event) => event.payload),
        [relay, null],
      );
      yield* wsConfig.recorder.awaitFlushed;
      const afterRelay = wsConfig.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "reconnect-resume",
          id: "relay-advertisement-changes",
          label: "WS relay advertisement and withdrawal",
          totals: diffWebSocketTransferTotals(afterRelay, afterSettingsEdit),
        }),
      );
      for (const cpu of ["elevated", "severe", "none"] as const) {
        yield* Queue.offer(pressures, { ...CALM_HOST_PRESSURE, cpu });
        yield* collectUntil(
          configQueue,
          (event) => event.type === "hostPressureUpdated" && event.payload.cpu === cpu,
        );
      }
      yield* wsConfig.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "telemetry-diagnostics",
          id: "host-pressure-updates",
          label: "WS machine pressure escalation and recovery",
          totals: diffWebSocketTransferTotals(wsConfig.recorder.totals(), afterRelay),
        }),
      );
      yield* wsConfig.close;

      const wsLifecycle = yield* openWs();
      const lifecycleItems = yield* wsLifecycle.client[WS_METHODS.subscribeServerLifecycle](
        {},
      ).pipe(Stream.take(2), Stream.runCollect, Scope.provide(wsLifecycle.scope), Effect.orDie);
      assert.deepEqual(
        lifecycleItems.map((item) => item.type),
        ["welcome", "ready"],
      );
      yield* wsLifecycle.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "server-lifecycle-subscribe",
          label: "WS subscribeServerLifecycle welcome and ready",
          totals: wsLifecycle.recorder.totals(),
        }),
      );
      yield* wsLifecycle.close;

      const shellColdHttp = yield* httpGet(`/api/orchestration/shell?${CLIENT_SHELL_QUERY}`);
      assert.equal(shellColdHttp.status, 200);
      const decodedShell = yield* decodeShellSnapshot(
        Buffer.from(shellColdHttp.decodedBody).toString(),
      );
      assert.isAbove(decodedShell.threads.length, 20);
      scenarios.push(
        httpScenarioInput({
          bucket: "cold-connect-config",
          id: "shell-snapshot-cold",
          label: "HTTP fleet shell snapshot",
          transport: "http-get",
          measurement: shellColdHttp,
        }),
      );

      const shellConditionalHttp = yield* httpGet(
        `/api/orchestration/shell?${CLIENT_SHELL_QUERY}`,
        shellColdHttp.etag !== null ? { "if-none-match": shellColdHttp.etag } : undefined,
      );
      assert.include([200, 304], shellConditionalHttp.status);
      scenarios.push(
        httpScenarioInput({
          bucket: "cold-connect-config",
          id: "shell-snapshot-conditional",
          label: "HTTP fleet shell refetch with If-None-Match",
          transport: "http-get",
          measurement: shellConditionalHttp,
        }),
      );

      const wsShell = yield* openWs();
      const shellQueue = yield* Queue.unbounded<OrchestrationV2ShellStreamItem>();
      yield* wsShell.client[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({
        ...CLIENT_SHELL_SUBSCRIPTION,
        afterSequence: decodedShell.snapshotSequence,
        ...(decodedShell.projectIdentities !== undefined
          ? { knownProjectIdentities: decodedShell.projectIdentities }
          : {}),
      }).pipe(
        Stream.runForEach((item) => Queue.offer(shellQueue, item)),
        Scope.provide(wsShell.scope),
        Effect.forkIn(wsShell.scope),
      );
      yield* collectUntil(shellQueue, (item) => item.kind === "synchronized");
      yield* wsShell.recorder.awaitFlushed;
      const beforeShellUpdates = wsShell.recorder.totals();
      const streamThreadBase = threadCreated(CODEX_PROVIDER, STREAM_THREAD_ID, {
        projectId: BENCH_PROJECT_ID,
        title: "Streaming turn benchmark",
      }).payload;
      for (let index = 0; index < 5; index++) {
        const title = `Streaming turn benchmark step ${index + 1}`;
        const updatedAt = DateTime.makeUnsafe(
          DateTime.toEpochMillis(FIXED_TIME) + (index + 1) * 2_000,
        );
        yield* sink.write({
          events: [
            {
              id: EventId.make(`bench-shell-update-${mode}-${index}`),
              type: "thread.metadata-updated",
              threadId: STREAM_THREAD_ID,
              occurredAt: updatedAt,
              payload: {
                ...streamThreadBase,
                title,
                updatedAt,
              },
            },
          ],
        });
        yield* collectUntil(
          shellQueue,
          (item) =>
            (item.kind === "thread.updated" &&
              item.thread.id === STREAM_THREAD_ID &&
              item.thread.title === title) ||
            (item.kind === "thread.patched" &&
              item.threadId === STREAM_THREAD_ID &&
              item.patch.title === title),
        );
      }
      const finalStreamShell = yield* projectionStore.getThreadShell(STREAM_THREAD_ID);
      assert.equal(finalStreamShell?.title, "Streaming turn benchmark step 5");
      yield* wsShell.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "cold-connect-config",
          id: "shell-live-updates",
          label: "WS subscribeShell 5 live updates",
          totals: diffWebSocketTransferTotals(wsShell.recorder.totals(), beforeShellUpdates),
        }),
      );
      yield* wsShell.close;

      const foldedColdHttp = yield* httpGet(
        `/api/orchestration/threads/${FOLDED_THREAD_ID}/bounded?${CLIENT_BOUNDED_QUERY}`,
      );
      assert.equal(foldedColdHttp.status, 200);
      const foldedSnapshot = yield* decodeBoundedSnapshot(
        Buffer.from(foldedColdHttp.decodedBody).toString(),
      );
      assert.isAbove(foldedSnapshot.projection.visibleTurnItems.length, 0);
      scenarios.push(
        httpScenarioInput({
          bucket: "thread-open-paging",
          id: "thread-folded-cold-open",
          label: "HTTP folded finished thread cold open",
          transport: "http-get",
          measurement: foldedColdHttp,
        }),
      );

      const wsFolded = yield* openWs();
      const foldedSocketItems = yield* wsFolded.client[ORCHESTRATION_V2_WS_METHODS.subscribeThread](
        {
          ...CLIENT_THREAD_SUBSCRIPTION,
          threadId: FOLDED_THREAD_ID,
        },
      ).pipe(
        Stream.takeUntil((item) => item.kind === "synchronized"),
        Stream.runCollect,
        Scope.provide(wsFolded.scope),
        Effect.orDie,
      );
      assert.isTrue(foldedSocketItems.some((item) => item.kind === "snapshot"));
      yield* wsFolded.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "thread-open-paging",
          id: "thread-folded-socket-open",
          label: "WS folded finished thread cold open",
          totals: wsFolded.recorder.totals(),
        }),
      );
      yield* wsFolded.close;

      const runningColdHttp = yield* httpGet(
        `/api/orchestration/threads/${RUNNING_THREAD_ID}/bounded?${CLIENT_BOUNDED_QUERY}`,
      );
      assert.equal(runningColdHttp.status, 200);
      const runningSnapshot = yield* decodeBoundedSnapshot(
        Buffer.from(runningColdHttp.decodedBody).toString(),
      );
      if (runningSnapshot.historyCursor === null) {
        return yield* Effect.die("Expected running thread to have older history cursor");
      }
      scenarios.push(
        httpScenarioInput({
          bucket: "thread-open-paging",
          id: "thread-running-cold-open",
          label: "HTTP running long thread cold open",
          transport: "http-get",
          measurement: runningColdHttp,
        }),
      );

      const historyPageHttp = yield* httpGet(
        `/api/orchestration/threads/${RUNNING_THREAD_ID}/history?cursor=${encodeURIComponent(runningSnapshot.historyCursor)}&${CLIENT_HISTORY_QUERY}`,
      );
      assert.equal(historyPageHttp.status, 200);
      const decodedHistoryPage = yield* decodeHistoryPage(
        Buffer.from(historyPageHttp.decodedBody).toString(),
      );
      assert.isAbove(decodedHistoryPage.items.length, 0);
      scenarios.push(
        httpScenarioInput({
          bucket: "thread-open-paging",
          id: "thread-history-page",
          label: "HTTP older thread history page",
          transport: "http-get",
          measurement: historyPageHttp,
        }),
      );

      const workAnchor = foldedSnapshot.projection.visibleTurnItems.find(
        (row) => row.item.deferredWork !== undefined,
      );
      if (workAnchor?.item.deferredWork === undefined) {
        return yield* Effect.die("Expected folded thread to expose a deferred work anchor");
      }
      const workPageHttp = yield* httpGet(
        `/api/orchestration/threads/${FOLDED_THREAD_ID}/history?cursor=${encodeURIComponent(workAnchor.item.deferredWork.cursor)}&view=work&throughEntryId=${encodeURIComponent(workAnchor.sourceItemId)}&dedupeBodies=1&compactIds=1&compactItemBodies=1`,
      );
      assert.equal(workPageHttp.status, 200);
      const decodedWorkPage = yield* decodeHistoryPage(
        Buffer.from(workPageHttp.decodedBody).toString(),
      );
      assert.isAbove(decodedWorkPage.items.length, 0);
      scenarios.push(
        httpScenarioInput({
          bucket: "thread-open-paging",
          id: "thread-work-page",
          label: "HTTP expanded work group page",
          transport: "http-get",
          measurement: workPageHttp,
        }),
      );

      const wsStream = yield* openWs();
      const streamAfterSequence = (yield* projectionStore.getThreadSnapshot(STREAM_THREAD_ID))
        .snapshotSequence;
      const streamQueue = yield* subscribeThread(wsStream, {
        threadId: STREAM_THREAD_ID,
        afterSequence: streamAfterSequence,
      });
      yield* collectUntil(streamQueue, (item) => item.kind === "synchronized");
      yield* wsStream.recorder.awaitFlushed;
      const beforeDispatch = wsStream.recorder.totals();
      const dispatchMessageId = MessageId.make("bench-dispatch-user-msg-1");
      const dispatchResult = yield* wsStream.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "message.dispatch",
        commandId: CommandId.make("bench-dispatch-cmd-1"),
        threadId: STREAM_THREAD_ID,
        messageId: dispatchMessageId,
        text: "Audit WebSocket RX/TX wire overhead across config, thread paging, active streaming, diff previews, and terminal bursts.",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
        modelSelection: {
          instanceId: ProviderInstanceId.make(CODEX_PROVIDER),
          model: "gpt-5.4",
        },
      }).pipe(Effect.orDie);
      yield* collectUntil(
        streamQueue,
        (item) => "sequence" in item && item.sequence >= dispatchResult.sequence,
      );
      yield* wsStream.recorder.awaitFlushed;
      const afterDispatch = wsStream.recorder.totals();
      scenarios.push(
        wsScenarioInput({
          bucket: "active-streaming-ws",
          id: "message-dispatch-tx",
          label: "WS message dispatch TX and run start",
          totals: diffWebSocketTransferTotals(afterDispatch, beforeDispatch),
        }),
      );
      const beforeStreaming = afterDispatch;

      const liveRunId = RunId.make(`bench-live-run-${mode}`);
      const liveNodeId = NodeId.make(`bench-live-node-${mode}`);
      const liveProviderInstanceId = ProviderInstanceId.make("codex");
      const liveProviderThreadId = ProviderThreadId.make(`bench-live-pt-${mode}`);
      const liveProviderTurnId = ProviderTurnId.make(`bench-live-pturn-${mode}`);
      const liveUserMsgId = MessageId.make(`bench-live-user-${mode}`);
      const liveReasoningId = TurnItemId.make(`bench-live-reasoning-${mode}`);
      const liveMessageId = MessageId.make(`bench-live-msg-${mode}`);
      const liveAssistantId = TurnItemId.make(`bench-live-assistant-${mode}`);
      const liveCommandId = TurnItemId.make(`bench-live-cmd-${mode}`);
      const liveRunRecord = {
        id: liveRunId,
        threadId: STREAM_THREAD_ID,
        ordinal: 3,
        providerInstanceId: liveProviderInstanceId,
        modelSelection: { instanceId: liveProviderInstanceId, model: "gpt-5.4" },
        providerThreadId: null,
        userMessageId: liveUserMsgId,
        rootNodeId: liveNodeId,
        activeAttemptId: null,
        status: "running" as const,
        requestedAt: FIXED_TIME,
        startedAt: FIXED_TIME,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      };
      const liveCommon = (occurredAt: DateTime.Utc) => ({
        threadId: STREAM_THREAD_ID,
        runId: liveRunId,
        nodeId: liveNodeId,
        driver: CODEX_PROVIDER,
        providerInstanceId: liveProviderInstanceId,
        occurredAt,
      });

      yield* sink.write({
        events: [
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-stream-start-${mode}`),
            type: "run.created",
            payload: liveRunRecord,
          },
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-stream-r-create-${mode}`),
            type: "turn-item.updated",
            payload: {
              id: liveReasoningId,
              type: "reasoning",
              threadId: STREAM_THREAD_ID,
              runId: liveRunId,
              nodeId: liveNodeId,
              providerThreadId: liveProviderThreadId,
              providerTurnId: liveProviderTurnId,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 100,
              status: "running",
              title: "Reasoning",
              text: "Analyzing transport framing and compression headroom.",
              streaming: true,
              startedAt: FIXED_TIME,
              completedAt: null,
              updatedAt: FIXED_TIME,
            },
          },
        ],
      });

      let reasoningText = "Analyzing transport framing and compression headroom.";
      let streamedChunks = 0;
      for (let chunk = 0; chunk < 25; chunk++) {
        reasoningText += ` Chunk ${chunk + 1}: checking repeated schema fields, RPC ack frames, and progressive delta growth across streaming items.`;
        const chunkAt = DateTime.makeUnsafe(DateTime.toEpochMillis(FIXED_TIME) + (chunk + 1) * 100);
        const written = yield* sink.write({
          events: [
            {
              ...liveCommon(chunkAt),
              id: EventId.make(`bench-stream-r-up-${mode}-${chunk}`),
              type: "turn-item.updated",
              payload: {
                id: liveReasoningId,
                type: "reasoning",
                threadId: STREAM_THREAD_ID,
                runId: liveRunId,
                nodeId: liveNodeId,
                providerThreadId: liveProviderThreadId,
                providerTurnId: liveProviderTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 100,
                status: chunk === 24 ? "completed" : "running",
                title: "Reasoning",
                text: reasoningText,
                streaming: chunk !== 24,
                startedAt: FIXED_TIME,
                completedAt: chunk === 24 ? chunkAt : null,
                updatedAt: chunkAt,
              },
            },
          ],
        });
        const seq = written.at(-1)!.sequence;
        yield* collectUntil(streamQueue, (item) => "sequence" in item && item.sequence >= seq);
        streamedChunks += 1;
      }

      let assistantText = "Summary of measured wire bottlenecks:";
      const assistantCreated = yield* sink.write({
        events: [
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-stream-a-msg-${mode}`),
            type: "message.updated",
            payload: {
              id: liveMessageId,
              threadId: STREAM_THREAD_ID,
              runId: liveRunId,
              nodeId: liveNodeId,
              role: "assistant",
              text: assistantText,
              attachments: [],
              streaming: true,
              createdAt: FIXED_TIME,
              updatedAt: FIXED_TIME,
              createdBy: "agent",
              creationSource: "web",
            },
          },
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-stream-a-create-${mode}`),
            type: "turn-item.updated",
            payload: {
              id: liveAssistantId,
              type: "assistant_message",
              threadId: STREAM_THREAD_ID,
              runId: liveRunId,
              nodeId: liveNodeId,
              providerThreadId: liveProviderThreadId,
              providerTurnId: liveProviderTurnId,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 101,
              status: "running",
              title: null,
              messageId: liveMessageId,
              text: assistantText,
              streaming: true,
              startedAt: FIXED_TIME,
              completedAt: null,
              updatedAt: FIXED_TIME,
            },
          },
        ],
      });
      yield* collectUntil(
        streamQueue,
        (item) => "sequence" in item && item.sequence >= assistantCreated.at(-1)!.sequence,
      );

      for (let chunk = 0; chunk < 25; chunk++) {
        assistantText += ` Detail ${chunk + 1}: sending full accumulated text on every token update causes quadratic growth across long assistant turns.`;
        const chunkAt = DateTime.makeUnsafe(
          DateTime.toEpochMillis(FIXED_TIME) + 3_000 + (chunk + 1) * 100,
        );
        const written = yield* sink.write({
          events: [
            {
              ...liveCommon(chunkAt),
              id: EventId.make(`bench-stream-a-up-${mode}-${chunk}`),
              type: "turn-item.updated",
              payload: {
                id: liveAssistantId,
                type: "assistant_message",
                threadId: STREAM_THREAD_ID,
                runId: liveRunId,
                nodeId: liveNodeId,
                providerThreadId: liveProviderThreadId,
                providerTurnId: liveProviderTurnId,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 101,
                status: chunk === 24 ? "completed" : "running",
                title: null,
                messageId: liveMessageId,
                text: assistantText,
                streaming: chunk !== 24,
                startedAt: FIXED_TIME,
                completedAt: chunk === 24 ? chunkAt : null,
                updatedAt: chunkAt,
              },
            },
          ],
        });
        const seq = written.at(-1)!.sequence;
        yield* collectUntil(streamQueue, (item) => "sequence" in item && item.sequence >= seq);
        streamedChunks += 1;
      }

      assert.equal(streamedChunks, 50);
      yield* wsStream.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "active-streaming-ws",
          id: "turn-streaming-chunks",
          label: "WS active turn 50 streaming chunks",
          totals: diffWebSocketTransferTotals(wsStream.recorder.totals(), beforeStreaming),
        }),
      );
      yield* wsStream.close;

      yield* sink.write({
        events: [
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-cmd-create-${mode}`),
            type: "turn-item.updated",
            payload: {
              id: liveCommandId,
              type: "command_execution",
              threadId: STREAM_THREAD_ID,
              runId: liveRunId,
              nodeId: liveNodeId,
              providerThreadId: liveProviderThreadId,
              providerTurnId: liveProviderTurnId,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 102,
              status: "running",
              title: "Run test suite",
              input: "vp test run apps/server/integration",
              output: "",
              startedAt: FIXED_TIME,
              completedAt: null,
              updatedAt: FIXED_TIME,
            },
          },
        ],
      });
      const wsCommand = yield* openWs();
      const cmdFramesQueue = yield* Queue.unbounded<{
        readonly kind: string;
        readonly text: string;
        readonly running: boolean;
      }>();
      yield* wsCommand.client[ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput]({
        threadId: STREAM_THREAD_ID,
        itemId: liveCommandId,
      }).pipe(
        Stream.runForEach((frame) => Queue.offer(cmdFramesQueue, frame)),
        Scope.provide(wsCommand.scope),
        Effect.forkIn(wsCommand.scope),
      );
      const initialCmdFrame = yield* Queue.take(cmdFramesQueue);
      assert.equal(initialCmdFrame.kind, "replace");
      assert.isTrue(initialCmdFrame.running);
      let liveCmdText = initialCmdFrame.text;
      let liveCmdFrames = 0;
      const expectedBurstLines: string[] = [];
      for (let burst = 0; burst < 20; burst++) {
        const line = `PASS apps/server/src/suite-${String(burst + 1).padStart(2, "0")}.test.ts (12 tests) 142ms\n`;
        expectedBurstLines.push(line);
        yield* commandOutputHub.append({
          threadId: STREAM_THREAD_ID,
          itemId: liveCommandId,
          chunk: line,
        });
        const frame = yield* Queue.take(cmdFramesQueue);
        assert.isTrue(frame.running);
        liveCmdText = frame.kind === "append" ? liveCmdText + frame.text : frame.text;
        liveCmdFrames += 1;
      }
      assert.equal(liveCmdFrames, 20);
      assert.equal(liveCmdText, expectedBurstLines.join(""));
      yield* commandOutputHub.finish({ threadId: STREAM_THREAD_ID, itemId: liveCommandId });
      yield* sink.write({
        events: [
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-cmd-finish-${mode}`),
            type: "turn-item.updated",
            payload: {
              id: liveCommandId,
              type: "command_execution",
              threadId: STREAM_THREAD_ID,
              runId: liveRunId,
              nodeId: liveNodeId,
              providerThreadId: liveProviderThreadId,
              providerTurnId: liveProviderTurnId,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 102,
              status: "completed",
              title: "Run test suite",
              input: "vp test run apps/server/integration",
              output: expectedBurstLines.join(""),
              exitCode: 0,
              startedAt: FIXED_TIME,
              completedAt: FIXED_TIME,
              updatedAt: FIXED_TIME,
            },
          },
          {
            ...liveCommon(FIXED_TIME),
            id: EventId.make(`bench-stream-run-done-${mode}`),
            type: "run.updated",
            payload: { ...liveRunRecord, status: "completed", completedAt: FIXED_TIME },
          },
        ],
      });
      const finalCmdFrames = yield* collectUntil(cmdFramesQueue, (frame) => !frame.running);
      assert.isAbove(finalCmdFrames.length, 0);
      yield* wsCommand.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "active-streaming-ws",
          id: "command-output-stream",
          label: "WS subscribeCommandOutput 20 bursts",
          totals: wsCommand.recorder.totals(),
        }),
      );
      yield* wsCommand.close;

      const wsControl = yield* openWs();
      const beforeControl = wsControl.recorder.totals();
      for (let index = 0; index < 5; index++) {
        const probe = yield* wsControl.client[WS_METHODS.serverProbe]({}).pipe(Effect.orDie);
        assert.isString(probe.serverTime);
      }
      for (let index = 0; index < 4; index++) {
        yield* wsControl.client[WS_METHODS.serverReportClientActivity]({
          environmentId: BENCH_ENV_ID,
          clientId: "wire-bench-web",
          clientKind: "web",
          visible: true,
          focused: true,
          recentlyInteracted: true,
          appState: "active",
          scopes: [
            { type: "server-config" },
            { type: "provider-status" },
            { type: "vcs-status", cwd: BENCH_WORKSPACE_ROOT },
            { type: "thread", threadId: STREAM_THREAD_ID },
          ],
          ttlMs: 45_000,
          observedAt: FIXED_TIME,
        }).pipe(Effect.orDie);
      }
      yield* wsControl.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "thread.visit",
        commandId: CommandId.make(`bench-visit-${mode}`),
        threadId: STREAM_THREAD_ID,
        visitedAt: REFRESHED_ISO_A,
        opened: true,
      }).pipe(Effect.orDie);
      yield* wsControl.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "active-streaming-ws",
          id: "ws-control-and-activity-tx",
          label: "WS probes, activity reports and visit TX",
          totals: diffWebSocketTransferTotals(wsControl.recorder.totals(), beforeControl),
        }),
      );
      yield* wsControl.close;

      const latestShellSnapshot = yield* projectionStore.getShellSnapshot();
      const shellResumeHttp = yield* httpGet(
        `/api/orchestration/shell?${CLIENT_SHELL_QUERY}&resumeFrom=${latestShellSnapshot.snapshotSequence}`,
      );
      assert.equal(shellResumeHttp.status, 200);
      const decodedShellResume = yield* decodeShellResumable(
        Buffer.from(shellResumeHttp.decodedBody).toString(),
      );
      assert.isTrue(decodedShellResume.resumable);
      scenarios.push(
        httpScenarioInput({
          bucket: "reconnect-resume",
          id: "shell-resume-check",
          label: "HTTP fleet shell resumeFrom check",
          transport: "http-get",
          measurement: shellResumeHttp,
        }),
      );

      const wsIdleResume = yield* openWs();
      const idleItems = yield* wsIdleResume.client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
        ...CLIENT_THREAD_SUBSCRIPTION,
        threadId: FOLDED_THREAD_ID,
        afterSequence: foldedSnapshot.snapshotSequence,
      }).pipe(
        Stream.takeUntil((item) => item.kind === "synchronized"),
        Stream.runCollect,
        Scope.provide(wsIdleResume.scope),
        Effect.orDie,
      );
      assert.deepEqual(
        idleItems.map((item) => item.kind),
        ["synchronized"],
      );
      yield* wsIdleResume.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "reconnect-resume",
          id: "resume-idle-thread",
          label: "WS idle thread resume",
          totals: wsIdleResume.recorder.totals(),
        }),
      );
      yield* wsIdleResume.close;

      const latestBeforeShortTurn = (yield* projectionStore.getThreadSnapshot(STREAM_THREAD_ID))
        .snapshotSequence;
      const shortTurnStored = yield* sink.write({
        events: turnEvents(CODEX_PROVIDER, 3, false).map((event) => ({
          ...event,
          id: EventId.make(`${event.id}-${mode}`),
          threadId: STREAM_THREAD_ID,
          payload:
            "threadId" in event.payload
              ? { ...event.payload, threadId: STREAM_THREAD_ID }
              : event.payload,
        })) as ReadonlyArray<OrchestrationV2DomainEvent>,
      });
      const wsShortResume = yield* openWs();
      const shortResumeItems = yield* wsShortResume.client[
        ORCHESTRATION_V2_WS_METHODS.subscribeThread
      ]({
        ...CLIENT_THREAD_SUBSCRIPTION,
        threadId: STREAM_THREAD_ID,
        afterSequence: latestBeforeShortTurn,
      }).pipe(
        Stream.takeUntil((item) => item.kind === "synchronized"),
        Stream.runCollect,
        Scope.provide(wsShortResume.scope),
        Effect.orDie,
      );
      assert.isTrue(
        shortResumeItems.some(
          (item) => "sequence" in item && item.sequence === shortTurnStored.at(-1)!.sequence,
        ),
      );
      yield* wsShortResume.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "reconnect-resume",
          id: "resume-short-turn",
          label: "WS short turn replay resume",
          totals: wsShortResume.recorder.totals(),
        }),
      );
      yield* wsShortResume.close;

      const wsTerm1 = yield* openWs();
      const termQueue1 = yield* Queue.unbounded<TerminalAttachStreamEvent>();
      yield* wsTerm1.client[WS_METHODS.terminalAttach]({
        threadId: TERMINAL_THREAD_ID,
        terminalId: "default",
        cwd: terminalCwd,
        cols: 120,
        rows: 36,
      }).pipe(
        Stream.runForEach((event) => Queue.offer(termQueue1, event)),
        Scope.provide(wsTerm1.scope),
        Effect.forkIn(wsTerm1.scope),
      );
      yield* collectUntil(termQueue1, (event) => event.type === "snapshot");
      const pty = ptyAdapter.processes[0];
      if (!pty) return yield* Effect.die("Expected in-memory PTY process");
      for (const data of TERMINAL_KEYSTROKES) {
        yield* wsTerm1.client[WS_METHODS.terminalWrite]({
          threadId: TERMINAL_THREAD_ID,
          terminalId: "default",
          data,
        }).pipe(Effect.orDie);
      }
      assert.deepEqual(pty.writes, [...TERMINAL_KEYSTROKES]);
      const marker = `__BENCH_TERM_END_${mode}__`;
      for (let group = 0; group < 16; group++) {
        const lines: string[] = [];
        for (let offset = 0; offset < 5; offset++) {
          const lineNumber = group * 5 + offset + 1;
          lines.push(
            `\x1b[32m[${String(lineNumber).padStart(3, "0")}]\x1b[0m compiled packages/contracts/src/module-${String(lineNumber).padStart(2, "0")}.ts -> dist/module-${String(lineNumber).padStart(2, "0")}.mjs in 18ms\r\n`,
          );
        }
        const burstToken = group === 15 ? `${marker}\r\n` : "";
        const expectedTail =
          group === 15 ? marker : `module-${String((group + 1) * 5).padStart(2, "0")}.mjs`;
        pty.emitData(`${lines.join("")}${burstToken}`);
        yield* collectUntil(
          termQueue1,
          (event) => event.type === "output" && event.data.includes(expectedTail),
        );
      }
      yield* wsTerm1.recorder.awaitFlushed;
      const firstTermTotals = wsTerm1.recorder.totals();
      yield* wsTerm1.close;

      const wsTerm2 = yield* openWs();
      const reattachEvents = yield* wsTerm2.client[WS_METHODS.terminalAttach]({
        threadId: TERMINAL_THREAD_ID,
        terminalId: "default",
        cwd: terminalCwd,
        cols: 120,
        rows: 36,
        resume: true,
      }).pipe(
        Stream.takeUntil((event) => event.type === "snapshot"),
        Stream.runCollect,
        Scope.provide(wsTerm2.scope),
        Effect.orDie,
      );
      const reattachSnap = reattachEvents.find((event) => event.type === "snapshot");
      assert.isDefined(reattachSnap);
      if (reattachSnap?.type === "snapshot") {
        assert.include(reattachSnap.snapshot.history, marker);
      }
      yield* wsTerm2.recorder.awaitFlushed;
      const reattachTotals = wsTerm2.recorder.totals();
      yield* wsTerm2.close;
      scenarios.push(
        wsScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "terminal-burst-and-reattach",
          label: "WS terminal 80 lines and reattach",
          totals: {
            wireBytes: firstTermTotals.rxWireBytes + reattachTotals.rxWireBytes,
            decodedBytes: firstTermTotals.rxDecodedBytes + reattachTotals.rxDecodedBytes,
            messages: firstTermTotals.rxMessages + reattachTotals.rxMessages,
            rxWireBytes: firstTermTotals.rxWireBytes + reattachTotals.rxWireBytes,
            txWireBytes: firstTermTotals.txWireBytes + reattachTotals.txWireBytes,
            totalWireBytes: firstTermTotals.totalWireBytes + reattachTotals.totalWireBytes,
            rxDecodedBytes: firstTermTotals.rxDecodedBytes + reattachTotals.rxDecodedBytes,
            txDecodedBytes: firstTermTotals.txDecodedBytes + reattachTotals.txDecodedBytes,
            rxMessages: firstTermTotals.rxMessages + reattachTotals.rxMessages,
            txMessages: firstTermTotals.txMessages + reattachTotals.txMessages,
            upgradeRxBytes: 0,
            upgradeTxBytes: 0,
          },
        }),
      );

      const wsVcs = yield* openWs();
      const vcsQueue = yield* Queue.unbounded<VcsStatusStreamEvent>();
      yield* wsVcs.client[WS_METHODS.subscribeVcsStatus]({
        cwd: BENCH_WORKSPACE_ROOT,
        includeRemote: true,
      }).pipe(
        Stream.runForEach((event) => Queue.offer(vcsQueue, event)),
        Scope.provide(wsVcs.scope),
        Effect.forkIn(wsVcs.scope),
      );
      let sawLocal = false;
      let sawRemote = false;
      yield* collectUntil(vcsQueue, (event) => {
        if (event._tag === "snapshot") {
          sawLocal = true;
          if (event.remote !== null) sawRemote = true;
        }
        if (event._tag === "localUpdated") sawLocal = true;
        if (event._tag === "remoteUpdated") sawRemote = true;
        return sawLocal && sawRemote;
      });
      for (const revision of [1, 2]) {
        currentVcsLocalStatus = makeVcsLocalStatus(40, revision);
        vcsRefStamp = `refs-rev-${revision}`;
        yield* vcsBroadcaster.refreshLocalStatus(BENCH_WORKSPACE_ROOT);
        yield* collectUntil(
          vcsQueue,
          (event) =>
            event._tag === "localUpdated" &&
            event.local.workingTree.insertions === currentVcsLocalStatus.workingTree.insertions,
        );
      }
      yield* wsVcs.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "vcs-status-stream",
          label: "WS subscribeVcsStatus initial and 2 edits",
          totals: wsVcs.recorder.totals(),
        }),
      );
      yield* wsVcs.close;

      const wsWorkspace = yield* openWs();
      const beforeReviewDiff = wsWorkspace.recorder.totals();
      const diffPreview = yield* wsWorkspace.client[WS_METHODS.reviewGetDiffPreview]({
        cwd: BENCH_WORKSPACE_ROOT,
        sourceKind: "working-tree",
      }).pipe(Effect.orDie);
      assert.equal(diffPreview.sources.length, 1);
      assert.equal(diffPreview.sources[0]?.files?.length, 12);
      yield* wsWorkspace.recorder.awaitFlushed;
      const reviewDiffTotals = diffWebSocketTransferTotals(
        wsWorkspace.recorder.totals(),
        beforeReviewDiff,
      );
      assert.isAtLeast(reviewDiffTotals.rxMessages, 2);
      scenarios.push(
        wsScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "review-diff-preview",
          label: "WS review diff preview 12 files split-frame",
          totals: reviewDiffTotals,
        }),
      );

      const beforeEntries = wsWorkspace.recorder.totals();
      const entriesResult = yield* wsWorkspace.client[WS_METHODS.projectsListEntries]({
        cwd: BENCH_WORKSPACE_ROOT,
      }).pipe(Effect.orDie);
      assert.equal(entriesResult.entries.length, 80);
      yield* wsWorkspace.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "projects-list-entries",
          label: "WS projects list entries 80 entries",
          totals: diffWebSocketTransferTotals(wsWorkspace.recorder.totals(), beforeEntries),
        }),
      );
      yield* wsWorkspace.close;

      const prDiffPayload: PullRequestDiffInput = {
        projectId: BENCH_PROJECT_ID,
        repository: "example/supaterm",
        number: 48500,
      };
      const prDiffHttp = yield* measureHttpPost({
        url: `${base}/api/pull-requests/diff`,
        body: JSON.stringify(prDiffPayload),
        acceptEncoding,
        headers: { [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION) },
      }).pipe(Effect.orDie);
      assert.equal(prDiffHttp.status, 200);
      const decodedPrDiff = yield* decodePullRequestDiff(
        Buffer.from(prDiffHttp.decodedBody).toString(),
      );
      assert.include(decodedPrDiff.patch, "compactWireEnvelope");
      scenarios.push(
        httpScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "pr-diff-http",
          label: "HTTP POST pull-requests diff 15 files",
          transport: "http-post",
          measurement: prDiffHttp,
        }),
      );

      const sseHttp = yield* httpGet("/api/benchmark/sse");
      assert.equal(sseHttp.status, 200);
      const sseBody = Buffer.from(sseHttp.decodedBody).toString();
      assert.include(sseBody, "Peer relay status update 25");
      scenarios.push(
        httpScenarioInput({
          bucket: "terminal-vcs-diff-sse",
          id: "sse-event-stream",
          label: "HTTP SSE eventStreamResponse helper 25 events",
          transport: "http-sse",
          measurement: sseHttp,
        }),
      );

      const wsTelemetry = yield* openWs();
      const poll1 = yield* wsTelemetry.client[WS_METHODS.serverGetResourceTelemetryHistory]({
        windowMs: 300_000,
        bucketMs: 5_000,
      }).pipe(Effect.orDie);
      assert.isAbove(poll1.buckets.length, 0);
      const poll2 = yield* wsTelemetry.client[WS_METHODS.serverGetResourceTelemetryHistory]({
        windowMs: 300_000,
        bucketMs: 5_000,
      }).pipe(Effect.orDie);
      assert.equal(poll2.buckets.length, poll1.buckets.length);
      yield* wsTelemetry.recorder.awaitFlushed;
      scenarios.push(
        wsScenarioInput({
          bucket: "telemetry-diagnostics",
          id: "telemetry-history-poll",
          label: "WS resourceTelemetryHistory 2x poll",
          totals: wsTelemetry.recorder.totals(),
        }),
      );
      yield* wsTelemetry.close;

      return { mode, scenarios } satisfies WireModeRun;
    }),
  );
});

it.live("enforces bidirectional RX+TX wire transfer benchmarks across real server handlers", () =>
  Effect.gen(function* () {
    const remote = yield* runModeBenchmark("remote");
    const uncompressed = yield* runModeBenchmark("uncompressed");

    const report = buildWireTransferBenchmarkReport({ remote, uncompressed });
    const markdown = formatWireBenchmarkMarkdown(report);
    const json = formatWireBenchmarkJson(report);

    assert.equal(report.modes.remote.buckets.length, WIRE_BENCHMARK_BUCKETS.length);
    assert.equal(report.modes.uncompressed.buckets.length, WIRE_BENCHMARK_BUCKETS.length);

    for (const modeSummary of [report.modes.remote, report.modes.uncompressed]) {
      assert.isAbove(modeSummary.composite.rxWireBytes, 0);
      assert.isAbove(modeSummary.composite.txWireBytes, 0);
      assert.equal(
        modeSummary.composite.totalWireBytes,
        modeSummary.composite.rxWireBytes + modeSummary.composite.txWireBytes,
      );
      for (const bucket of modeSummary.buckets) {
        assert.isAbove(bucket.scenarios.length, 0);
        for (const scenario of bucket.scenarios) {
          assert.isAbove(scenario.rxWireBytes, 0, `${modeSummary.mode}:${scenario.id} rx`);
          assert.isAbove(scenario.txWireBytes, 0, `${modeSummary.mode}:${scenario.id} tx`);
        }
      }
    }

    assert.isBelow(
      report.modes.remote.composite.totalWireBytes,
      report.modes.uncompressed.composite.totalWireBytes,
    );

    const fs = yield* FileSystem.FileSystem;
    const outputPaths = yield* Config.all({
      report: Config.String("SUPATERM_WIRE_BENCHMARK_REPORT_PATH").pipe(Config.withDefault("")),
      result: Config.String("SUPATERM_WIRE_BENCHMARK_RESULT_PATH").pipe(Config.withDefault("")),
    });
    if (outputPaths.report !== "") {
      yield* fs.writeFileString(outputPaths.report, markdown);
    }
    if (outputPaths.result !== "") {
      yield* fs.writeFileString(outputPaths.result, json);
    }

    yield* Effect.log(markdown);
    assert.deepEqual(wireTransferBenchmarkViolations(report), []);
  }).pipe(Effect.provide(NodeServices.layer)),
);
