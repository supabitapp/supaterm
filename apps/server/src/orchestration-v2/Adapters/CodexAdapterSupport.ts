import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ProviderCapabilities,
  OrchestrationV2ProviderSession,
} from "@supaterm/contracts/orchestrationV2";
import {
  defaultInstanceIdForDriver,
  ProviderDriverKind,
  type ProviderInstanceId,
} from "@supaterm/contracts/providerInstance";
import type { CodexSettings } from "@supaterm/contracts/settings";
import type * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import type * as McpProviderSessions from "@supaterm/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@supaterm/provider-core/server/ProviderEventLoggers";
import { AgentScope, type CodexWorkers } from "@supaterm/shared/AgentScope";
import type * as CodexClient from "effect-codex-app-server/client";
import * as Context from "effect/Context";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Scope from "effect/Scope";

import type * as ServerSettings from "../../serverSettings.ts";
import type { ServerConfig } from "../../config.ts";
import * as PortScanner from "../../preview/PortScanner.ts";

export const CODEX_DRIVER_KIND = ProviderDriverKind.make("codex");
export const CODEX_DEFAULT_INSTANCE_ID = defaultInstanceIdForDriver(CODEX_DRIVER_KIND);

export const codexViewedIdlePolicy = (invalidated: Effect.Effect<void> = Effect.never) => ({
  timeoutMs: 8 * 60 * 1000,
  invalidated,
});

export const CodexProviderCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: true,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: true,
    canForkThread: true,
    canForkFromTurn: true,
    canForkFromSubagentThread: true,
    forkWhileSourceActive: "stable",
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsActiveSteering: true,
    activeSteeringDuringCompaction: true,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: true,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: true,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: true,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: true,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    supportsStructuredQuestions: true,
  },
  subagents: {
    supportsSubagents: true,
    exposesSubagentThreadIds: true,
    emitsSubagentLifecycle: true,
    canWaitForSubagents: true,
    canCloseSubagents: true,
    canForkSubagentThread: true,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: true,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: true,
    providerCanRollbackConversation: true,
    providerRollbackReturnsSnapshot: true,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
  runtimePolicy: {
    enforcement: "native",
  },
} satisfies OrchestrationV2ProviderCapabilities;

export interface CodexAppServerClientOpenInput {
  readonly instanceId: ProviderInstanceId;
  readonly threadId: ThreadId;
  readonly providerSessionId: OrchestrationV2ProviderSession["id"];
  readonly runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy;
  readonly settings: CodexSettings;
  readonly environment: NodeJS.ProcessEnv;
}

export interface CodexAppServerClientFactoryShape {
  readonly open: (input: CodexAppServerClientOpenInput) => Effect.Effect<
    CodexClient.CodexAppServerClient["Service"] & {
      readonly workers?: CodexWorkers;
      readonly windowsShellThreads?: Effect.Effect<ReadonlyArray<string>>;
      /** Remembers the running program's file. The inner effect tells whether it is gone since. */
      readonly watchProgram?: Effect.Effect<Effect.Effect<boolean>>;
    },
    ProviderAdapter.ProviderAdapterOpenSessionError,
    Scope.Scope
  >;
}

export class CodexAppServerClientFactory extends Context.Service<
  CodexAppServerClientFactory,
  CodexAppServerClientFactoryShape
>()("supaterm/orchestration-v2/Adapters/CodexAdapterSupport/CodexAppServerClientFactory") {}

export type CodexAdapterDriverEnv =
  | CodexAppServerClientFactory
  | Digest.Digest
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions
  | Path.Path
  | PortScanner.PortDiscovery
  | ServerSettings.ServerSettingsService
  | ServerConfig;

export const layerAppServerClientFactory: Layer.Layer<
  CodexAppServerClientFactory,
  never,
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | PortScanner.PortDiscovery
  | ProviderEventLoggers.ProviderEventLoggers
> = Layer.effect(
  CodexAppServerClientFactory,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fileSystem = yield* FileSystem.FileSystem;
    const eventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
    const agentScope = yield* AgentScope;
    const portDiscovery = yield* PortScanner.PortDiscovery;

    return CodexAppServerClientFactory.of({
      // `openCodexAppServerClient` owns the `CodexAdapter.open` span.
      open: Effect.fnUntraced(function* (input) {
        const { openCodexAppServerClient } = yield* Effect.tryPromise({
          try: () => import("./CodexAdapter.ts"),
          catch: (cause) =>
            new ProviderAdapter.ProviderAdapterOpenSessionError({
              driver: CODEX_DRIVER_KIND,
              providerSessionId: input.providerSessionId,
              cause,
            }),
        });
        return yield* openCodexAppServerClient(input).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(ProviderEventLoggers.ProviderEventLoggers, eventLoggers),
          Effect.provideService(AgentScope, agentScope),
          Effect.provideService(PortScanner.PortDiscovery, portDiscovery),
        );
      }),
    });
  }),
);

export function enabledSkillNames(
  skills: ReadonlyArray<{ readonly name: string; readonly enabled: boolean }>,
): ReadonlySet<string> {
  return new Set(skills.flatMap((skill) => (skill.enabled ? [skill.name] : [])));
}
