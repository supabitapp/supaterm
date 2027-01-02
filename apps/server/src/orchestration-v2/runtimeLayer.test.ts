import * as RelayCompanion from "../relay/RelayCompanion.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as WorkflowAgentThreads from "../workflows/WorkflowAgentThreads.ts";
import * as WorkflowStore from "../workflows/WorkflowStore.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ThreadIssueService from "./ThreadIssueService.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import { agentMessageId, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { WorkflowForge, unavailable as unavailableForge } from "../workflows/WorkflowForge.ts";
import * as IrohHelper from "../iroh/IrohHelper.ts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@supaterm/shared/composerContextReferences";
import { createOrchestrationV2TurnItemVisibility } from "@supaterm/shared/orchestrationV2Timeline";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as SecretResolver from "../secrets/SecretResolver.ts";
import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as ServerSourceControlHost from "../sourceControl/ServerSourceControlHost.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";
import * as McpProviderSessions from "@supaterm/provider-core/server/McpProviderSessions";
import { canSuggestPrompt } from "@supaterm/provider-core/server/promptSuggestion";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import type { ApplicationStoredEvent } from "@supaterm/contracts/applicationEvent";
import {
  CheckpointId,
  CheckpointRef,
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  TurnItemId,
  ProjectId,
  ProviderSessionId,
  ProviderTurnId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import { ScheduledTaskError } from "@supaterm/contracts/scheduledTask";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2RuntimeRequest,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { createAttachmentId } from "../attachmentStore.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@supaterm/provider-core/server/driver";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as Orchestrator from "./Orchestrator.ts";
import { ROLLBACK_FAILED_MESSAGE } from "./CheckpointRollbackService.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import * as EventStore from "./EventStore.ts";
import {
  makeRun,
  makeThread,
  makeTurnItem,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as ProjectionReplay from "../../testkit/ProjectionReplay.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { resolveAutoMarkDoneAt } from "./ThreadDoneService.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import { layerNoTaskFolders } from "../../testkit/ProviderTurnStartFixtures.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import { shellStreamItemFromThreadShell, toShellApplicationEvent } from "./ShellStream.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ThreadWorkspaceService from "../project/ThreadWorkspaceService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as DeviceHost from "../device/DeviceHost.ts";
import * as DeviceService from "../device/DeviceService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ResourceCleanupService from "./ResourceCleanupService.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as DelegatedTaskQuestionReactor from "./DelegatedTaskQuestionReactor.ts";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";

const layerProjectSetupScriptRunnerNoScript = Layer.succeed(
  ProjectSetupScriptRunner.ProjectSetupScriptRunner,
  {
    runForThread: () => Effect.succeed({ status: "no-script" }),
  },
);

const layerWorkspacePathsNoop = Layer.succeed(WorkspacePaths.WorkspacePaths, {
  normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
  resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
    Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
});

const layerProjectEnrichmentNoop = Layer.succeed(
  ProjectEnrichmentService.ProjectEnrichmentService,
  {
    peek: () =>
      Effect.succeed({
        repositoryIdentity: null,
        faviconPath: null,
        repositoryIdentityResolved: false,
      }),
    request: () => Effect.void,
    readRepositoryIdentity: () => Effect.succeed(null),
    getAvailable: () =>
      Effect.succeed({
        repositoryIdentity: null,
        faviconPath: null,
        repositoryIdentityResolved: false,
      }),
    invalidate: () => Effect.void,
    refreshRepositoryIdentity: () => Effect.void,
    subscribeChanges: Effect.never,
  },
);

const layerServerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "supaterm-orchestration-v2-runtime-layer-",
}).pipe(Layer.provide(NodeServices.layer));

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const alternateInstanceId = ProviderInstanceId.make("codex_alternate");

const layerVcsProcess = VcsProcess.layer.pipe(Layer.provide(NodeServices.layer));

const layerGitVcsDriverTest = GitVcsDriver.layer.pipe(
  Layer.provide(layerVcsProcess),
  Layer.provide(NodeServices.layer),
);

const layerVcsDriverRegistryTest = VcsDriverRegistry.layer.pipe(
  Layer.provide(layerVcsProcess),
  Layer.provide(layerServerConfig),
  Layer.provide(NodeServices.layer),
);

const layerSourceControlProviderRegistryTest = SourceControlProviderRegistry.layer.pipe(
  Layer.provide(SourceControlBuiltInDrivers.layer),
  Layer.provide(ServerSourceControlHost.layer),
  Layer.provide(layerVcsDriverRegistryTest),
  Layer.provide(layerVcsProcess),
  Layer.provide(layerGitVcsDriverTest),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(NodeServices.layer),
);

const layerPlatformTest = Layer.mergeAll(
  RepositoryIdentityResolver.layer,
  layerProjectSetupScriptRunnerNoScript,
  layerSourceControlProviderRegistryTest,
  layerGitVcsDriverTest,
  layerVcsDriverRegistryTest,
  layerProjectEnrichmentNoop,
  layerWorkspacePathsNoop,
  FetchHttpClient.layer,
  WorktreeSetupTracker.layer,
  ProjectCloneTracker.layer.pipe(
    Layer.provide(
      SourceControlRepositoryService.layer.pipe(
        Layer.provide(layerGitVcsDriverTest),
        Layer.provide(layerSourceControlProviderRegistryTest),
        Layer.provide(NodeServices.layer),
      ),
    ),
  ),
).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provide(layerServerConfig),
);

const layerCheckpointStoreTest = CheckpointStore.layer.pipe(
  Layer.provide(layerVcsDriverRegistryTest),
);

const driver = ProviderDriverKind.make("codex");
const orchestrationAdapter = {
  instanceId: modelSelection.instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("sessions are not used by lifecycle tests"),
} as ProviderAdapter.ProviderAdapter["Service"];
const providerInstance = {
  instanceId: modelSelection.instanceId,
  driverKind: driver,
  continuationIdentity: {
    driverKind: driver,
    continuationKey: "codex:test",
  },
  displayName: "Codex test",
  enabled: true,
  snapshot: { getSnapshot: Effect.succeed({}) } as unknown as ProviderInstance["snapshot"],
  orchestrationAdapter,
  textGeneration: {} as ProviderInstance["textGeneration"],
} satisfies ProviderInstance;
const alternateProviderInstance = {
  ...providerInstance,
  instanceId: alternateInstanceId,
  continuationIdentity: {
    driverKind: driver,
    continuationKey: "codex:test:alternate",
  },
  displayName: "Codex alternate test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: alternateInstanceId,
  },
} satisfies ProviderInstance;
const claudeInstanceId = ProviderInstanceId.make("claude_test");
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const claudeProviderInstance = {
  ...providerInstance,
  instanceId: claudeInstanceId,
  driverKind: claudeDriver,
  continuationIdentity: { driverKind: claudeDriver, continuationKey: "claude:test" },
  displayName: "Claude test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: claudeInstanceId,
    driver: claudeDriver,
  },
} satisfies ProviderInstance;

const antigravityInstanceId = ProviderInstanceId.make("antigravity_test");
const antigravityDriver = ProviderDriverKind.make("antigravity");
const antigravityProviderInstance = {
  ...providerInstance,
  instanceId: antigravityInstanceId,
  driverKind: antigravityDriver,
  continuationIdentity: { driverKind: antigravityDriver, continuationKey: "antigravity:test" },
  displayName: "Antigravity test",
  orchestrationAdapter: {
    ...orchestrationAdapter,
    instanceId: antigravityInstanceId,
    driver: antigravityDriver,
    getCapabilities: () =>
      Effect.succeed({
        ...CodexProviderCapabilities,
        turns: { ...CodexProviderCapabilities.turns, supportsNativeGoals: true },
      }),
  },
} satisfies ProviderInstance;

const layerTestProviderInstanceRegistry = Layer.merge(
  ModelManifest.layerTest,
  Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId) =>
      Effect.succeed(
        [
          providerInstance,
          alternateProviderInstance,
          claudeProviderInstance,
          antigravityProviderInstance,
        ].find((instance) => instanceId === instance.instanceId),
      ),
    listInstances: Effect.succeed([
      providerInstance,
      alternateProviderInstance,
      claudeProviderInstance,
      antigravityProviderInstance,
    ]),
    listUnavailable: Effect.succeed([]),
    streamChanges: Stream.empty,
    subscribeChanges: Effect.never,
  }),
);

const layerProjectServiceTest = RuntimeLayer.layerProjectService.pipe(
  Layer.provide(layerProjectEnrichmentNoop),
  Layer.provide(layerWorkspacePathsNoop),
  Layer.provide(layerGitVcsDriverTest),
);

const layerGitWorkflowTest = Layer.merge(
  GitWorkflow.layerGitOnly.pipe(
    Layer.provide(layerGitVcsDriverTest),
    Layer.provide(layerVcsDriverRegistryTest),
    Layer.provide(NodeServices.layer),
  ),
  layerNoTaskFolders,
);

const seedProject = (input: {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultModelSelection: ModelSelection | null;
  readonly createdAt: string;
}) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`seed:${input.projectId}`),
      aggregateKind: "project",
      aggregateId: input.projectId,
      occurredAt: input.createdAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: input.projectId,
        title: input.title,
        workspaceRoot: input.workspaceRoot,
        defaultModelSelection: input.defaultModelSelection,
        scripts: [],
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      },
    }),
  );

const moveProject = (projectId: ProjectId, workspaceRoot: string, updatedAt: string) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`move:${projectId}:${workspaceRoot}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: updatedAt,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.meta-updated",
      payload: { projectId, workspaceRoot, updatedAt },
    }),
  );

// Read-only oracle: projections still equal a replay of these unpruned test logs.
const layerProjectionReplayTest = ProjectionReplay.layer.pipe(
  Layer.provide(
    Layer.merge(
      EventStore.layerFromOrchestrationEventStore.pipe(
        Layer.provide(RuntimeLayer.layerEventInfrastructure),
      ),
      ProjectionStore.layer,
    ),
  ),
);

const layerTest = Layer.mergeAll(
  RuntimeLayer.layer,
  layerProjectionReplayTest,
  RuntimeLayer.layerEventSink,
  ProjectStore.layer,
  ProjectionStore.layer,
  EffectOutbox.layer,
  ThreadCommandExecutor.layer,
).pipe(
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(layerProjectServiceTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

const layerTerminalManagerTest = Layer.effect(
  TerminalManager.TerminalManager,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    TerminalManager.makeWithOptions({
      logsDir: config.terminalLogsDir,
      ptyAdapter: { spawn: () => Effect.die("unused pty") },
    }),
  ),
).pipe(Layer.provide(ProcessRunner.layer));
const bootedSimulatorReady: DeviceHost.DeviceHostAgentReady = {
  nodePath: process.execPath,
  hub: { origin: "http://device.test" },
  agentDevice: null,
  helpers: { serveSimAxSettings: null, serveSimCli: null },
  run: () => Effect.die("Thread cleanup must not run host commands"),
  releaseAgentSession: () => Effect.void,
  devices: {
    list: Effect.succeed({
      devices: [
        {
          id: "phone",
          name: "iPhone",
          platform: "ios",
          version: "26",
          booted: true,
          physical: false,
        },
      ],
      detail: undefined,
    }),
    boot: () => Effect.die("The simulator is already booted"),
    attach: () => Effect.void,
    shutdown: () => Effect.die("Thread cleanup must keep the simulator booted"),
    screenshot: () => Effect.die("unused screenshot"),
  },
};
const bootedSimulatorHost = DeviceHost.DeviceHost.of({
  id: "local",
  label: "Local",
  summary: Effect.succeed({
    id: "local",
    label: "Local",
    kind: "local",
    hubInstalled: true,
    agentDeviceInstalled: true,
    platforms: [{ platform: "ios", available: true }],
  }),
  platformAvailability: (platform) => Effect.succeed({ platform, available: true }),
  ensureReady: () => Effect.succeed(bootedSimulatorReady),
  ensureAgentReady: () => Effect.succeed(bootedSimulatorReady),
  current: Effect.succeed(bootedSimulatorReady),
  stopAgent: Effect.void,
  stop: Effect.void,
});
const layerBaseRuntime = Layer.mergeAll(
  RuntimeLayer.layer,
  RuntimeLayer.layerEventSink,
  RuntimeLayer.layerEventInfrastructure,
  EffectOutbox.layer,
  ProjectionStore.layer,
  ThreadCommandExecutor.layer,
);

const layerScheduledTasksForCleanup = RuntimeLayer.layerScheduledTask.pipe(
  Layer.provide(
    Layer.mergeAll(
      ManagedPolicy.layerTest(),
      ServerSecretStore.layer,
      SecretResolver.layer,
      Scheduler.layer,
      layerTerminalManagerTest,
      ProviderRegistry.layerEmpty,
    ),
  ),
);

const layerProjectDeletionTest = Layer.mergeAll(
  layerBaseRuntime,
  layerScheduledTasksForCleanup,
).pipe(
  Layer.provideMerge(
    ResourceCleanupService.layer.pipe(
      Layer.provide(layerScheduledTasksForCleanup),
      Layer.provide(PreviewManager.layer),
      Layer.provide(layerTerminalManagerTest),
    ),
  ),
  Layer.provideMerge(
    Layer.effect(
      DeviceService.DeviceService,
      DeviceService.makeWithHosts(new Map([[bootedSimulatorHost.id, bootedSimulatorHost]])),
    ),
  ),
  Layer.provideMerge(layerProjectServiceTest),
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  // Exposed so tests can reach the attachments directory that resource cleanup removes from.
  Layer.provideMerge(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provideMerge(layerPlatformTest),
);

it.layer(layerProjectDeletionTest)("project deletion during thread commands", (it) => {
  it.effect(
    "cleanupAttachments removes attachment files, extracted sidecars, and orphaned sidecars",
    () =>
      Effect.gen(function* () {
        const cleanup = yield* ResourceCleanupService.ResourceCleanupService;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const attachmentId = "thread-1-00000000-0000-4000-8000-0000000000aa-ipynb";
        const filePath = path.join(config.attachmentsDir, `${attachmentId}.ipynb`);
        yield* fileSystem.writeFileString(filePath, "{}");
        yield* fileSystem.writeFileString(`${filePath}.txt`, "extracted");
        yield* cleanup.cleanupAttachments([attachmentId]);
        assert.isFalse(yield* fileSystem.exists(filePath));
        assert.isFalse(yield* fileSystem.exists(`${filePath}.txt`));
        yield* fileSystem.writeFileString(`${filePath}.txt`, "orphaned extraction");
        yield* cleanup.cleanupAttachments([attachmentId]);
        assert.isFalse(yield* fileSystem.exists(`${filePath}.txt`));
      }),
  );

  it.effect.each(["thread"] as const)(
    "deleting a %s removes its thread-bound automations through the effect worker",
    (deletion) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        const projectId = ProjectId.make(`automation-delete-project:${deletion}`);
        const threadId = ThreadId.make(`automation-delete-thread:${deletion}`);
        const otherThreadId = ThreadId.make(`automation-surviving-thread:${deletion}`);
        const otherProjectId = ProjectId.make("automation-other-project");
        yield* projects.create({
          commandId: CommandId.make(`automation-create-project:${deletion}`),
          projectId,
          title: "Automation lifecycle",
          workspaceRoot: `/work/automation-lifecycle/${deletion}`,
        });
        for (const id of [threadId, otherThreadId]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`automation-create:${id}`),
            createdBy: "user",
            creationSource: "web",
            threadId: id,
            projectId: id === threadId ? projectId : otherProjectId,
            title: "Automation target",
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
          });
        }
        const save = (name: string, target: ThreadId | null) =>
          tasks.upsert({
            // As schedule_task sends it, so clearing the thread unbinds the task.
            threadMode: target === null ? "new_thread" : "continue",
            id: ScheduledTaskId.make(`automation:${deletion}:${name}`),
            title: name,
            prompt: "Check orchestration progress",
            enabled: true,
            schedule: { type: "interval", everyMs: 60_000 },
            projectId: target === otherThreadId ? otherProjectId : projectId,
            threadId: target,
            workspaceStrategy: { type: "root" },
            modelSelection,
            runtimeMode: "full-access",
            createdBy: "agent",
            creationSource: "mcp",
          });
        const { task: bound } = yield* save("bound", threadId);
        const { task: independent } = yield* save("independent", null);
        yield* save("detached", threadId);
        const { task: detached } = yield* save("detached", null);
        yield* save("moved", threadId);
        const { task: moved } = yield* save("moved", otherThreadId);
        const { task: other } = yield* save("other", otherThreadId);
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`automation-archive:${deletion}`),
          threadId,
        });
        yield* worker.drain();
        assert.include(
          (yield* tasks.list()).tasks.map((task) => task.id),
          bound.id,
        );

        if (deletion === "thread") {
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`automation-delete:${deletion}`),
            threadId,
          });
        } else {
          yield* projects.delete({
            commandId: CommandId.make(`automation-delete:${deletion}`),
            projectId,
            force: true,
          });
        }
        yield* worker.drain();
        const remainingIds = (yield* tasks.list()).tasks.map((task) => task.id);
        assert.notInclude(remainingIds, bound.id);
        assert.includeMembers(remainingIds, [independent.id, detached.id, moved.id, other.id]);
        const rejected = yield* tasks.runNow({ id: bound.id }).pipe(Effect.flip);
        assert.equal(rejected.message, "Schedule task not found.");
        // Retried cleanup is harmless and cannot affect unrelated tasks.
        yield* tasks.deleteForThread(threadId);
        assert.sameMembers(
          (yield* tasks.list()).tasks.map((task) => task.id),
          remainingIds,
        );
      }),
  );

  it.effect.each(["archive", "thread delete", "project delete"] as const)(
    "%s releases the thread's devices and keeps them booted",
    (lifecycle) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const devices = yield* DeviceService.DeviceService;
        yield* devices.configure({ enabled: true, agentAccessEnabled: true });
        const projectId = ProjectId.make(`device-cleanup-project:${lifecycle}`);
        const threadId = ThreadId.make(`device-cleanup-thread:${lifecycle}`);
        const otherThreadId = ThreadId.make(`device-surviving-thread:${lifecycle}`);
        yield* projects.create({
          commandId: CommandId.make(`device-cleanup-create-project:${lifecycle}`),
          projectId,
          title: "Device cleanup",
          workspaceRoot: `/work/device-cleanup/${lifecycle}`,
        });
        for (const id of [threadId, otherThreadId]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`device-cleanup-create:${id}`),
            createdBy: "user",
            creationSource: "web",
            threadId: id,
            projectId: id === threadId ? projectId : ProjectId.make("device-cleanup-other-project"),
            title: "Device user",
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
          });
          yield* devices.open({ threadId: id, deviceId: "phone", platform: "ios" });
        }
        const otherSessions = yield* devices.sessionsForThread(otherThreadId);

        const commandId = CommandId.make(`device-cleanup:${lifecycle}`);
        if (lifecycle === "project delete") {
          yield* projects.delete({ commandId, projectId, force: true });
        } else {
          yield* orchestrator.dispatch({
            type: lifecycle === "archive" ? "thread.archive" : "thread.delete",
            commandId,
            threadId,
          });
        }
        yield* worker.drain();

        assert.deepEqual(yield* devices.sessionsForThread(threadId), []);
        assert.deepEqual(yield* devices.sessionsForThread(otherThreadId), otherSessions);
        assert.isTrue((yield* devices.state).devices[0]?.booted);
      }),
  );

  it.effect.each(["no fork", "a live fork"] as const)(
    "a queued edit's cleanup keeps a file earlier history still shows, with %s",
    (fork) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const key = `queued-edit-shared-file-${fork.replaceAll(" ", "-")}`;
        const threadId = ThreadId.make(key);
        const storedFile = (name: string) =>
          ({
            type: "image",
            id: createAttachmentId(threadId)!,
            name: `${name}.png`,
            mimeType: "image/png",
            sizeBytes: 5,
          }) as const;
        const shared = storedFile("shared");
        const dropped = storedFile("dropped");
        const filePath = (file: typeof shared) =>
          path.join(config.attachmentsDir, `${file.id}.png`);
        yield* fileSystem.writeFileString(filePath(shared), "bytes");
        yield* fileSystem.writeFileString(filePath(dropped), "bytes");
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${key}:create`),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId: ProjectId.make("queued-edit-shared-file-project"),
          title: "Shared file",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
        });
        const writeRun = Effect.fn("test.writeQueuedEditRun")(function* (input: {
          readonly name: string;
          readonly ordinal: number;
          readonly status: "completed" | "queued";
          readonly attachments: ReadonlyArray<typeof shared>;
        }) {
          const now = yield* DateTime.now;
          const runId = RunId.make(`${key}:${input.name}`);
          const messageId = MessageId.make(`${key}:${input.name}`);
          const completed = input.status === "completed";
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`${key}:${input.name}:run`),
                type: "run.created",
                threadId,
                runId,
                occurredAt: now,
                payload: {
                  id: runId,
                  threadId,
                  ordinal: input.ordinal,
                  providerInstanceId: modelSelection.instanceId,
                  modelSelection,
                  providerThreadId: null,
                  userMessageId: messageId,
                  rootNodeId: null,
                  activeAttemptId: null,
                  status: input.status,
                  requestedAt: now,
                  startedAt: completed ? now : null,
                  completedAt: completed ? now : null,
                  checkpointId: null,
                  contextHandoffId: null,
                },
              },
              {
                id: EventId.make(`${key}:${input.name}:message`),
                type: "message.updated",
                threadId,
                runId,
                occurredAt: now,
                payload: {
                  id: messageId,
                  threadId,
                  runId,
                  nodeId: null,
                  role: "user",
                  text: `Send ${input.name} work`,
                  attachments: input.attachments,
                  streaming: false,
                  createdBy: "user",
                  creationSource: "web",
                  createdAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          return runId;
        });

        const sourceRunId = yield* writeRun({
          name: "source",
          ordinal: 1,
          status: "completed",
          attachments: [shared],
        });
        if (fork !== "no fork") {
          const forkThreadId = ThreadId.make(`${key}:fork`);
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make(`${key}:fork`),
            sourceThreadId: threadId,
            targetThreadId: forkThreadId,
            sourcePoint: { type: "run", runId: sourceRunId },
            createdBy: "user",
            creationSource: "web",
          });
        }
        const queuedRunId = yield* writeRun({
          name: "queued",
          ordinal: 2,
          status: "queued",
          attachments: [shared, dropped],
        });
        yield* orchestrator.dispatch({
          type: "queued-run.edit",
          commandId: CommandId.make(`${key}:edit`),
          threadId,
          runId: queuedRunId,
          text: "Send queued work without files",
          attachments: [],
        });
        yield* worker.drain();

        assert.isFalse(yield* fileSystem.exists(filePath(dropped)));
        assert.equal(yield* fileSystem.readFileString(filePath(shared)), "bytes");

        if (fork !== "no fork") {
          const laterRunId = yield* writeRun({
            name: "later",
            ordinal: 3,
            status: "completed",
            attachments: [shared],
          });
          const laterForkId = ThreadId.make(`${key}:later-fork`);
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make(`${key}:later-fork`),
            sourceThreadId: threadId,
            targetThreadId: laterForkId,
            sourcePoint: { type: "run", runId: laterRunId },
            createdBy: "user",
            creationSource: "web",
          });
          for (const id of [threadId, laterForkId]) {
            yield* orchestrator.dispatch({
              type: "thread.delete",
              commandId: CommandId.make(`${key}:delete:${id}`),
              threadId: id,
            });
            yield* worker.drain();
            assert.equal(yield* fileSystem.readFileString(filePath(shared)), "bytes");
          }
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make(`${key}:delete-first-fork`),
            threadId: ThreadId.make(`${key}:fork`),
          });
          yield* worker.drain();
          assert.isFalse(yield* fileSystem.exists(filePath(shared)));
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("waits for an in-flight thread update before planning deletion", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const projectId = ProjectId.make("runtime-project-delete-concurrent");
      const threadId = ThreadId.make("runtime-thread-delete-concurrent");
      const updateCommandId = CommandId.make("runtime-thread-delete-concurrent-update");
      yield* projects.create({
        commandId: CommandId.make("runtime-project-delete-concurrent-create"),
        projectId,
        title: "Concurrent deletion",
        workspaceRoot: "/work/concurrent-deletion",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-thread-delete-concurrent-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId,
        title: "Original title",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });

      const updateReady = yield* Deferred.make<void>();
      const releaseUpdate = yield* Deferred.make<void>();
      const deletionQueued = yield* Deferred.make<void>();
      const commitCommand = eventSink.commitCommand;
      const withLock = executor.withLock;
      let threadLockRequests = 0;
      const commitSpy = vi
        .spyOn(eventSink, "commitCommand")
        .mockImplementation((input) =>
          input.commandId === updateCommandId
            ? Deferred.succeed(updateReady, undefined).pipe(
                Effect.andThen(Deferred.await(releaseUpdate)),
                Effect.andThen(commitCommand(input)),
              )
            : commitCommand(input),
        );
      const observeLock: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withLock"] = (
        key,
        effect,
      ) => {
        if (key !== threadId || ++threadLockRequests !== 2) return withLock(key, effect);
        return Deferred.succeed(deletionQueued, undefined).pipe(
          Effect.andThen(withLock(key, effect)),
        );
      };
      const lockSpy = vi.spyOn(executor, "withLock").mockImplementation(observeLock);
      yield* Effect.gen(function* () {
        const updateFiber = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: updateCommandId,
            threadId,
            title: "Updated before deletion",
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(
          Deferred.await(updateReady),
          Fiber.join(updateFiber).pipe(
            Effect.andThen(Effect.die("The update completed before reaching its commit barrier.")),
          ),
        );
        const deleteFiber = yield* projects
          .delete({
            commandId: CommandId.make("runtime-project-delete-concurrent-delete"),
            projectId,
            force: true,
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(
          Deferred.await(deletionQueued),
          Fiber.join(deleteFiber).pipe(
            Effect.andThen(Effect.die("Project deletion bypassed the in-flight thread command.")),
          ),
        );
        yield* Deferred.succeed(releaseUpdate, undefined);
        yield* Fiber.join(updateFiber);
        const deletedProject = yield* Fiber.join(deleteFiber);
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.isNotNull(deletedProject.deletedAt);
        assert.isNotNull(projection.thread.deletedAt);
        assert.equal(projection.thread.title, "Updated before deletion");
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            commitSpy.mockRestore();
            lockSpy.mockRestore();
          }),
        ),
      );
    }),
  );

  it.effect("a task in another project starts clean there and goes with its parent's project", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const [home, away, third, closing] = ["home", "away", "third", "closing"].map((name) =>
        ProjectId.make(`cross-${name}`),
      ) as [ProjectId, ProjectId, ProjectId, ProjectId];
      for (const projectId of [home, away, third, closing])
        yield* projects.create({
          commandId: CommandId.make(projectId),
          projectId,
          title: projectId,
          workspaceRoot: `/work/${projectId}`,
        });
      const parentId = ThreadId.make("cross-parent");
      const bystanderId = ThreadId.make("cross-bystander");
      for (const [threadId, projectId] of [
        [parentId, home],
        [bystanderId, away],
      ] as const)
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(threadId),
          threadId,
          projectId,
          title: threadId,
          modelSelection,
          runtimeMode: "full-access",
          branch: "feature/parent",
          worktreePath: "/work/parent-worktree",
          createdBy: "user",
          creationSource: "web",
        });
      const parent = (yield* orchestrator.getThreadProjection(parentId)).thread;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("cross-parent-pr"),
            type: "thread.metadata-updated",
            threadId: parentId,
            occurredAt: yield* DateTime.now,
            payload: {
              ...parent,
              branchPullRequest: {
                projectId: home,
                repository: "acme/app",
                number: 1,
                url: "https://github.com/acme/app/pull/1",
              },
            },
          },
        ],
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("cross-start"),
        threadId: parentId,
        messageId: MessageId.make("cross-start"),
        text: "Delegate.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const delegate = Effect.fnUntraced(function* (
        parentThreadId: ThreadId,
        projectId: ProjectId,
        key: string,
      ) {
        const run = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        const { storedEvents } = yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make(key),
          parentThreadId,
          projectId,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task: "Work there.",
          modelSelection,
          runtimeMode: "full-access",
          createdBy: "agent",
          creationSource: "mcp",
        });
        const created = storedEvents.find(({ event }) => event.type === "thread.created")!.event;
        return (yield* orchestrator.getThreadProjection(created.threadId)).thread;
      });

      yield* Effect.flip(delegate(parentId, ProjectId.make("cross-missing"), "cross-missing"));
      const child = yield* delegate(parentId, away, "cross-child");
      assert.deepInclude(child, {
        projectId: away,
        branch: null,
        worktreePath: null,
        branchPullRequest: null,
      });
      assert.equal(child.lineage.parentThreadId, parentId);
      assert.isTrue(child.lineage.ownProject);
      const grandchild = yield* delegate(child.id, third, "cross-grandchild");
      const deletedAt = (threadId: ThreadId) =>
        Effect.map(orchestrator.getThreadProjection(threadId), ({ thread }) => thread.deletedAt);

      // Removing the destination waits for a child that was admitted but not yet committed.
      const admitted = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const removalQueued = yield* Deferred.make<void>();
      const { commitCommand } = eventSink;
      const { withProjectLock } = executor;
      const commitSpy = vi
        .spyOn(eventSink, "commitCommand")
        .mockImplementation((input) =>
          input.commandId === "cross-late"
            ? Deferred.succeed(admitted, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(commitCommand(input)),
              )
            : commitCommand(input),
        );
      const late = yield* Effect.gen(function* () {
        const delegating = yield* delegate(parentId, closing, "cross-late").pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.await(admitted);
        const observe: typeof withProjectLock = (key, effect) =>
          Effect.andThen(Deferred.succeed(removalQueued, undefined), withProjectLock(key, effect));
        yield* Effect.acquireRelease(
          Effect.sync(() => vi.spyOn(executor, "withProjectLock").mockImplementation(observe)),
          (spy) => Effect.sync(() => spy.mockRestore()),
        );
        const removing = yield* projects
          .delete({ commandId: CommandId.make("cross-close"), projectId: closing, force: true })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(Deferred.await(removalQueued), Fiber.await(removing));
        yield* Deferred.succeed(release, undefined);
        const late = yield* Fiber.join(delegating);
        yield* Fiber.join(removing);
        return late;
      }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => commitSpy.mockRestore())));
      assert.isNotNull(yield* deletedAt(late.id));

      yield* projects.delete({
        commandId: CommandId.make("cross-remove"),
        projectId: home,
        force: true,
      });
      assert.isNotNull(yield* deletedAt(child.id));
      assert.isNotNull(yield* deletedAt(grandchild.id));
      assert.isNull(yield* deletedAt(bystanderId));
    }),
  );

  it.effect("deleted sources keep the html_render pages any live fork shows", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const projectId = ProjectId.make("html-fork-project");
      const sourceThreadId = ThreadId.make("html-fork-source");
      const forkThreadId = ThreadId.make("html-fork-target");
      yield* projects.create({
        commandId: CommandId.make("html-fork-project"),
        projectId,
        title: "Page family",
        workspaceRoot: "/work/html-fork",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("html-fork-create"),
        threadId: sourceThreadId,
        projectId,
        title: "Page source",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const inherited = yield* writeHtmlRenderRun({
        threadId: sourceThreadId,
        key: "inherited",
        ordinal: 1,
      });
      const fork = (sourceThreadId: ThreadId, runId: RunId, targetThreadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.fork",
          commandId: CommandId.make(`html-fork:${targetThreadId}`),
          sourceThreadId,
          targetThreadId,
          sourcePoint: { type: "run", runId },
          createdBy: "user",
          creationSource: "web",
        });
      yield* fork(sourceThreadId, inherited.runId, forkThreadId);
      const forkPage = yield* writeHtmlRenderRun({
        threadId: forkThreadId,
        key: "fork",
        ordinal: 1,
      });
      const [first, second] = [ThreadId.make("html-fork-first"), ThreadId.make("html-fork-second")];
      yield* fork(forkThreadId, forkPage.runId, first);
      // Project deletion goes newest first, so it reaches `second` before `first`.
      yield* TestClock.adjust("1 second");
      yield* fork(forkThreadId, forkPage.runId, second);
      const firstRun = yield* writeHtmlRenderRun({ threadId: first, key: "first", ordinal: 1 });
      const later = yield* writeHtmlRenderRun({
        threadId: sourceThreadId,
        key: "later",
        ordinal: 2,
      });
      const deleteThread = (threadId: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.delete",
          commandId: CommandId.make(`html-fork-delete:${threadId}`),
          threadId,
        });
      const pagesOnDisk = Effect.gen(function* () {
        yield* worker.drain();
        return yield* Effect.forEach([inherited, forkPage, later], (page) =>
          fileSystem.exists(page.pagePath),
        );
      });
      yield* deleteThread(forkThreadId);
      yield* deleteThread(sourceThreadId);
      assert.deepEqual(yield* pagesOnDisk, [true, true, false]);

      // `first` still shows the deleted source's inherited response, but nothing shows its later one.
      yield* fork(sourceThreadId, inherited.runId, ThreadId.make("html-fork-of-inherited"));
      const forkOfUnshown = yield* fork(
        sourceThreadId,
        later.runId,
        ThreadId.make("html-fork-of-unshown"),
      ).pipe(Effect.flip);
      assert.include(String("cause" in forkOfUnshown && forkOfUnshown.cause), "was deleted");

      // `first`'s delete pauses after reading what to free. A fork of it and the project delete,
      // which reaches `second`, must each wait on a lock it holds rather than decide on the same
      // state; `blocked` hears each request for one.
      const firstPlanned = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      const blocked = yield* Queue.unbounded<void>();
      const readAttachmentIds = projections.getThreadAttachmentIds;
      const attachmentSpy = vi
        .spyOn(projections, "getThreadAttachmentIds")
        .mockImplementation((threadId) =>
          threadId === first
            ? readAttachmentIds(threadId).pipe(
                Effect.tap(() => Deferred.succeed(firstPlanned, undefined)),
                Effect.tap(() => Deferred.await(releaseFirst)),
              )
            : readAttachmentIds(threadId),
        );
      const deletionHeld = yield* Ref.make(false);
      const requestsHeld = (held: Effect.Effect<boolean>) =>
        Effect.all([Deferred.isDone(firstPlanned), held]).pipe(
          Effect.flatMap(([planned, isHeld]) =>
            planned && isHeld ? Queue.offer(blocked, undefined) : Effect.void,
          ),
        );
      const { withLock, withDeletionLock } = executor;
      const observeLock: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withLock"] = (
        key,
        effect,
      ) => requestsHeld(Effect.succeed(key === first)).pipe(Effect.andThen(withLock(key, effect)));
      const observeDeletion: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withDeletionLock"] =
        (effect) =>
          requestsHeld(Ref.get(deletionHeld)).pipe(
            Effect.andThen(
              withDeletionLock(
                Ref.set(deletionHeld, true).pipe(
                  Effect.andThen(effect),
                  Effect.ensuring(Ref.set(deletionHeld, false)),
                ),
              ),
            ),
          );
      const lockSpy = vi.spyOn(executor, "withLock").mockImplementation(observeLock);
      const deletionSpy = vi
        .spyOn(executor, "withDeletionLock")
        .mockImplementation(observeDeletion);
      const forkOfDeleted = yield* Effect.gen(function* () {
        const firstFiber = yield* deleteThread(first).pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.await(firstPlanned);
        const forkFiber = yield* fork(first, firstRun.runId, ThreadId.make("html-fork-late")).pipe(
          Effect.match({
            onSuccess: () => "created",
            onFailure: (error) => ("cause" in error ? String(error.cause) : error._tag),
          }),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Effect.raceFirst(Queue.take(blocked), Fiber.await(forkFiber));
        const projectFiber = yield* projects
          .delete({ commandId: CommandId.make("html-fork-project-delete"), projectId, force: true })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.raceFirst(Queue.take(blocked), Fiber.await(projectFiber));
        yield* Deferred.succeed(releaseFirst, undefined);
        yield* Fiber.join(firstFiber);
        yield* Fiber.join(projectFiber);
        return yield* Fiber.join(forkFiber);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            lockSpy.mockRestore();
            deletionSpy.mockRestore();
            attachmentSpy.mockRestore();
          }),
        ),
      );
      assert.deepEqual(
        { afterLastForks: yield* pagesOnDisk, forkOfDeleted },
        { afterLastForks: [false, false, false], forkOfDeleted: `Thread ${first} was deleted.` },
      );
    }),
  );
});

const layerSharedApplicationDataPlaneTest = Layer.mergeAll(
  layerProjectionReplayTest,
  layerBaseRuntime,
).pipe(
  Layer.provideMerge(layerProjectServiceTest),
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

it.layer(layerTest)("OrchestrationV2LayerLive", (it) => {
  const seedFailingRollbackThread = (name: string) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make(name);
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${name}-create`),
        threadId,
        projectId: ProjectId.make(`${name}-project`),
        title: "Rollback failure",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: `/tmp/supaterm-${name}`,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${name}-message`),
        threadId,
        messageId: MessageId.make(`${name}-message`),
        text: "Create the provider thread and checkpoint scope.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const scope = (yield* orchestrator.getThreadProjection(threadId)).checkpointScopes[0]!;
      const now = yield* DateTime.now;
      const checkpointId = CheckpointId.make(`${name}-checkpoint`);
      yield* eventSink.write({
        commandId: CommandId.make(`${name}-seed`),
        events: [
          {
            id: EventId.make(`${name}-checkpoint-event`),
            type: "checkpoint.captured",
            threadId,
            occurredAt: now,
            payload: {
              id: checkpointId,
              threadId,
              scopeId: scope.id,
              runId: null,
              nodeId: scope.nodeId,
              parentCheckpointId: null,
              ordinalWithinScope: 0,
              appRunOrdinal: null,
              ref: CheckpointRef.make(`refs/supaterm/${name}`),
              status: "ready",
              files: [],
              capturedAt: now,
            },
          },
        ],
      });
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "not under test",
      });
      return {
        threadId,
        rollback: (commandId: CommandId) =>
          orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId,
            threadId,
            checkpointId,
            scopeId: scope.id,
            restoreFiles: false,
          }),
      };
    });

  it.effect("projects a rollback that fails every attempt and clears it on the next one", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const { threadId, rollback } = yield* seedFailingRollbackThread("runtime-rollback-failure");

      const rollbackCommandId = CommandId.make("runtime-rollback-failure-rollback");
      yield* rollback(rollbackCommandId);
      for (let attempt = 0; attempt < 5; attempt++) {
        yield* worker.drain();
        yield* TestClock.adjust("30 seconds");
      }

      const [rollbackEffect] = yield* outbox.listByCommandId(rollbackCommandId);
      assert.equal(rollbackEffect?.status, "failed");
      const failed = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(failed.thread.rollbackFailure, {
        requestId: rollbackCommandId,
        message: ROLLBACK_FAILED_MESSAGE,
      });

      yield* rollback(CommandId.make("runtime-rollback-failure-retry"));
      const retried = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(retried.thread.rollbackFailure);
    }),
  );

  it.effect("captures and repeatedly rewinds non-Git conversations without losing run links", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "supaterm-non-git-rewind-" });
      const threadId = ThreadId.make("runtime-non-git-rewind");
      const rollbackThread = vi.fn(
        ({ providerThread }: ProviderAdapter.ProviderAdapterRollbackThreadInput) =>
          Effect.succeed({
            providerThread: {
              ...providerThread,
              nativeThreadRef: {
                driver,
                nativeId: "rewound-native-thread",
                strength: "strong" as const,
              },
            },
          }),
      );
      const sessionSpy = vi.spyOn(sessions, "open").mockReturnValue(
        Effect.succeed({
          rollbackThread,
        } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => sessionSpy.mockRestore()));
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("non-git-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("non-git-project"),
        title: "Non-Git rewind",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: cwd,
      });

      const completeMessage = (name: string) =>
        Effect.gen(function* () {
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(name),
            createdBy: "user",
            creationSource: "web",
            threadId,
            messageId: MessageId.make(name),
            text: name,
            attachments: [],
            dispatchMode: { type: "start_immediately" },
          });
          const projection = yield* orchestrator.getThreadProjection(threadId);
          const run = projection.runs.find((candidate) => candidate.userMessageId === name)!;
          const node = projection.nodes.find((candidate) => candidate.id === run.rootNodeId)!;
          const providerThread = projection.providerThreads.find(
            (candidate) => candidate.id === run.providerThreadId,
          )!;
          const now = yield* DateTime.now;
          const commandId = CommandId.make(`${name}-complete`);
          // The provider completion is the fixture boundary; capture and rollback use real effects.
          yield* outbox.cancelUnsettled({
            threadId,
            effectTypes: ["provider-turn.start"],
            reason: "provider completion supplied by fixture",
          });
          yield* eventSink.writeWithEffects({
            commandId,
            events: [
              {
                id: EventId.make(`${name}-run`),
                type: "run.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: { ...run, status: "waiting", startedAt: now },
              },
              {
                id: EventId.make(`${name}-node`),
                type: "node.updated",
                threadId,
                runId: run.id,
                nodeId: node.id,
                occurredAt: now,
                payload: { ...node, status: "completed", completedAt: now },
              },
              {
                id: EventId.make(`${name}-turn`),
                type: "provider-turn.updated",
                threadId,
                runId: run.id,
                occurredAt: now,
                payload: {
                  id: ProviderTurnId.make(`${name}-turn`),
                  providerThreadId: providerThread.id,
                  nodeId: node.id,
                  runAttemptId: run.activeAttemptId,
                  nativeTurnRef: null,
                  ordinal: run.ordinal,
                  status: "completed",
                  startedAt: now,
                  completedAt: now,
                },
              },
            ],
            effects: [
              {
                id: `${name}-capture`,
                commandId,
                threadId,
                request: {
                  type: "checkpoint.capture",
                  runId: run.id,
                  scopeId: node.checkpointScopeId!,
                },
              },
            ],
          });
          yield* worker.drain();
          const captured = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(
            captured.runs.find((candidate) => candidate.id === run.id)?.status,
            "completed",
          );
          const checkpoint = captured.checkpoints.find((candidate) => candidate.runId === run.id)!;
          assert.equal(checkpoint.status, "missing");
          return { run, checkpoint };
        });

      const first = yield* completeMessage("non-git-first");
      const second = yield* completeMessage("non-git-second");
      const before = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(
        before.checkpoints.find((checkpoint) => checkpoint.id === first.checkpoint.id)?.runId,
        first.run.id,
        "capturing a later run must preserve the earlier checkpoint's run link",
      );
      const baseline = before.checkpoints.find(
        (checkpoint) => checkpoint.ordinalWithinScope === 0,
      )!;
      assert.equal(baseline.status, "missing");
      for (const checkpoint of [baseline, first.checkpoint]) {
        for (const restoreFiles of [undefined, true]) {
          const commandId = CommandId.make(`non-git-files-${checkpoint.id}-${restoreFiles}`);
          yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId,
              threadId,
              checkpointId: checkpoint.id,
              scopeId: checkpoint.scopeId,
              ...(restoreFiles === undefined ? {} : { restoreFiles }),
            })
            .pipe(Effect.flip);
          assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
        }
      }
      assert.equal(rollbackThread.mock.calls.length, 0);

      const rewind = (name: string) =>
        Effect.gen(function* () {
          const commandId = CommandId.make(name);
          yield* orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId,
            threadId,
            checkpointId: baseline.id,
            scopeId: baseline.scopeId,
            restoreFiles: false,
          });
          yield* worker.drain();
          assert.deepEqual(
            (yield* outbox.listByCommandId(commandId)).map((effect) => effect.status),
            ["succeeded"],
          );
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.ok(projection.runs.every((run) => run.status === "rolled_back"));
          assert.isNull(projection.providerThreads[0]!.lastRunOrdinal);
          assert.equal(
            projection.providerThreads[0]!.nativeThreadRef?.nativeId,
            "rewound-native-thread",
          );
          assert.isNull(projection.thread.rollbackFailure);
        });

      yield* rewind("non-git-rewind-first");
      assert.equal(rollbackThread.mock.calls[0]![0].target.type, "thread_start");
      assert.isFalse(rollbackThread.mock.calls[0]![0].restoreFiles);
      assert.deepEqual(
        rollbackThread.mock.calls[0]![0].providerThreadTurns.map((turn) => turn.id),
        [ProviderTurnId.make("non-git-first-turn"), ProviderTurnId.make("non-git-second-turn")],
      );
      const discardedCommandId = CommandId.make("non-git-discarded-target");
      yield* orchestrator
        .dispatch({
          type: "checkpoint.rollback",
          commandId: discardedCommandId,
          threadId,
          checkpointId: second.checkpoint.id,
          scopeId: second.checkpoint.scopeId,
          restoreFiles: false,
        })
        .pipe(Effect.flip);
      assert.deepEqual(yield* outbox.listByCommandId(discardedCommandId), []);
      assert.equal(rollbackThread.mock.calls.length, 1);

      const resent = yield* completeMessage("non-git-resent");
      assert.isAbove(resent.run.ordinal, second.run.ordinal);
      yield* rewind("non-git-rewind-again");
      assert.equal(rollbackThread.mock.calls.length, 2);
      assert.equal(rollbackThread.mock.calls[1]![0].target.type, "thread_start");
      assert.deepEqual(
        rollbackThread.mock.calls[1]![0].providerThreadTurns.map((turn) => turn.id),
        [ProviderTurnId.make("non-git-resent-turn")],
      );
    }).pipe(Effect.provide(Layer.merge(Layer.fresh(layerTest), NodeServices.layer))),
  );

  it.effect("rejects non-ready rollback targets before persisting events or effects", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-rollback-readiness");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-rollback-readiness-create"),
        threadId,
        projectId: ProjectId.make("runtime-rollback-readiness-project"),
        title: "Rollback readiness",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-rollback-readiness-message"),
        threadId,
        messageId: MessageId.make("runtime-rollback-readiness-message"),
        text: "Create the provider thread and checkpoint scope.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const scope = projection.checkpointScopes[0]!;
      const now = yield* DateTime.now;

      for (const status of ["missing", "error", "stale", "ready"] as const) {
        const checkpointId = CheckpointId.make("runtime-rollback-checkpoint");
        const commandId = CommandId.make(`runtime-rollback-${status}`);
        yield* eventSink.write({
          commandId: CommandId.make(`runtime-rollback-${status}-seed`),
          events: [
            {
              id: EventId.make(`runtime-rollback-${status}-event`),
              type: "checkpoint.captured",
              threadId,
              occurredAt: now,
              payload: {
                id: checkpointId,
                threadId,
                scopeId: scope.id,
                runId: null,
                nodeId: scope.nodeId,
                parentCheckpointId: null,
                ordinalWithinScope: 0,
                appRunOrdinal: null,
                ref: CheckpointRef.make(`refs/supaterm/runtime-rollback-${status}`),
                status,
                files: [],
                capturedAt: now,
              },
            },
          ],
        });
        const previousSequence = yield* orchestrator.getThreadEventSequence(threadId);
        const rollback = orchestrator.dispatch({
          type: "checkpoint.rollback",
          commandId,
          threadId,
          checkpointId,
          scopeId: scope.id,
        });

        if (status === "ready") {
          const accepted = yield* rollback;
          assert.deepEqual(
            accepted.storedEvents.map((stored) => stored.event.type),
            ["thread.metadata-updated", "checkpoint.rollback-requested"],
          );
          assert.deepEqual(
            (yield* outbox.listByCommandId(commandId)).map((effect) => effect.request.type),
            ["provider-thread.rollback"],
          );
          const path = yield* Path.Path.pipe(
            Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          );
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("runtime-rollback-ancestor-create"),
            threadId: ThreadId.make("runtime-rollback-ancestor"),
            projectId: ProjectId.make("runtime-rollback-readiness-project"),
            title: "Ancestor workspace owner",
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: path.dirname(process.cwd()),
          });
          const overlapCommandId = CommandId.make("runtime-rollback-overlap");
          const overlapSequence = yield* orchestrator.getThreadEventSequence(threadId);
          const overlap = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: overlapCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
            })
            .pipe(Effect.flip);
          assert.match(String(overlap.cause), /isolated worktree/);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), overlapSequence);
          assert.deepEqual(yield* outbox.listByCommandId(overlapCommandId), []);
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("runtime-rollback-share"),
            threadId,
            worktreePath: null,
          });
          const sharedCommandId = CommandId.make("runtime-rollback-shared");
          const sequence = yield* orchestrator.getThreadEventSequence(threadId);
          const shared = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: sharedCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
            })
            .pipe(Effect.flip);
          assert.match(String(shared.cause), /isolated worktree/);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), sequence);
          assert.deepEqual(yield* outbox.listByCommandId(sharedCommandId), []);
          const conversationOnly = yield* orchestrator.dispatch({
            type: "checkpoint.rollback",
            commandId: CommandId.make("runtime-rollback-conversation"),
            threadId,
            checkpointId,
            scopeId: scope.id,
            restoreFiles: false,
          });
          assert.deepEqual(
            conversationOnly.storedEvents.map((stored) => stored.event.type),
            ["thread.metadata-updated", "checkpoint.rollback-requested"],
          );
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make("runtime-rollback-delete"),
            threadId,
          });
          const deletedCommandId = CommandId.make("runtime-rollback-deleted");
          const deletedSequence = yield* orchestrator.getThreadEventSequence(threadId);
          const deleted = yield* orchestrator
            .dispatch({
              type: "checkpoint.rollback",
              commandId: deletedCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
              restoreFiles: false,
            })
            .pipe(Effect.flip);
          assert.instanceOf(deleted, Orchestrator.OrchestratorDispatchError);
          assert.equal(deleted.cause, `Thread ${threadId} is deleted.`);
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), deletedSequence);
          assert.deepEqual(yield* outbox.listByCommandId(deletedCommandId), []);
        } else {
          const error = yield* rollback.pipe(Effect.flip);
          assert.instanceOf(error, Orchestrator.OrchestratorDispatchError);
          assert.equal(
            error.cause,
            `Checkpoint ${checkpointId} is ${status} and cannot be restored.`,
          );
          assert.equal(yield* orchestrator.getThreadEventSequence(threadId), previousSequence);
          assert.deepEqual(
            yield* eventSink.readByCommandId({ commandId }).pipe(Stream.runCollect),
            [],
          );
          assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
          if (status === "error") {
            // A failed capture still pins the conversation.
            const conversationCommandId = CommandId.make("runtime-rollback-error-conversation");
            const conversationOnly = yield* orchestrator.dispatch({
              type: "checkpoint.rollback",
              commandId: conversationCommandId,
              threadId,
              checkpointId,
              scopeId: scope.id,
              restoreFiles: false,
            });
            assert.deepEqual(
              conversationOnly.storedEvents.map((stored) => stored.event.type),
              ["thread.metadata-updated", "checkpoint.rollback-requested"],
            );
            assert.deepEqual(
              (yield* outbox.listByCommandId(conversationCommandId)).map(
                (effect) => effect.request.type,
              ),
              ["provider-thread.rollback"],
            );
          }
        }
      }
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("starts an idle thread's queued run while another thread's lock is busy", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const now = yield* DateTime.now;
      const startRun = Effect.fnUntraced(function* (threadId: ThreadId) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make("runtime-run-end-isolation-project"),
          title: threadId,
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:first`),
          threadId,
          messageId: MessageId.make(`${threadId}:first`),
          text: "Start work.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        yield* eventSink.write({
          commandId: CommandId.make(`${threadId}:running`),
          events: [
            {
              id: EventId.make(`${threadId}:running-event`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "running", startedAt: now },
            },
          ],
        });
        return run;
      });
      const endRun = (run: OrchestrationV2Run) =>
        eventSink.write({
          commandId: CommandId.make(`${run.threadId}:completed`),
          events: [
            {
              id: EventId.make(`${run.threadId}:completed-event`),
              type: "run.updated",
              threadId: run.threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
      const busyThreadId = ThreadId.make("runtime-run-end-isolation-busy");
      const idleThreadId = ThreadId.make("runtime-run-end-isolation-idle");
      const busyRun = yield* startRun(busyThreadId);
      const idleRun = yield* startRun(idleThreadId);
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${idleThreadId}:queue`),
        threadId: idleThreadId,
        messageId: MessageId.make(`${idleThreadId}:queued`),
        text: "Run this after the current turn.",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      });
      const queuedRun = (yield* orchestrator.getThreadProjection(idleThreadId)).runs.find(
        (run) => run.status === "queued",
      );
      assert.isDefined(queuedRun);

      const order: string[] = [];
      const queuedRunStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === queuedRun.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.andThen(Effect.sync(() => order.push("idle thread's queued run started"))),
        Effect.forkScoped,
      );
      // Stands in for a long send or delegated bookkeeping holding the busy thread's lock.
      const lockHeld = yield* Deferred.make<void>();
      const busyLock = yield* executor
        .withLock(
          busyThreadId,
          Deferred.succeed(lockHeld, undefined).pipe(
            Effect.andThen(Effect.sleep("1 minute")),
            Effect.andThen(Effect.sync(() => order.push("busy thread's lock released"))),
          ),
        )
        .pipe(Effect.forkScoped);
      yield* Deferred.await(lockHeld);

      yield* endRun(busyRun);
      yield* endRun(idleRun);
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(busyLock);
      yield* Fiber.join(queuedRunStarted);

      assert.deepEqual(order, ["idle thread's queued run started", "busy thread's lock released"]);
    }),
  );

  it.effect("starts a queued run once its predecessor's checkpoint capture gives up", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-capture-failure-queue");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make("runtime-capture-failure-queue-project"),
        title: "Capture failure",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:first`),
        threadId,
        messageId: MessageId.make(`${threadId}:first`),
        text: "Start work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:queue`),
        threadId,
        messageId: MessageId.make(`${threadId}:queued`),
        text: "Run this after the current turn.",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      });
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(threadId);
      const run = runs.find((candidate) => candidate.status !== "queued")!;
      const queuedRun = runs.find((candidate) => candidate.status === "queued")!;
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "provider start not under test",
      });
      const queuedRunStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === queuedRun.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      // The run-end reaction must see the capture in flight before it fails.
      const captureSeenInFlight = yield* Deferred.make<void>();
      const readEffect = outbox.get;
      const getSpy = vi
        .spyOn(outbox, "get")
        .mockImplementation((effectId) =>
          readEffect(effectId).pipe(
            Effect.tap((effect) =>
              effectId === captureEffectId &&
              Option.exists(effect, ({ status }) => status === "pending" || status === "running")
                ? Deferred.succeed(captureSeenInFlight, undefined)
                : Effect.void,
            ),
          ),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => getSpy.mockRestore()));
      const now = yield* DateTime.now;
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${threadId}:completed`),
        events: [
          {
            id: EventId.make(`${threadId}:completed-event`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "completed", startedAt: now, completedAt: now },
          },
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${threadId}:capture`),
            threadId,
            request: {
              type: "checkpoint.capture",
              runId: run.id,
              scopeId: checkpointScopes[0]!.id,
            },
            // Claimed ahead of effects other tests in this layer left pending.
            availableAt: DateTime.makeUnsafe(0),
          },
        ],
      });
      yield* Deferred.await(captureSeenInFlight);
      const workerId = "runtime-capture-failure-worker";
      const claimed = yield* outbox.claimNext({ workerId });
      assert.equal(Option.getOrThrow(claimed).id, captureEffectId);
      assert.equal(
        (yield* orchestrator.getThreadProjection(threadId)).runs.find(
          (candidate) => candidate.id === queuedRun.id,
        )?.status,
        "queued",
      );

      assert.isTrue(
        yield* outbox.fail({ effectId: captureEffectId, workerId, error: "checkpoint not saved" }),
      );
      yield* Fiber.join(queuedRunStarted);
    }),
  );

  it.effect("starts the Send now message once its predecessor's checkpoint capture settles", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("runtime-capture-send-now");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make("runtime-capture-send-now-project"),
        title: "Send now during capture",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:first`),
        threadId,
        messageId: MessageId.make(`${threadId}:first`),
        text: "Start work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      for (const name of ["older", "selected"]) {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:${name}`),
          threadId,
          messageId: MessageId.make(`${threadId}:${name}`),
          text: `Queued ${name}.`,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
      }
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(threadId);
      const run = runs.find((candidate) => candidate.status !== "queued")!;
      const selectedRun = runs.find(
        (candidate) => candidate.userMessageId === MessageId.make(`${threadId}:selected`),
      )!;
      yield* outbox.cancelUnsettled({
        threadId,
        effectTypes: ["provider-turn.start"],
        reason: "provider start not under test",
      });
      const firstStarted = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.threadId === threadId &&
            event.payload.id !== run.id &&
            event.payload.status !== "queued",
        ),
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped,
      );
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      const captureSeenInFlight = yield* Deferred.make<void>();
      const readEffect = outbox.get;
      const getSpy = vi
        .spyOn(outbox, "get")
        .mockImplementation((effectId) =>
          readEffect(effectId).pipe(
            Effect.tap((effect) =>
              effectId === captureEffectId &&
              Option.exists(effect, ({ status }) => status === "pending" || status === "running")
                ? Deferred.succeed(captureSeenInFlight, undefined)
                : Effect.void,
            ),
          ),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => getSpy.mockRestore()));
      const now = yield* DateTime.now;
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${threadId}:stopped`),
        events: [
          {
            id: EventId.make(`${threadId}:stopped-event`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "completed", startedAt: now, completedAt: now },
          },
          ...runs
            .filter((candidate) => candidate.status === "queued")
            .map((candidate) => ({
              id: EventId.make(`${threadId}:hold:${candidate.id}`),
              type: "run.updated" as const,
              threadId,
              runId: candidate.id,
              occurredAt: now,
              payload: { ...candidate, queueHeld: true },
            })),
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${threadId}:capture`),
            threadId,
            request: {
              type: "checkpoint.capture",
              runId: run.id,
              scopeId: checkpointScopes[0]!.id,
            },
            availableAt: DateTime.makeUnsafe(0),
          },
        ],
      });
      yield* Deferred.await(captureSeenInFlight);
      yield* orchestrator.dispatch({
        type: "queued-run.start",
        commandId: CommandId.make(`${threadId}:send-now`),
        threadId,
        runId: selectedRun.id,
      });
      const workerId = "runtime-capture-send-now-worker";
      const claimed = yield* outbox.claimNext({ workerId });
      assert.equal(Option.getOrThrow(claimed).id, captureEffectId);
      assert.isTrue(
        yield* outbox.fail({ effectId: captureEffectId, workerId, error: "checkpoint not saved" }),
      );

      const [started] = yield* Fiber.join(firstStarted);
      assert.equal(
        started?.type === "run.updated" ? started.payload.id : undefined,
        selectedRun.id,
      );
    }),
  );

  // regression: one coordinator's busy lock held up every other coordinator's question wake
  it.effect("wakes an idle coordinator for its task's question while another's lock is busy", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
      const now = yield* DateTime.now;
      const delegate = Effect.fnUntraced(function* (parentThreadId: ThreadId) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:create`),
          threadId: parentThreadId,
          projectId: ProjectId.make("runtime-question-wake-project"),
          title: parentThreadId,
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:first`),
          threadId: parentThreadId,
          messageId: MessageId.make(`${parentThreadId}:first`),
          text: "Delegate the research.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          createdBy: "agent",
          creationSource: "mcp",
          commandId: CommandId.make(`${parentThreadId}:delegate`),
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId!,
          task: "Research the sources.",
          modelSelection,
          runtimeMode: "full-access",
          completionWake: "settled_only",
        });
        const childThreadId = (yield* orchestrator.getThreadProjection(parentThreadId))
          .subagents[0]!.childThreadId!;
        const childRun = (yield* orchestrator.getThreadProjection(childThreadId)).runs[0]!;
        const requestId = RuntimeRequestId.make(`${childThreadId}:question`);
        return {
          wakeMessageId: MessageId.make(
            `message:delegated-task-question:${parentThreadId}:${requestId}`,
          ),
          ask: eventSink.write({
            events: [
              {
                id: EventId.make(`${childThreadId}:question-event`),
                type: "runtime-request.updated",
                threadId: childThreadId,
                runId: childRun.id,
                occurredAt: now,
                payload: {
                  id: requestId,
                  nodeId: childRun.rootNodeId!,
                  providerTurnId: null,
                  nativeRequestRef: null,
                  kind: "user_input",
                  status: "pending",
                  responseCapability: { type: "message" },
                  createdAt: now,
                  resolvedAt: null,
                },
              },
            ],
          }),
        };
      });
      // Started as server.ts starts it, so its wakes come from its own event stream.
      yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor.pipe(
        Effect.flatMap((reactor) => reactor.start()),
        Effect.provide(DelegatedTaskQuestionReactor.layer),
      );
      const busyThreadId = ThreadId.make("runtime-question-wake-busy");
      const busy = yield* delegate(busyThreadId);
      const idle = yield* delegate(ThreadId.make("runtime-question-wake-idle"));

      const order: string[] = [];
      const idleWoken = yield* orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "message.updated" && event.payload.id === idle.wakeMessageId,
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.andThen(Effect.sync(() => order.push("idle coordinator woken"))),
        Effect.forkScoped,
      );
      // Stands in for a long send or delegated bookkeeping holding the busy coordinator's lock.
      const lockHeld = yield* Deferred.make<void>();
      const busyLock = yield* executor
        .withLock(
          busyThreadId,
          Deferred.succeed(lockHeld, undefined).pipe(
            Effect.andThen(Effect.sleep("1 minute")),
            Effect.andThen(Effect.sync(() => order.push("busy coordinator's lock released"))),
          ),
        )
        .pipe(Effect.forkScoped);
      yield* Deferred.await(lockHeld);

      yield* busy.ask;
      yield* idle.ask;
      // The wake reads the workspace from disk; behind the busy lock it would never arrive here.
      yield* Fiber.join(idleWoken);
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(busyLock);

      assert.deepEqual(order, ["idle coordinator woken", "busy coordinator's lock released"]);
    }),
  );

  const seedPendingQuestion = Effect.fnUntraced(function* (
    threadId: ThreadId,
    runId: RunId | null,
    responseCapability: OrchestrationV2RuntimeRequest["responseCapability"],
    colorOptions: ReadonlyArray<{ label: string; description: string; value: string }> = [],
  ) {
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make(`${threadId}:request`);
    const nodeId = NodeId.make(`${threadId}:node`);
    const itemId = TurnItemId.make(`${threadId}:item`);
    yield* eventSink.write({
      commandId: CommandId.make(`${threadId}:seed`),
      events: [
        {
          id: EventId.make(`${threadId}:node-event`),
          type: "node.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: nodeId,
            threadId,
            runId,
            parentNodeId: null,
            rootNodeId: nodeId,
            kind: "user_input_request",
            status: "waiting",
            countsForRun: false,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            runtimeRequestId: requestId,
            checkpointScopeId: null,
            startedAt: now,
            completedAt: null,
          },
        },
        {
          id: EventId.make(`${threadId}:request-event`),
          type: "runtime-request.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: requestId,
            nodeId,
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input",
            status: "pending",
            responseCapability,
            createdAt: now,
            resolvedAt: null,
          },
        },
        {
          id: EventId.make(`${threadId}:item-event`),
          type: "turn-item.updated",
          threadId,
          nodeId,
          occurredAt: now,
          payload: {
            id: itemId,
            type: "user_input_request",
            threadId,
            runId,
            nodeId,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "waiting",
            title: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
            requestId,
            questions: [
              { id: "color", header: "Color", question: "Which color?", options: colorOptions },
              {
                id: "sizes",
                header: "Sizes",
                question: "Which sizes?",
                options: [],
                multiSelect: true,
              },
              {
                id: "note",
                header: "Note",
                question: "Anything else?",
                options: [],
                required: false,
              },
            ],
          },
        },
      ],
    });
    return { requestId, nodeId, itemId };
  });

  it.effect("answers an async question after its provider exits and commits the answer once", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("runtime-async-question");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-project"),
        title: "Async question",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId, nodeId, itemId } = yield* seedPendingQuestion(threadId, null, {
        type: "message",
      });
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const now = yield* DateTime.now;
      const beforeSnooze = yield* orchestrator.getThreadProjection(threadId);
      const snooze = {
        type: "thread.snooze" as const,
        commandId: CommandId.make("runtime-async-question-snooze"),
        threadId,
        snoozedUntil: "2099-07-25T09:00:00.000Z",
      };
      yield* orchestrator.dispatch(snooze);
      const snoozed = yield* orchestrator.getThreadProjection(threadId);
      assert.isNotNull(snoozed.thread.snoozedUntil);
      assert.deepEqual(snoozed.runtimeRequests, beforeSnooze.runtimeRequests);
      assert.deepEqual(snoozed.turnItems, beforeSnooze.turnItems);
      assert.deepEqual(snoozed.nodes, beforeSnooze.nodes);
      assert.deepEqual(snoozed.runs, beforeSnooze.runs);

      // A question arriving after an earlier snooze must be acknowledged even
      // when the user picks the same wake time again.
      const priorSnooze = DateTime.makeUnsafe(DateTime.toEpochMillis(now) - 1_000);
      yield* eventSink.write({
        commandId: CommandId.make("runtime-async-question-earlier-snooze"),
        events: [
          {
            id: EventId.make("runtime-async-question-earlier-snooze-event"),
            type: "thread.snoozed",
            threadId,
            occurredAt: priorSnooze,
            payload: { ...snoozed.thread, snoozedAt: priorSnooze },
          },
        ],
      });
      yield* orchestrator.dispatch({
        ...snooze,
        commandId: CommandId.make("runtime-async-question-resnooze"),
      });
      assert.deepEqual((yield* orchestrator.getThreadProjection(threadId)).thread.snoozedAt, now);
      yield* orchestrator.dispatch({
        type: "thread.unsnooze",
        commandId: CommandId.make("runtime-async-question-wake"),
        threadId,
        reason: "user",
      });
      const awake = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(awake.thread.snoozedUntil);
      assert.deepEqual(awake.runtimeRequests, beforeSnooze.runtimeRequests);

      const beforeInvalid = yield* orchestrator.getThreadProjection(threadId);
      const beforeSequence = yield* eventSink.latestSequence();
      for (const [index, answers] of [
        { color: " ", sizes: ["Small"] },
        { color: "Blue", sizes: ["Small", " "] },
        { color: "Blue", sizes: ["Small"], extra: " " },
      ].entries()) {
        const commandId = CommandId.make(`runtime-async-question-invalid:${index}`);
        const invalid = yield* orchestrator
          .dispatch({
            type: "runtime-request.respond",
            commandId,
            threadId,
            requestId,
            answers,
          })
          .pipe(Effect.result);
        assert.equal(invalid._tag, "Failure", JSON.stringify(answers));
        assert.deepEqual(yield* orchestrator.getThreadProjection(threadId), beforeInvalid);
        assert.equal(yield* eventSink.latestSequence(), beforeSequence);
        assert.deepEqual(yield* outbox.listByCommandId(commandId), []);
      }

      const command = {
        type: "runtime-request.respond" as const,
        commandId: CommandId.make("runtime-async-question-answer"),
        threadId,
        requestId,
        answers: { color: "  Blue  ", sizes: [], note: "" },
      };
      const accepted = yield* orchestrator.dispatch(command);
      const repeated = yield* orchestrator.dispatch(command);
      assert.equal(repeated.sequence, accepted.sequence);
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(answered.runtimeRequests[0]?.status, "resolved");
      assert.deepEqual(answered.runtimeRequests[0]?.answers, command.answers);
      assert.equal(answered.nodes.find((node) => node.id === nodeId)?.status, "completed");
      assert.equal(answered.turnItems.find((item) => item.id === itemId)?.status, "completed");
      const answeredItem = answered.turnItems.find((item) => item.id === itemId);
      assert.equal(answeredItem?.type, "user_input_request");
      if (answeredItem?.type === "user_input_request") {
        assert.deepEqual(answeredItem.questionAnswer, {
          requestId,
          answers: command.answers,
          attachmentsByQuestionId: {},
          questionTextById: {
            color: "Which color?",
            sizes: "Which sizes?",
            note: "Anything else?",
          },
        });
      }
      assert.equal(answered.messages.length, 1);
      assert.equal(answered.messages[0]?.text, "Which color?\nBlue\n\nWhich sizes?\nNone selected");
      assert.equal(answered.messages[0]?.role, "user");
      assert.equal(answered.runs.length, 1);
      assert.deepEqual(
        (yield* outbox.listByCommandId(command.commandId)).map((effect) => effect.request.type),
        ["provider-turn.start"],
      );

      const duplicate = yield* orchestrator
        .dispatch({
          ...command,
          commandId: CommandId.make("runtime-async-question-duplicate"),
        })
        .pipe(Effect.result);
      assert.equal(duplicate._tag, "Failure");
      assert.equal((yield* orchestrator.getThreadProjection(threadId)).messages.length, 1);
    }),
  );

  it.effect("answers a recovered question with an option whose value is empty", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-empty-value");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-empty-value-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-empty-value-project"),
        title: "Async question",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" }, [
        { label: "Default", description: "Default", value: "" },
      ]);
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-empty-value-answer"),
        threadId,
        requestId,
        answers: { color: "", sizes: [], note: "" },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(
        answered.messages[0]?.text,
        "Which color?\nDefault\n\nWhich sizes?\nNone selected",
      );
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each(["departing"] as const)(
    "does not start a turn on the source if a question is answered while %s",
    (state) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = ThreadId.make("runtime-async-question-moving");
        const projectId = ProjectId.make("runtime-async-question-moving-project");
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("async-question-moving-create"),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId,
          title: "Async question",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" });
        yield* orchestrator.dispatch({
          type: "thread.handoff.update",
          commandId: CommandId.make("async-question-moving-departing"),
          threadId,
          expected: null,
          handoff: {
            handoffId: "test-move",
            environmentId: EnvironmentId.make("box"),
            label: "Box",
            ...(state === "departing" ? { state, projectId } : { state, threadId }),
          },
        });

        const error = yield* orchestrator
          .dispatch({
            type: "runtime-request.respond",
            commandId: CommandId.make("async-question-moving-answer"),
            threadId,
            requestId,
            answers: { color: "Blue", sizes: [], note: "" },
          })
          .pipe(Effect.match({ onFailure: (error) => error, onSuccess: () => ({}) }));
        const { runs, runtimeRequests } = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(runs, 0);
        assert.include(error, { _tag: "OrchestratorThreadMovedError", state, label: "Box" });
        assert.strictEqual(
          runtimeRequests.find((request) => request.id === requestId)?.status,
          "pending",
        );
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("sends an idle thread's async answer and its files to the selected provider", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-files");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-files-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-files-project"),
        title: "Async question with files",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      const { requestId } = yield* seedPendingQuestion(threadId, null, { type: "message" });
      const screenshot = {
        type: "image" as const,
        id: createAttachmentId(threadId)!,
        name: "screen.png",
        mimeType: "image/png",
        sizeBytes: 3,
      };
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: alternateInstanceId,
        instance: { driver, enabled: true },
      });
      const selection = { instanceId: alternateInstanceId, model: "gpt-5.5" };
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-files-answer"),
        modelSelection: selection,
        threadId,
        requestId,
        answers: { color: "", sizes: ["Small"], note: "" },
        attachmentsByQuestionId: { color: [screenshot] },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(answered.runs[0]?.modelSelection, selection);
      assert.equal(answered.messages.length, 1);
      assert.equal(answered.messages[0]?.text, "Which color?\n\nWhich sizes?\nSmall");
      assert.deepEqual(answered.messages[0]?.attachments, [screenshot]);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("a question card answer from the web preserves suggestions and queue holds", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-async-question-suggestion");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-async-question-suggestion-create"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        projectId: ProjectId.make("runtime-async-question-suggestion-project"),
        title: "Async question answered from the web",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      for (const text of ["ask", "later"]) {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${threadId}:${text}`),
          messageId: MessageId.make(`${threadId}:${text}`),
          threadId,
          createdBy: "user",
          creationSource: "web",
          text,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
        });
      }
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const { requestId } = yield* seedPendingQuestion(threadId, runs[0]!.id, {
        type: "message",
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make(`${threadId}:stop`),
        threadId,
      });
      const stopped = yield* orchestrator.getThreadProjection(threadId);
      const held = stopped.runs.find((run) => run.status === "queued");
      assert.isTrue(held?.queueHeld);

      // An agent can start a turn without releasing the user's queue. The answer must wait its turn.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${threadId}:agent`),
        messageId: MessageId.make(`${threadId}:agent`),
        threadId,
        createdBy: "agent",
        creationSource: "server",
        text: "Agent follow-up",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("runtime-async-question-suggestion-answer"),
        createdBy: "user",
        creationSource: "web",
        threadId,
        requestId,
        answers: { color: "Blue", sizes: [], note: "" },
      });
      const answered = yield* orchestrator.getThreadProjection(threadId);
      const answer = answered.messages.find(
        (message) => message.id === `async-answer:${requestId}`,
      );
      assert.isDefined(answer);
      assert.isTrue(canSuggestPrompt({ appThread: answered.thread, message: answer }));
      const answerRun = answered.runs.find((run) => run.userMessageId === answer.id);
      assert.equal(answerRun?.status, "queued");
      assert.isNotTrue(answerRun?.queueHeld);
      assert.isTrue(answered.runs.find((run) => run.id === held?.id)?.queueHeld);
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("dismisses message-capable questions directly and when marking a thread done", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;

      const seedQuestion = Effect.fn("runtimeLayerTest.seedQuestion")(function* (name: string) {
        const threadId = ThreadId.make(`${name}-thread`);
        const requestId = RuntimeRequestId.make(`${name}-request`);
        const nodeId = NodeId.make(`${name}-node`);
        const itemId = TurnItemId.make(`${name}-item`);
        const now = yield* DateTime.now;
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${name}-create`),
          createdBy: "user",
          creationSource: "web",
          threadId,
          projectId: ProjectId.make(`${name}-project`),
          title: "Dismissible question",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* eventSink.write({
          commandId: CommandId.make(`${name}-seed`),
          events: [
            {
              id: EventId.make(`${name}-node-event`),
              type: "node.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: nodeId,
                threadId,
                runId: null,
                parentNodeId: null,
                rootNodeId: nodeId,
                kind: "user_input_request",
                status: "waiting",
                countsForRun: false,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                runtimeRequestId: requestId,
                checkpointScopeId: null,
                startedAt: now,
                completedAt: null,
              },
            },
            {
              id: EventId.make(`${name}-request-event`),
              type: "runtime-request.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: requestId,
                nodeId,
                providerTurnId: null,
                nativeRequestRef: null,
                kind: "user_input",
                status: "pending",
                responseCapability: { type: "message" },
                createdAt: now,
                resolvedAt: null,
              },
            },
            {
              id: EventId.make(`${name}-item-event`),
              type: "turn-item.updated",
              threadId,
              nodeId,
              occurredAt: now,
              payload: {
                id: itemId,
                type: "user_input_request",
                threadId,
                runId: null,
                nodeId,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 0,
                status: "waiting",
                title: null,
                startedAt: now,
                completedAt: null,
                updatedAt: now,
                requestId,
                responseMode: "message",
                questions: [{ id: "choice", header: "Choice", question: "Continue?", options: [] }],
              },
            },
          ],
        });
        return { threadId, requestId, nodeId, itemId };
      });

      const dismissed = yield* seedQuestion("runtime-dismiss-question");
      yield* orchestrator.dispatch({
        type: "thread.user-input.dismiss",
        commandId: CommandId.make("runtime-dismiss-question-command"),
        threadId: dismissed.threadId,
        requestId: dismissed.requestId,
      });
      const dismissedProjection = yield* orchestrator.getThreadProjection(dismissed.threadId);
      assert.equal(dismissedProjection.runtimeRequests[0]?.status, "resolved");
      assert.equal(dismissedProjection.runtimeRequests[0]?.decision, "cancel");
      assert.equal(
        dismissedProjection.nodes.find((node) => node.id === dismissed.nodeId)?.status,
        "cancelled",
      );
      assert.equal(
        dismissedProjection.turnItems.find((item) => item.id === dismissed.itemId)?.status,
        "cancelled",
      );
      assert.lengthOf(dismissedProjection.messages, 0);

      const done = yield* seedQuestion("runtime-mark-done-question");
      yield* orchestrator.dispatch({
        type: "thread.mark-done",
        commandId: CommandId.make("runtime-mark-done-question-command"),
        threadId: done.threadId,
      });
      const doneProjection = yield* orchestrator.getThreadProjection(done.threadId);
      assert.equal(doneProjection.thread.doneOverride, "done");
      assert.equal(doneProjection.runtimeRequests[0]?.status, "resolved");
      assert.equal(doneProjection.runtimeRequests[0]?.decision, "cancel");
      assert.equal(
        doneProjection.nodes.find((node) => node.id === done.nodeId)?.status,
        "cancelled",
      );
      assert.equal(
        doneProjection.turnItems.find((item) => item.id === done.itemId)?.status,
        "cancelled",
      );
    }),
  );
});

const writeHtmlRenderRun = Effect.fn("test.writeHtmlRenderRun")(function* (input: {
  readonly threadId: ThreadId;
  readonly key: string;
  readonly ordinal: number;
}) {
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const runId = RunId.make(`html-fork-run:${input.key}`);
  const messageId = MessageId.make(`html-fork-message:${input.key}`);
  const attachmentId = createAttachmentId(input.threadId, "html")!;
  const fileSystem = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const pagePath = (yield* Path.Path).join(attachmentsDir, `${attachmentId}.html`);
  yield* fileSystem.makeDirectory(attachmentsDir, { recursive: true });
  yield* fileSystem.writeFileString(pagePath, "<p>Page</p>");
  yield* eventSink.write({
    events: [
      {
        id: EventId.make(`html-fork-run:${input.key}`),
        type: "run.created",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: runId,
          threadId: input.threadId,
          ordinal: input.ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: messageId,
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      {
        id: EventId.make(`html-fork-message:${input.key}`),
        type: "message.updated",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: messageId,
          threadId: input.threadId,
          runId,
          nodeId: null,
          role: "user",
          text: "Publish a page",
          attachments: [],
          streaming: false,
          createdBy: "user",
          creationSource: "web",
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: EventId.make(`html-fork-item:${input.key}`),
        type: "turn-item.updated",
        threadId: input.threadId,
        runId,
        occurredAt: now,
        payload: {
          id: TurnItemId.make(`html-fork-item:${input.key}`),
          type: "dynamic_tool",
          threadId: input.threadId,
          runId,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          toolName: "mcp__supaterm__html_render",
          input: {},
          output: [
            {
              type: "text",
              text: JSON.stringify({ htmlRender: { attachmentId, title: "Page", height: 300 } }),
            },
          ],
        },
      },
    ],
  });
  return { runId, pagePath };
});

it.layer(layerTest)("OrchestrationV2LayerLive lifecycle", (it) => {
  it.effect("deleting a thread deletes nested and archived subagent threads", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const parentId = ThreadId.make("runtime-delete-nested-parent");
      const childId = ThreadId.make("runtime-delete-nested-child");
      const grandchildId = ThreadId.make("runtime-delete-nested-grandchild");
      const otherId = ThreadId.make("runtime-delete-nested-other");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("runtime-delete-nested-create"),
        createdBy: "user",
        creationSource: "web",
        threadId: parentId,
        projectId: ProjectId.make("runtime-delete-nested-project"),
        title: "Parent",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const parent = (yield* orchestrator.getThreadProjection(parentId)).thread;
      const subagentOf = (id: ThreadId, parentThreadId: ThreadId, archived: boolean) => ({
        id: EventId.make(`runtime-delete-nested-${id}-created`),
        type: "thread.created" as const,
        threadId: id,
        occurredAt: now,
        payload: {
          ...parent,
          id,
          creationSource: "provider" as const,
          archivedAt: archived ? now : null,
          lineage: {
            parentThreadId,
            rootThreadId: parentId,
            relationshipToParent: "subagent" as const,
          },
        },
      });
      yield* eventSink.write({
        events: [
          subagentOf(childId, parentId, true),
          subagentOf(grandchildId, childId, false),
          // A sibling's subagent in the same family stays.
          subagentOf(otherId, ThreadId.make("runtime-delete-nested-sibling"), false),
        ],
      });

      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("runtime-delete-nested-delete"),
        threadId: parentId,
      });

      assert.isNotNull((yield* orchestrator.getThreadProjection(childId)).thread.deletedAt);
      assert.isNotNull((yield* orchestrator.getThreadProjection(grandchildId)).thread.deletedAt);
      assert.isNull((yield* orchestrator.getThreadProjection(otherId)).thread.deletedAt);
    }),
  );

  it.effect("applies lifecycle commands idempotently and emits archive/removal shell deltas", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-layer-lifecycle-thread");
      const projectId = ProjectId.make("runtime-layer-lifecycle-project");
      const project = {
        projectId,
        title: "Lifecycle project",
        workspaceRoot: "/workspace/project",
        defaultModelSelection: null,
        createdAt: "2026-09-07T00:00:00.000Z",
      } as const;
      yield* seedProject(project);
      const create = {
        type: "thread.create" as const,
        createdBy: "user" as const,
        creationSource: "web" as const,
        commandId: CommandId.make("runtime-layer-lifecycle-create"),
        threadId,
        projectId,
        title: "Lifecycle thread",
        modelSelection,
        runtimeMode: "full-access" as const,
        branch: null,
        worktreePath: null,
      };

      const firstCreate = yield* orchestrator.dispatch(create);
      const retriedCreate = yield* orchestrator.dispatch(create);
      assert.equal(retriedCreate.sequence, firstCreate.sequence);
      assert.lengthOf(retriedCreate.storedEvents, 1);

      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("runtime-layer-lifecycle-metadata"),
        threadId,
        title: "Renamed lifecycle thread",
        branch: "feature/v2",
        worktreePath: "/tmp/supaterm-v2-worktree",
      });
      const staleWorkspaceUpdate = yield* orchestrator
        .dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("runtime-layer-lifecycle-stale-workspace"),
          threadId,
          branch: "feature/stale",
          worktreePath: "/tmp/stale-worktree",
          expectedWorktreePath: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleWorkspaceUpdate, Orchestrator.OrchestratorDispatchError);
      const projectionAfterStaleWorkspaceUpdate = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projectionAfterStaleWorkspaceUpdate.thread.branch, "feature/v2");
      assert.equal(
        projectionAfterStaleWorkspaceUpdate.thread.worktreePath,
        "/tmp/supaterm-v2-worktree",
      );
      const pullRequestSnapshot = yield* orchestrator.getShellSnapshot();
      const pullRequest = {
        projectId,
        repository: "owner/repository",
        number: 24,
        url: "https://github.com/owner/repository/pull/24",
      };
      yield* moveProject(projectId, "/workspace/moved", "2026-09-07T00:01:00.000Z");
      const staleProjectWorkspace = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale-project-workspace"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/supaterm-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: null,
          },
          branchPullRequest: pullRequest,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleProjectWorkspace, Orchestrator.OrchestratorDispatchError);
      yield* moveProject(projectId, project.workspaceRoot, "2026-09-07T00:02:00.000Z");
      // An unrelated thread event during discovery must not drop the branch pull request.
      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("runtime-layer-lifecycle-visit-during-pr-sync"),
        threadId,
        visitedAt: "2026-09-07T00:02:30.000Z",
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.sync",
        commandId: CommandId.make("runtime-layer-lifecycle-pr-sync"),
        threadId,
        projectId,
        snapshotSequence: pullRequestSnapshot.snapshotSequence,
        expected: {
          workspaceRoot: "/workspace/project",
          branch: "feature/v2",
          worktreePath: "/tmp/supaterm-v2-worktree",
          linkedPullRequest: null,
          branchPullRequest: null,
        },
        branchPullRequest: pullRequest,
      });
      assert.deepEqual(
        (yield* orchestrator.getThreadProjection(threadId)).thread.branchPullRequest,
        pullRequest,
      );
      const stalePullRequestSync = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/supaterm-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: null,
          },
          branchPullRequest: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(stalePullRequestSync, Orchestrator.OrchestratorDispatchError);
      const staleLinkedPullRequestReplacement = yield* orchestrator
        .dispatch({
          type: "thread.pull-request.sync",
          commandId: CommandId.make("runtime-layer-lifecycle-pr-sync-stale-replacement"),
          threadId,
          projectId,
          snapshotSequence: pullRequestSnapshot.snapshotSequence,
          expected: {
            workspaceRoot: "/workspace/project",
            branch: "feature/v2",
            worktreePath: "/tmp/supaterm-v2-worktree",
            linkedPullRequest: null,
            branchPullRequest: pullRequest,
          },
          branchPullRequest: pullRequest,
          linkedPullRequest: pullRequest,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleLinkedPullRequestReplacement, Orchestrator.OrchestratorDispatchError);
      yield* orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make("runtime-layer-lifecycle-runtime"),
        threadId,
        runtimeMode: "approval-required",
      });
      yield* orchestrator.dispatch({
        type: "thread.model-selection.set",
        commandId: CommandId.make("runtime-layer-lifecycle-model"),
        threadId,
        modelSelection: { ...modelSelection, model: "gpt-5.5" },
      });
      yield* orchestrator.dispatch({
        type: "thread.active.reorder",
        commandId: CommandId.make("runtime-layer-lifecycle-active-order"),
        threadId,
        orderKey: "a0",
      });
      assert.equal((yield* orchestrator.getThreadProjection(threadId)).thread.activeOrderKey, "a0");

      const shellOf = (shell: Pick<OrchestrationV2ShellSnapshot, "threads">) =>
        shell.threads.find((thread) => thread.id === threadId)!;
      const untaggedShell = shellOf(yield* orchestrator.getShellSnapshot());
      assert.deepEqual(untaggedShell.activeOrderAt, yield* DateTime.now);
      yield* TestClock.adjust("1 minute");
      for (const [step, tag, tagged, expected] of [
        ["add", "demo", true, ["demo"]],
        ["retry", "demo", true, ["demo"]],
        ["add-other", "private", true, ["demo", "private"]],
        ["remove", "demo", false, ["private"]],
        ["remove-last", "private", false, []],
      ] as const) {
        yield* orchestrator.dispatch({
          type: "thread.tag.set",
          commandId: CommandId.make(`runtime-layer-lifecycle-tag-${step}`),
          threadId,
          tag,
          tagged,
        });
        assert.deepEqual(
          shellOf(yield* orchestrator.getShellSnapshot()).tags ?? [],
          expected,
          step,
        );
      }
      const taggedShell = shellOf(yield* orchestrator.getShellSnapshot());
      // Tags are not activity, so the thread keeps its place in thread lists.
      assert.equal(
        DateTime.toEpochMillis(taggedShell.updatedAt),
        DateTime.toEpochMillis(untaggedShell.updatedAt),
      );

      const group = { id: "handoff", name: "Remote work" };
      const setGroup = (commandId: string, expectedGroup: typeof group | null = null) =>
        orchestrator.dispatch({
          type: "thread.group.set",
          commandId: CommandId.make(commandId),
          threadId,
          group,
          expectedGroup,
        });
      const settings = yield* ServerSettings.ServerSettingsService;
      assert.instanceOf(
        yield* setGroup("lifecycle-group-default").pipe(Effect.flip),
        Orchestrator.OrchestratorDispatchError,
      );
      yield* settings.updateSettings({ threadGroupsEnabled: true });
      yield* setGroup("lifecycle-group");
      // The group the thread already has is accepted and changes nothing. Its retry replays.
      const sequence = (yield* orchestrator.getShellSnapshot()).snapshotSequence;
      assert.isUndefined((yield* setGroup("lifecycle-same-group", group)).replayed);
      assert.isTrue((yield* setGroup("lifecycle-same-group", group)).replayed);
      assert.equal((yield* orchestrator.getShellSnapshot()).snapshotSequence, sequence);
      const staleEdit = yield* orchestrator
        .dispatch({
          type: "thread.group.set",
          commandId: CommandId.make("lifecycle-stale-group"),
          threadId,
          group: { id: "other", name: "Review" },
          expectedGroup: null,
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleEdit, Orchestrator.OrchestratorDispatchError);
      // A new icon is a change, and a client that predates icons still passes the membership check.
      const iconGroup = {
        ...group,
        icon: { kind: "lucide" as const, name: "rocket", color: "violet" as const },
      };
      yield* orchestrator.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make("lifecycle-group-icon"),
        threadId,
        group: iconGroup,
        expectedGroup: group,
      });
      assert.deepEqual(shellOf(yield* orchestrator.getShellSnapshot()).group, iconGroup);
      const longMonogram = yield* orchestrator
        .dispatch({
          type: "thread.group.set",
          commandId: CommandId.make("lifecycle-group-long-monogram"),
          threadId,
          group: { ...group, icon: { kind: "monogram", text: "ABC", color: "violet" } },
        })
        .pipe(Effect.flip);
      assert.instanceOf(longMonogram, Orchestrator.OrchestratorDispatchError);
      yield* setGroup("lifecycle-group-no-icon", group);
      const groupedShell = shellOf(yield* orchestrator.getShellSnapshot());
      assert.deepEqual(groupedShell.group, group);
      assert.equal(
        DateTime.toEpochMillis(groupedShell.updatedAt),
        DateTime.toEpochMillis(taggedShell.updatedAt),
      );
      // A new thread starts in the group its create names, and ungrouped while the setting is off.
      const createdGroup = (id: string) =>
        orchestrator
          .dispatch({
            ...create,
            commandId: CommandId.make(`${id}-create`),
            threadId: ThreadId.make(id),
            group,
          })
          .pipe(
            Effect.andThen(orchestrator.getThreadProjection(ThreadId.make(id))),
            Effect.map((projection) => projection.thread.group ?? null),
          );
      assert.deepEqual(yield* createdGroup("lifecycle-grouped-create"), group);
      // A thread that joins a group whose threads all sleep sleeps until the latest wake.
      const sleepers = { id: "sleepers", name: "Sleeping" };
      for (const day of ["20", "25", "22"]) {
        const id = ThreadId.make(`lifecycle-sleeper-${day}`);
        yield* orchestrator.dispatch({
          ...create,
          commandId: CommandId.make(`${id}-c`),
          threadId: id,
          group: sleepers,
        });
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`${id}-s`),
          threadId: id,
          snoozedUntil: `2099-07-${day}T09:00:00.000Z`,
        });
      }
      // So does a worker that a member launches, and its first message does not wake it.
      const launchWorker = (id: string) =>
        orchestrator
          .dispatch({
            ...create,
            createdBy: "agent",
            creationSource: "mcp",
            commandId: CommandId.make(`${id}-c`),
            threadId: ThreadId.make(id),
            launchedFrom: { threadId: ThreadId.make("lifecycle-sleeper-20") },
            initialMessage: {
              messageId: MessageId.make(`${id}-message`),
              text: "Start the work.",
              attachments: [],
              workspaceStrategy: { type: "root" },
            },
          })
          .pipe(Effect.andThen(orchestrator.getThreadProjection(ThreadId.make(id))));
      const worker = yield* launchWorker("lifecycle-sleeper-worker");
      assert.lengthOf(worker.runs, 1);
      assert.deepEqual(worker.thread.group, sleepers);
      assert.equal(DateTime.formatIso(worker.thread.snoozedUntil!), "2099-07-25T09:00:00.000Z");
      // A subagent saved while subagents still inherited their parent's group never wakes it.
      const sleeperParent = (yield* orchestrator.getThreadProjection(
        ThreadId.make("lifecycle-sleeper-20"),
      )).thread;
      const subagentId = ThreadId.make("lifecycle-sleeper-subagent");
      const subagentRunId = RunId.make("lifecycle-sleeper-subagent-run");
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("lifecycle-sleeper-subagent-created"),
            type: "thread.created",
            threadId: subagentId,
            occurredAt: yield* DateTime.now,
            payload: {
              ...sleeperParent,
              id: subagentId,
              snoozedUntil: null,
              snoozedAt: null,
              lineage: {
                parentThreadId: sleeperParent.id,
                rootThreadId: sleeperParent.id,
                relationshipToParent: "subagent",
              },
            },
          },
          {
            id: EventId.make("lifecycle-sleeper-subagent-run"),
            type: "run.created",
            threadId: subagentId,
            runId: subagentRunId,
            occurredAt: yield* DateTime.now,
            payload: {
              id: subagentRunId,
              threadId: subagentId,
              ordinal: 1,
              providerInstanceId: modelSelection.instanceId,
              modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make("lifecycle-sleeper-subagent-message"),
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              requestedAt: yield* DateTime.now,
              startedAt: yield* DateTime.now,
              completedAt: yield* DateTime.now,
              checkpointId: null,
              contextHandoffId: null,
            },
          },
        ],
      });
      // Nor does a fork of it join that stale group.
      const subagentForkId = ThreadId.make("lifecycle-sleeper-subagent-fork");
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("lifecycle-sleeper-subagent-fork"),
        sourceThreadId: subagentId,
        targetThreadId: subagentForkId,
        sourcePoint: { type: "run", runId: subagentRunId },
        createdBy: "user",
        creationSource: "web",
      });
      assert.isNull((yield* orchestrator.getThreadProjection(subagentForkId)).thread.group ?? null);
      const joinerId = ThreadId.make("lifecycle-joiner");
      yield* orchestrator.dispatch({
        ...create,
        commandId: CommandId.make("lifecycle-joiner-c"),
        threadId: joinerId,
      });
      yield* orchestrator.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make("lifecycle-joiner-g"),
        threadId: joinerId,
        group: sleepers,
      });
      const joiner = (yield* orchestrator.getThreadProjection(joinerId)).thread;
      assert.equal(DateTime.formatIso(joiner.snoozedUntil!), "2099-07-25T09:00:00.000Z");
      yield* settings.updateSettings({ threadGroupsEnabled: false });
      assert.isNull(yield* createdGroup("lifecycle-ungrouped-create"));
      const workerWhileOff = yield* launchWorker("lifecycle-worker-while-off");
      assert.isNull(workerWhileOff.thread.group ?? null);

      // Automatic completion: a stale snapshot loses to any change
      // made after it, and a fresh one marks done like a user action would.
      const preAutoProjection = yield* orchestrator.getThreadProjection(threadId);
      const staleAutoMarkDone = yield* orchestrator
        .dispatch({
          type: "thread.auto-mark-done",
          commandId: CommandId.make("runtime-layer-lifecycle-auto-mark-done-stale"),
          threadId,
          snapshotAt: DateTime.makeUnsafe(
            DateTime.toEpochMillis(preAutoProjection.thread.updatedAt) - 1,
          ),
        })
        .pipe(Effect.flip);
      assert.instanceOf(staleAutoMarkDone, Orchestrator.OrchestratorDispatchError);
      yield* orchestrator.dispatch({
        type: "thread.auto-mark-done",
        commandId: CommandId.make("runtime-layer-lifecycle-auto-mark-done"),
        threadId,
        snapshotAt: preAutoProjection.thread.updatedAt,
      });
      const automaticallyDoneProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(automaticallyDoneProjection.thread.doneOverride, "done");
      assert.isNull(automaticallyDoneProjection.thread.activeOrderKey);
      yield* orchestrator.dispatch({
        type: "thread.reopen",
        commandId: CommandId.make("runtime-layer-lifecycle-auto-reopen"),
        threadId,
        reason: "user",
      });
      // An explicit reopen outranks the sweep even with a fresh snapshot.
      const postReopenProjection = yield* orchestrator.getThreadProjection(threadId);
      const overriddenAutoMarkDone = yield* orchestrator
        .dispatch({
          type: "thread.auto-mark-done",
          commandId: CommandId.make("runtime-layer-lifecycle-auto-mark-done-overridden"),
          threadId,
          snapshotAt: postReopenProjection.thread.updatedAt,
        })
        .pipe(Effect.flip);
      assert.instanceOf(overriddenAutoMarkDone, Orchestrator.OrchestratorDispatchError);

      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("snooze-reopened-group-member"),
        threadId,
        snoozedUntil: "2099-07-25T09:00:00.000Z",
      });
      const [thread] = yield* (yield* ProjectionStore.ProjectionStoreV2).getAutoMarkDoneCandidates(
        threadId,
      );
      assert.isDefined(thread);
      const mergedAt = yield* DateTime.now;
      const doneAt = resolveAutoMarkDoneAt({
        thread,
        pullRequest: { state: "merged", mergedAt: DateTime.formatIso(mergedAt) },
        nowMs: DateTime.toEpochMillis(mergedAt),
        autoMarkDoneOnMerge: true,
        autoMarkDoneAfterDays: null,
      });
      assert.isNotNull(doneAt);
      yield* orchestrator.dispatch({
        type: "thread.auto-mark-done",
        commandId: CommandId.make("runtime-layer-lifecycle-mark-done"),
        threadId,
        snapshotAt: thread.updatedAt,
        doneAt,
      });
      const doneProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(doneProjection.thread.doneOverride, "done");
      assert.isNotNull(doneProjection.thread.doneAt);
      assert.isNull(doneProjection.thread.snoozedUntil);

      yield* orchestrator.dispatch({
        type: "thread.reopen",
        commandId: CommandId.make("runtime-layer-lifecycle-reopen"),
        threadId,
        reason: "user",
      });
      const activeProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(activeProjection.thread.doneOverride, "active");
      assert.isNull(activeProjection.thread.doneAt);
      assert.isNotNull(activeProjection.thread.reopenedAt);
      const activeShell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      );
      assert.deepEqual(activeShell?.reopenedAt, activeProjection.thread.reopenedAt);

      yield* orchestrator.dispatch({
        type: "thread.mark-done",
        commandId: CommandId.make("runtime-layer-lifecycle-remarkDone"),
        threadId,
      });
      yield* orchestrator.dispatch({
        type: "thread.pin",
        commandId: CommandId.make("runtime-layer-lifecycle-pin-done"),
        threadId,
      });
      const pinnedProjection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(pinnedProjection.thread.doneOverride, "active");
      assert.isNotNull(pinnedProjection.thread.reopenedAt);

      const archive = yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("runtime-layer-lifecycle-archive"),
        threadId,
      });
      const archivedShell = yield* orchestrator.getShellSnapshot();
      assert.notInclude(
        archivedShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.include(
        archivedShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      const activeOnlyShell = yield* orchestrator.getShellSnapshot({ location: "active" });
      assert.notInclude(
        activeOnlyShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.lengthOf(activeOnlyShell.archivedThreads, 0);
      const archiveOnlyShell = yield* orchestrator.getShellSnapshot({ location: "archive" });
      assert.lengthOf(archiveOnlyShell.threads, 0);
      assert.include(
        archiveOnlyShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      assert.deepEqual(
        shellStreamItemFromThreadShell({
          stored: toShellApplicationEvent(archive.storedEvents[0]!),
          shell: yield* orchestrator.getThreadShell(threadId),
        }),
        {
          kind: "thread.removed",
          sequence: archive.sequence,
          location: "active",
          threadId,
        },
      );

      const remove = yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("runtime-layer-lifecycle-delete"),
        threadId,
      });
      const deletedShell = yield* orchestrator.getShellSnapshot();
      assert.notInclude(
        deletedShell.threads.map((thread) => thread.id),
        threadId,
      );
      assert.notInclude(
        deletedShell.archivedThreads.map((thread) => thread.id),
        threadId,
      );
      assert.deepEqual(
        shellStreamItemFromThreadShell({
          stored: toShellApplicationEvent(remove.storedEvents[0]!),
          shell: yield* orchestrator.getThreadShell(threadId),
        }),
        {
          kind: "thread.removed",
          sequence: remove.sequence,
          location: "active",
          threadId,
          deleted: true,
        },
      );

      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.thread.title, "Renamed lifecycle thread");
      assert.equal(projection.thread.branch, "feature/v2");
      assert.equal(projection.thread.worktreePath, "/tmp/supaterm-v2-worktree");
      assert.equal(projection.thread.runtimeMode, "approval-required");
      assert.equal(projection.thread.modelSelection.model, "gpt-5.5");
      assert.isNotNull(projection.thread.archivedAt);
      assert.isNotNull(projection.thread.deletedAt);
    }),
  );

  it.effect.each([
    ["completed", "shell", false],
    ["cancelled", "shell", false],
    ["completed", "watchdog-monitor", false],
    ["failed", "awaited-monitor", false],
    ["completed", "awaited-monitor", true],
  ] as const)(
    "admits a restart continuation of a %s run that lost a %s: %s",
    ([status, kind, admitted]) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`runtime-layer-restart-${status}-${kind}-source`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`restart-${status}-${kind}-create`),
          threadId,
          projectId: ProjectId.make("restart-project"),
          title: "Restart",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: "/tmp/runtime-layer-restart-failed",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`restart-${status}-${kind}-user-message`),
          threadId,
          messageId: MessageId.make(`restart-${status}-${kind}-user-message`),
          text: "Original work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const original = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        const now = yield* DateTime.now;
        yield* eventSink.commitCommand({
          commandId: CommandId.make(`restart-${status}-${kind}-reconcile`),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          events: [
            {
              id: EventId.make(`restart-${status}-${kind}-run`),
              type: "run.updated",
              threadId,
              runId: original.id,
              occurredAt: now,
              payload: { ...original, status, completedAt: now },
            },
            {
              id: EventId.make(`restart-${status}-${kind}-work`),
              type: "run.background-work-cancelled",
              threadId,
              runId: original.id,
              occurredAt: now,
              payload: {
                runId: original.id,
                restartCancelledBackgroundWork: [
                  kind === "shell"
                    ? { kind, label: "sleep 25" }
                    : {
                        kind: "monitor",
                        label: "sleep 25",
                        ...(kind === "awaited-monitor" ? { awaited: true as const } : {}),
                      },
                ],
              },
            },
          ],
          effects: [],
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "server",
          commandId: CommandId.make(`restart-${status}-${kind}-continuation`),
          threadId,
          messageId: MessageId.make(`restart-${status}-${kind}-continuation`),
          text: "Note: the Supaterm server restarted.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          restartContinuationOfRunId: original.id,
        });
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runs[0]?.status, status);
        assert.deepEqual(
          projection.runs.slice(1).map((run) => run.restartContinuationOfRunId),
          admitted ? [original.id] : [],
        );
      }),
  );

  it.effect.each(["mark-done", "archive"] as const)(
    "applies an agent's %s of its own thread once the turn completes",
    (action) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadManagement = yield* ThreadManagementService.ThreadManagementService;
        const projectId = ProjectId.make(`runtime-layer-${action}-after-run-project`);
        const threadId = ThreadId.make(`runtime-layer-${action}-after-run-thread`);

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-create`),
          threadId,
          projectId,
          title: "Organize after run",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: "/tmp/runtime-layer-after-run",
        });
        const sideChatId = ThreadId.make(`runtime-layer-${action}-after-run-side-chat`);
        yield* orchestrator.dispatch({
          type: "thread.fork",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-side-chat`),
          sourceThreadId: threadId,
          targetThreadId: sideChatId,
          sourcePoint: { type: "latest_stable" },
          sideChat: true,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-${action}-after-run-message`),
          threadId,
          messageId: MessageId.make(`runtime-layer-${action}-after-run-message`),
          text: `Fix it and then ${action} this thread.`,
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0];
        if (run === undefined) return yield* Effect.die(new Error("Run missing."));

        const applied = yield* orchestrator
          .streamStoredEventsFrom({
            threadId,
            afterSequence: 0,
            eventType: action === "archive" ? "thread.archived" : "thread.marked-done",
          })
          .pipe(Stream.runHead, Effect.forkChild);
        const result = yield* threadManagement.closeThread({
          action,
          threadId,
          commandId: CommandId.make(`runtime-layer-${action}-after-run-request`),
          byOwnAgent: true,
        });
        assert.deepEqual(
          result,
          action === "archive" ? { archivesWhenTurnEnds: true } : { marksDoneWhenTurnEnds: true },
        );
        const during = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.isNull(during.doneOverride);
        assert.isNull(during.archivedAt);
        const now = yield* DateTime.now;
        yield* eventSink.write({
          commandId: CommandId.make(`runtime-layer-${action}-after-run-completed`),
          events: [
            {
              id: EventId.make(`runtime-layer-${action}-after-run-completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
        yield* Fiber.join(applied);

        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(projection.runs[0]?.status, "completed");
        const sideChat = (yield* orchestrator.getThreadProjection(sideChatId)).thread;
        if (action === "archive") {
          assert.isNotNull(projection.thread.archivedAt);
          assert.isNotNull(sideChat.archivedAt);
        } else {
          assert.equal(projection.thread.doneOverride, "done");
          assert.isNull(sideChat.archivedAt);
        }
      }),
  );

  it.effect(
    "applies an agent's settle of its own thread after a queued message was cancelled",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadManagement = yield* ThreadManagementService.ThreadManagementService;
        const threadId = ThreadId.make("runtime-layer-settle-after-queue-cancel");
        const thread = yield* queueTestThread(threadId);
        yield* thread.send("finish", "user", true);
        yield* thread.send("dropped", "user", false);
        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`${threadId}:cancel`),
          threadId,
          runId: (yield* thread.runFor("dropped")).id,
        });
        const { projectId } = (yield* orchestrator.getThreadProjection(threadId)).thread;
        // closeThread runs this in the background; joining it here ends the test on a dropped request.
        const close = yield* threadManagement
          .closeAfterRun({
            action: "mark-done",
            projectId,
            threadId,
            runId: (yield* thread.runFor("finish")).id,
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* thread.end("finish", "completed");
        yield* Fiber.join(close);

        const settled = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.equal(settled.doneOverride, "done");
      }),
  );

  it.effect("archives an agent's own thread when Stop ends its last subagent", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("archive-after-stop");
      const run = makeRun(threadId, RunId.make("archive-after-stop"), now, { status: "running" });
      const item = makeTurnItem(threadId, TurnItemId.make("archive-after-stop"), now, {
        type: "subagent",
        runId: run.id,
        status: "running",
        subagentId: NodeId.make("archive-after-stop"),
        origin: "provider_native",
        driver,
        providerInstanceId: run.providerInstanceId,
        childThreadId: null,
        prompt: "Review the change.",
        result: null,
      });
      yield* eventSink.write({
        events: [
          threadCreatedEvent("archive-thread", makeThread(threadId, now)),
          runEvent("archive-run", "run.created", run),
          turnItemUpdatedEvent("archive-subagent", item),
        ],
      });

      const attempted = yield* Deferred.make<void>();
      const close = orchestrator.closeThreadIfUnchanged;
      using _close = vi
        .spyOn(orchestrator, "closeThreadIfUnchanged")
        .mockImplementationOnce((input) =>
          close(input).pipe(Effect.ensuring(Deferred.succeed(attempted, undefined))),
        );
      const result = yield* threadManagement.closeThread({
        action: "archive",
        threadId,
        commandId: CommandId.make("archive-after-stop"),
        byOwnAgent: true,
      });
      assert.deepEqual(result, { archivesWhenTurnEnds: true });
      yield* eventSink.write({
        events: [
          runEvent("archive-completed", "run.updated", {
            ...run,
            status: "completed",
            completedAt: now,
          }),
        ],
      });
      yield* Deferred.await(attempted);
      assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);

      yield* eventSink.write({
        events: [
          turnItemUpdatedEvent(
            "archive-stop-request",
            makeTurnItem(threadId, TurnItemId.make("archive-stop-request"), now, {
              type: "run_interrupt_request",
              runId: run.id,
              message: "Stopped by user",
            }),
          ),
          turnItemUpdatedEvent("archive-stop", {
            ...item,
            status: "interrupted",
            completedAt: now,
          }),
        ],
      });
      yield* orchestrator
        .streamStoredEventsFrom({ threadId, afterSequence: 0, eventType: "thread.archived" })
        .pipe(Stream.runHead);
      assert.isNotNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);
    }),
  );

  it.effect.each([
    "queued follow-up",
    "unread message",
    "undelivered subagent result",
    "background work",
  ] as const)("holds an agent's archive of its own thread for a %s", (work) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const key = `runtime-layer-archive-holds-${work.replaceAll(" ", "-")}`;
      const threadId = ThreadId.make(key);
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-create`),
        threadId,
        projectId: ProjectId.make(`${key}-project`),
        title: "Archive holds",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: "/tmp/runtime-layer-archive-holds",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-message`),
        threadId,
        messageId: MessageId.make(`${key}-message`),
        text: "Archive this thread.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      const requestedAt = yield* DateTime.now;
      const requestedSequence = yield* orchestrator.getThreadEventSequence(threadId);
      const writeState = (step: string, busy: boolean) =>
        eventSink.write({
          events: [
            {
              id: EventId.make(`${key}-item-${step}`),
              type: "turn-item.updated",
              threadId,
              runId: run.id,
              occurredAt: requestedAt,
              payload: {
                ...(work === "unread message"
                  ? {
                      type: "user_message" as const,
                      createdBy: "user" as const,
                      creationSource: "web" as const,
                      messageId: MessageId.make(`${key}-steer`),
                      inputIntent: "steer" as const,
                      text: "One more thing.",
                      attachments: [],
                      status: busy ? ("pending" as const) : ("completed" as const),
                    }
                  : {
                      type: "dynamic_tool" as const,
                      toolName: "Workflow",
                      input: {},
                      status:
                        busy && work === "background work"
                          ? ("running" as const)
                          : ("completed" as const),
                    }),
                id: TurnItemId.make(`${key}-item`),
                threadId,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerThreadId: run.providerThreadId,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 2,
                title: null,
                startedAt: requestedAt,
                completedAt: null,
                updatedAt: requestedAt,
              },
            },
            {
              id: EventId.make(`${key}-run-${step}`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: requestedAt,
              payload: {
                ...run,
                status: busy && work === "queued follow-up" ? "queued" : "completed",
                ...(work === "undelivered subagent result"
                  ? {
                      delegatedCompletion: {
                        disposition: "open" as const,
                        nextGeneration: 2,
                        delivery: busy
                          ? {
                              generation: 1,
                              messageId: MessageId.make(`${key}-wake`),
                              taskIds: [NodeId.make(`${key}-task`)],
                            }
                          : null,
                      },
                    }
                  : {}),
                completedAt: requestedAt,
              },
            },
          ],
        });
      const archive = (step: string) =>
        orchestrator.closeThreadIfUnchanged({
          action: "archive",
          commandId: CommandId.make(`${key}-archive-${step}`),
          threadId,
          expectedLatestRunId: run.id,
          requestedAt,
          requestedSequence,
        });

      yield* writeState("busy", true);
      assert.instanceOf(
        yield* archive("busy").pipe(Effect.flip),
        Orchestrator.OrchestratorDispatchError,
      );
      yield* writeState("done", false);
      assert.equal(yield* archive("done"), "applied");
    }),
  );

  // A reopen on an already active thread keeps its reopenedAt, so only its event shows it.
  it.effect.each([
    {
      name: "a reopen keeps a thread with no override active",
      reopenedBefore: false,
      followUp: "reopen" as const,
      expected: "active" as const,
    },
    {
      name: "a reopen keeps an already reopened thread active",
      reopenedBefore: true,
      followUp: "reopen" as const,
      expected: "active" as const,
    },
    {
      name: "a monitor wake still marks an already reopened thread done",
      reopenedBefore: true,
      followUp: "notification" as const,
      expected: "done" as const,
    },
  ])("after its own agent asks to mark done, $name", (testCase) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const key = `runtime-layer-mark-done-then-${testCase.followUp}-${testCase.reopenedBefore}`;
      const projectId = ProjectId.make(`${key}-project`);
      const threadId = ThreadId.make(`${key}-thread`);

      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-create`),
        threadId,
        projectId,
        title: "Reopen after mark done",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: `/tmp/${key}`,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${key}-message`),
        threadId,
        messageId: MessageId.make(`${key}-message`),
        text: "Mark this thread done, then keep it open after all.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0];
      if (run === undefined) return yield* Effect.die(new Error("Run missing."));
      if (testCase.reopenedBefore) {
        yield* orchestrator.dispatch({
          type: "thread.reopen",
          commandId: CommandId.make(`${key}-reopen-before`),
          threadId,
          reason: "user",
        });
        yield* TestClock.adjust("1 second");
      }

      const pendingDone = yield* threadManagement
        .closeAfterRun({ action: "mark-done", projectId, threadId, runId: run.id })
        .pipe(Effect.forkChild({ startImmediately: true }));
      const wakeMessageId = MessageId.make(`${key}-wake`);
      if (testCase.followUp === "reopen") {
        yield* orchestrator.dispatch({
          type: "thread.reopen",
          commandId: CommandId.make(`${key}-reopen`),
          threadId,
          reason: "user",
        });
      } else {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "provider",
          notification: {
            source: { kind: "monitor" },
            outcome: "updated",
            summary: "Monitor updated",
          },
          commandId: CommandId.make(`${key}-wake`),
          threadId,
          messageId: wakeMessageId,
          text: "Monitor updated",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
        });
      }
      const complete = (completed: typeof run) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          yield* eventSink.write({
            commandId: CommandId.make(`${key}-completed-${completed.id}`),
            events: [
              {
                id: EventId.make(`${key}-completed-${completed.id}`),
                type: "run.updated",
                threadId,
                runId: completed.id,
                occurredAt: now,
                payload: { ...completed, status: "completed", startedAt: now, completedAt: now },
              },
            ],
          });
        });
      const beforeCompletion = yield* orchestrator.getThreadEventSequence(threadId);
      yield* complete(run);
      if (testCase.followUp === "notification") {
        const wakeStarted = yield* orchestrator
          .streamStoredEventsFrom({
            threadId,
            afterSequence: beforeCompletion,
            eventType: "run.updated",
          })
          .pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "run.updated" &&
                stored.event.payload.userMessageId === wakeMessageId &&
                stored.event.payload.status !== "queued",
            ),
            Stream.runHead,
          );
        if (Option.isNone(wakeStarted) || wakeStarted.value.event.type !== "run.updated") {
          return yield* Effect.die(new Error("Wake run did not start."));
        }
        yield* complete(wakeStarted.value.event.payload);
      }
      yield* Fiber.join(pendingDone);

      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.thread.doneOverride, testCase.expected);
    }),
  );

  // Marking a thread as Done detaches the provider session, which ends work running inside it.
  it.effect.each([
    { name: "a native subagent", work: "subagent" as const, settles: false },
    {
      name: "a background command marked awaited",
      work: "awaited-command" as const,
      settles: false,
    },
    { name: "an unmarked background command", work: "command" as const, settles: true },
    { name: "a task delegated to another thread", work: "delegated" as const, settles: true },
  ])(
    "marking a completed turn that left $name running as Done succeeds: $settles",
    ({ work, settles }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`runtime-layer-done-background-${work}`);

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make(`${threadId}:project`),
          title: "Done with background work",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: `/tmp/${threadId}`,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message`),
          threadId,
          messageId: MessageId.make(`${threadId}:message`),
          text: "Start the work in the background.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const before = yield* orchestrator.getThreadProjection(threadId);
        const run = before.runs[0];
        const providerThread = before.providerThreads[0];
        if (run === undefined || providerThread === undefined) {
          return yield* Effect.die(new Error("Run or provider thread missing."));
        }
        const now = yield* DateTime.now;
        const subagentItem = (origin: "provider_native" | "app_owned") => ({
          id: EventId.make(`${threadId}:subagent`),
          type: "turn-item.updated" as const,
          threadId,
          runId: run.id,
          ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`${threadId}:subagent`),
            type: "subagent" as const,
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: providerThread.id,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "running" as const,
            title: "Review",
            startedAt: now,
            completedAt: null,
            updatedAt: now,
            subagentId: NodeId.make(`${threadId}:subagent`),
            origin,
            driver: providerThread.driver,
            providerInstanceId: providerThread.providerInstanceId,
            childThreadId: origin === "app_owned" ? ThreadId.make(`${threadId}:child`) : null,
            prompt: "Review the change",
            result: null,
          },
        });
        const roster = (awaited: boolean) => ({
          id: EventId.make(`${threadId}:roster`),
          type: "provider-thread.updated" as const,
          threadId,
          occurredAt: now,
          payload: {
            ...providerThread,
            updatedAt: now,
            pendingBackgroundTasks: [
              {
                taskId: "background-command",
                kind: "command" as const,
                ...(awaited ? { awaited: true as const } : {}),
              },
            ],
          },
        });
        yield* eventSink.write({
          events: [
            work === "subagent"
              ? subagentItem("provider_native")
              : work === "delegated"
                ? subagentItem("app_owned")
                : roster(work === "awaited-command"),
            {
              id: EventId.make(`${threadId}:completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });

        const markDone = orchestrator.dispatch({
          type: "thread.mark-done",
          commandId: CommandId.make(`${threadId}:done`),
          threadId,
        });
        if (settles) {
          yield* markDone;
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(projection.thread.doneOverride, "done");
          return;
        }
        const error = yield* markDone.pipe(Effect.flip);
        assert.equal(error._tag, "OrchestratorDispatchError");
        assert.equal(
          error.cause,
          "This thread is still running background agents or commands, and marking it as Done would end them. Wait for them to finish, open the thread to stop them, or snooze it instead.",
        );
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.isNull(projection.thread.doneOverride);
      }),
  );

  it.effect("marks done past held automatic messages but preserves a held user queue", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make("runtime-layer-mark-done-automatic-queued");

      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("mark-done-automatic-create"),
        threadId,
        projectId: ProjectId.make("mark-done-automatic-project"),
        title: "Mark done with automatic queued work",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: "/tmp/runtime-layer-mark-done-automatic",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("mark-done-automatic-active"),
        threadId,
        messageId: MessageId.make("mark-done-automatic-active"),
        text: "Active",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const queueMessage = (id: string, sender: "notification" | "agent" | "scheduled" | "user") =>
        orchestrator.dispatch({
          type: "message.dispatch",
          ...(
            {
              notification: {
                createdBy: "agent",
                creationSource: "provider",
                notification: {
                  source: { kind: "background_task" },
                  outcome: "updated",
                  summary: "Background activity updated",
                },
              },
              agent: {
                createdBy: "agent",
                creationSource: "mcp",
                senderThreadId: ThreadId.make("mark-done-automatic-sender"),
              },
              scheduled: {
                createdBy: "user",
                creationSource: "web",
                scheduledTaskId: ScheduledTaskId.make("mark-done-automatic-schedule"),
              },
              user: { createdBy: "user", creationSource: "web" },
            } as const
          )[sender],
          commandId: CommandId.make(id),
          threadId,
          messageId: MessageId.make(id),
          text: id,
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
        });
      yield* queueMessage("mark-done-automatic-notification", "notification");
      yield* queueMessage("mark-done-automatic-agent", "agent");
      yield* queueMessage("mark-done-automatic-scheduled", "scheduled");

      const holdQueueAfterRestart = (commandId: string) =>
        Effect.gen(function* () {
          const projection = yield* orchestrator.getThreadProjection(threadId);
          const now = yield* DateTime.now;
          yield* eventSink.commitCommand({
            commandId: CommandId.make(commandId),
            threadId,
            commandType: "provider-runtime.reconcile",
            acceptedAt: now,
            events: projection.runs
              .filter((run) => run.status === "starting" || run.status === "queued")
              .map((run) => ({
                id: EventId.make(`${commandId}:${run.id}`),
                type: "run.updated" as const,
                threadId,
                runId: run.id,
                occurredAt: now,
                payload:
                  run.status === "queued"
                    ? { ...run, queueHeld: true }
                    : { ...run, status: "cancelled" as const, completedAt: now },
              })),
            effects: [],
          });
        });
      yield* holdQueueAfterRestart("mark-done-automatic-restart");
      const beforeMarkDone = yield* orchestrator.getThreadProjection(threadId);
      const oldestRun = beforeMarkDone.runs.reduce((oldest, run) =>
        run.ordinal < oldest.ordinal ? run : oldest,
      );
      const latestRun = beforeMarkDone.runs.reduce((latest, run) =>
        run.ordinal > latest.ordinal ? run : latest,
      );
      const staleMarkDone = yield* orchestrator
        .dispatch({
          type: "thread.mark-done",
          commandId: CommandId.make("mark-done-automatic-stale"),
          threadId,
          expectedLatestRunId: oldestRun.id,
        })
        .pipe(Effect.flip);
      assert.equal(staleMarkDone._tag, "OrchestratorDispatchError");
      assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.doneAt);

      yield* orchestrator.dispatch({
        type: "thread.mark-done",
        commandId: CommandId.make("mark-done-automatic-settle"),
        threadId,
        expectedLatestRunId: latestRun.id,
      });
      const done = yield* orchestrator.getThreadProjection(threadId);
      assert.isNotNull(done.thread.doneAt);
      assert.isTrue(done.runs.every((run) => run.status === "cancelled"));

      yield* orchestrator.dispatch({
        type: "thread.reopen",
        commandId: CommandId.make("mark-done-automatic-reopen"),
        threadId,
        reason: "user",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("mark-done-automatic-active-2"),
        threadId,
        messageId: MessageId.make("mark-done-automatic-active-2"),
        text: "Active again",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      yield* queueMessage("mark-done-automatic-user-queued", "user");
      yield* queueMessage("mark-done-automatic-agent-queued-2", "agent");
      yield* holdQueueAfterRestart("mark-done-automatic-restart-2");
      const error = yield* orchestrator
        .dispatch({
          type: "thread.mark-done",
          commandId: CommandId.make("mark-done-automatic-settle-2"),
          threadId,
        })
        .pipe(Effect.flip);
      assert.equal(error._tag, "OrchestratorDispatchError");
      assert.equal(
        error.cause,
        "This thread has a queued message. Send it or remove it from the queue before marking it as Done.",
      );
      const blocked = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(blocked.thread.doneAt);
      assert.deepEqual(
        blocked.runs.filter((run) => run.status === "queued").map((run) => run.userMessageId),
        ["mark-done-automatic-user-queued", "mark-done-automatic-agent-queued-2"],
      );
    }),
  );

  it.effect(
    "does not restart a continuation that a Stop reached before its retry was scheduled",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
        const threadId = ThreadId.make("runtime-layer-continuation-stop-before-retry");
        const messageId = (key: string) => MessageId.make(`${threadId}:${key}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make(`${threadId}:project`),
          title: "Stop before continuation retry",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        const runFor = (key: string) =>
          Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) =>
            runs.find((candidate) => candidate.userMessageId === messageId(key)),
          );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message:cut`),
          threadId,
          messageId: messageId("cut"),
          text: "Work that the restart cut",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const cut = (yield* runFor("cut"))!;
        const cutAt = yield* DateTime.now;
        yield* eventSink.writeWithEffects({
          events: [
            {
              id: EventId.make(`${threadId}:cut:cancelled`),
              type: "run.updated",
              threadId,
              runId: cut.id,
              providerInstanceId: cut.providerInstanceId,
              occurredAt: cutAt,
              payload: { ...cut, status: "cancelled", startedAt: cutAt, completedAt: cutAt },
            },
          ],
          effects: [
            {
              id: `effect:restart-continuation:${cut.id}`,
              commandId: CommandId.make(`${threadId}:crash-recovery`),
              threadId,
              request: { type: "provider-runtime.continue", sourceRunId: cut.id },
            },
          ],
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "server",
          commandId: CommandId.make(`${threadId}:message:continuation`),
          threadId,
          messageId: messageId("continuation"),
          text: "Continue where you left off.",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          restartContinuationOfRunId: cut.id,
        });
        const continuation = (yield* runFor("continuation"))!;
        const nodeId = continuation.rootNodeId;
        assert.isNotNull(nodeId);

        // Hold the failure's handler before it takes the thread lock, so the Stop lands first.
        const handlerHeld = yield* Deferred.make<void>();
        const releaseHandler = yield* Deferred.make<void>();
        const handlerDone = yield* Deferred.make<void>();
        let armed = true;
        const withLock = executor.withLock;
        const observeLock: ThreadCommandExecutor.ThreadCommandExecutor["Service"]["withLock"] = (
          key,
          effect,
        ) => {
          if (key !== threadId || !armed) return withLock(key, effect);
          armed = false;
          return Deferred.succeed(handlerHeld, undefined).pipe(
            Effect.andThen(Deferred.await(releaseHandler)),
            Effect.andThen(withLock(key, effect)),
            Effect.ensuring(Deferred.succeed(handlerDone, undefined)),
          );
        };
        const lockSpy = vi.spyOn(executor, "withLock").mockImplementation(observeLock);
        yield* Effect.gen(function* () {
          const now = yield* DateTime.now;
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`${threadId}:continuation:error`),
                type: "turn-item.updated",
                threadId,
                runId: continuation.id,
                nodeId,
                providerInstanceId: continuation.providerInstanceId,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`${threadId}:continuation:error`),
                  type: "error",
                  threadId,
                  runId: continuation.id,
                  nodeId,
                  providerThreadId: continuation.providerThreadId,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 2,
                  status: "failed",
                  title: "Provider failure",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  failure: {
                    class: "provider_error",
                    message: "Provider start timed out.",
                    code: null,
                    retryable: null,
                  },
                },
              },
              {
                id: EventId.make(`${threadId}:continuation:failed`),
                type: "run.updated",
                threadId,
                runId: continuation.id,
                providerInstanceId: continuation.providerInstanceId,
                occurredAt: now,
                payload: { ...continuation, status: "failed", startedAt: now, completedAt: now },
              },
            ],
          });
          yield* Deferred.await(handlerHeld);
          yield* orchestrator.dispatch({
            type: "thread.stop",
            commandId: CommandId.make(`${threadId}:stop`),
            threadId,
          });
          yield* Deferred.succeed(releaseHandler, undefined);
          yield* Deferred.await(handlerDone);
        }).pipe(Effect.ensuring(Effect.sync(() => lockSpy.mockRestore())));

        assert.isFalse(yield* orchestrator.restartContinuationPending(continuation));
        yield* TestClock.adjust("61 seconds");
        yield* worker.drain();
        const { runs } = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(
          runs.filter((run) => run.restartContinuationOfRunId === continuation.id),
          [],
        );
      }),
  );

  it.effect("archive keeps preparing and queued runs cancelled through disposal and replay", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const maintenance = yield* ProjectionReplay.ProjectionReplay;
      const threadId = ThreadId.make("runtime-layer-archive-preparing-thread");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("archive-preparing-create"),
        threadId,
        projectId: ProjectId.make("archive-preparing-project"),
        title: "Archive preparing work",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const prepare = {
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("archive-preparing-message"),
        threadId,
        messageId: MessageId.make("archive-preparing-message"),
        text: "Prepare my workspace.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "defer_start" },
      } as const;
      yield* orchestrator.dispatch(prepare);
      yield* orchestrator.dispatch({
        ...prepare,
        commandId: CommandId.make("archive-queued-message"),
        messageId: MessageId.make("archive-queued-message"),
        dispatchMode: { type: "queue_after_active" },
      });
      const before = yield* orchestrator.getThreadProjection(threadId);
      assert.lengthOf(before.runs, 2);
      assert.isEmpty(before.subagents);
      const run = before.runs[0]!;
      assert.equal(run.status, "preparing");
      assert.equal(before.runs[1]?.status, "queued");
      const preparation = before.turnItems.find((item) => item.type === "command_execution")!;
      assert.equal(preparation.status, "running");
      assert.isEmpty((yield* orchestrator.getThreadShell(threadId))!.pendingBackgroundTasks);

      const now = yield* DateTime.now;
      yield* (yield* EventSink.EventSinkV2).write({
        events: before.runs.map((owner) => ({
          id: EventId.make(`archive-cohort:${owner.id}`),
          type: "run.updated",
          threadId,
          runId: owner.id,
          occurredAt: now,
          payload: {
            ...owner,
            delegatedCompletion: { disposition: "open", nextGeneration: 1, delivery: null },
          },
        })),
      });
      const archive = {
        type: "thread.archive" as const,
        commandId: CommandId.make("archive-preparing-archive"),
        threadId,
      };
      const archivedResult = yield* orchestrator.dispatch(archive);
      assert.equal((yield* orchestrator.dispatch(archive)).sequence, archivedResult.sequence);

      const assertCancelled = Effect.gen(function* () {
        const projection = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(projection.runs, 2);
        for (const cancelled of projection.runs) {
          assert.equal(cancelled.status, "cancelled");
          assert.equal(cancelled.delegatedCompletion?.disposition, "disposed");
          assert.isNull(cancelled.queuePosition);
          assert.isNotNull(cancelled.completedAt);
          const attempt = projection.attempts.find((row) => row.id === cancelled.activeAttemptId);
          assert.equal(attempt?.status, "cancelled");
          assert.isNotNull(attempt?.completedAt);
          const node = projection.nodes.find((row) => row.id === cancelled.rootNodeId);
          assert.equal(node?.status, "cancelled");
          assert.isNotNull(node?.completedAt);
        }
        const item = projection.turnItems.find((candidate) => candidate.id === preparation.id)!;
        assert.equal(item.status, "cancelled");
        assert.equal(item.title, "Workspace preparation cancelled");
        assert.deepEqual(item.completedAt, projection.runs[0]!.completedAt);
        assert.deepEqual(item.updatedAt, projection.runs[0]!.completedAt);
        assert.isEmpty((yield* orchestrator.getThreadShell(threadId))!.pendingBackgroundTasks);
        assert.equal(yield* orchestrator.resumeQueuedRuns, 0);
      });
      assert.isNotNull((yield* orchestrator.getThreadProjection(threadId)).thread.archivedAt);
      yield* assertCancelled;
      assert.isTrue((yield* maintenance.rebuild).valid);
      yield* assertCancelled;

      // Late preparation callbacks must not revive archived runs, even after reopen.
      yield* orchestrator.dispatch({
        type: "thread.unarchive",
        commandId: CommandId.make("archive-preparing-unarchive"),
        threadId,
      });
      for (const callback of [
        { type: "prepared-run.progress", phase: "setup" },
        { type: "prepared-run.release" },
        {
          type: "prepared-run.fail",
          failure: {
            class: "validation_error",
            message: "Late preparation failure",
            code: null,
            retryable: false,
          },
        },
      ] as const) {
        const error = yield* orchestrator
          .dispatch({
            ...callback,
            commandId: CommandId.make(`archive-preparing-late:${callback.type}`),
            threadId,
            runId: run.id,
          })
          .pipe(Effect.flip);
        assert.equal(error._tag, "OrchestratorDispatchError");
      }
      yield* assertCancelled;
      assert.isTrue((yield* maintenance.rebuild).valid);
      yield* assertCancelled;
    }),
  );

  // A thread fed by agent messages, with helpers to end its runs as a provider would.
  const queueTestThread = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make(`${threadId}:create`),
        threadId,
        projectId: ProjectId.make(`${threadId}:project`),
        title: "Dispatcher",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: process.cwd(),
      });
      const send = (key: string, createdBy: "user" | "agent", start: boolean) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          createdBy,
          creationSource: createdBy === "user" ? "web" : "server",
          commandId: CommandId.make(`${threadId}:message:${key}`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:${key}`),
          text: key,
          attachments: [],
          modelSelection,
          dispatchMode: { type: start ? "start_immediately" : "queue_after_active" },
        });
      const runFor = (key: string) =>
        Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) => {
          const run = runs.find(
            (candidate) => candidate.userMessageId === MessageId.make(`${threadId}:message:${key}`),
          );
          assert.isDefined(run);
          return run;
        });
      const startedRunIds = yield* Queue.unbounded<RunId>();
      // Run updates in commit order; the run-update listener handles them in this order too.
      const runUpdates: Array<OrchestrationV2Run> = [];
      yield* eventSink
        .stream({ threadId, afterSequence: yield* orchestrator.getThreadEventSequence(threadId) })
        .pipe(
          Stream.runForEach((stored) => {
            if (stored.event.type !== "run.updated") return Effect.void;
            runUpdates.push(stored.event.payload);
            return stored.event.payload.status === "starting"
              ? Queue.offer(startedRunIds, stored.event.payload.id)
              : Effect.void;
          }),
          Effect.forkScoped,
        );
      yield* Effect.yieldNow;
      const releasedAfter = (key: string, completedKey: string) =>
        Effect.gen(function* () {
          const [run, completed] = [yield* runFor(key), yield* runFor(completedKey)];
          const released = runUpdates.findIndex(
            (update) => update.id === run.id && update.queueHeld === false,
          );
          const completion = runUpdates.findIndex(
            (update) => update.id === completed.id && update.status === "completed",
          );
          assert.isAbove(released, completion, `${key} was released before ${completedKey} ended`);
        });
      const end = (
        key: string,
        status: "completed" | "failed",
        revision = "",
        patch: Partial<OrchestrationV2Run> = {},
      ) =>
        Effect.gen(function* () {
          const run = yield* runFor(key);
          assert.isNotNull(run.rootNodeId);
          const now = yield* DateTime.now;
          yield* eventSink.write({
            events: [
              ...(status === "failed"
                ? [
                    {
                      id: EventId.make(`${threadId}:${key}:error`),
                      type: "turn-item.updated" as const,
                      threadId,
                      runId: run.id,
                      nodeId: run.rootNodeId,
                      providerInstanceId: run.providerInstanceId,
                      occurredAt: now,
                      payload: {
                        id: TurnItemId.make(`${threadId}:${key}:error`),
                        type: "error" as const,
                        threadId,
                        runId: run.id,
                        nodeId: run.rootNodeId,
                        providerThreadId: run.providerThreadId,
                        providerTurnId: null,
                        nativeItemRef: null,
                        parentItemId: null,
                        ordinal: 2,
                        status: "failed" as const,
                        title: "Provider failure",
                        startedAt: now,
                        completedAt: now,
                        updatedAt: now,
                        failure: {
                          class: "provider_error" as const,
                          message: "Provider failed.",
                          code: "provider_failed",
                          retryable: null,
                        },
                      },
                    },
                  ]
                : []),
              {
                id: EventId.make(`${threadId}:${key}:${status}${revision}`),
                type: "run.updated",
                threadId,
                runId: run.id,
                nodeId: run.rootNodeId,
                providerInstanceId: run.providerInstanceId,
                occurredAt: now,
                payload: { ...run, status, startedAt: now, completedAt: now, ...patch },
              },
            ],
          });
        });

      // The run-update listener places failure holds after the terminal event commits.
      const awaitHeld = (key: string) =>
        Effect.gen(function* () {
          const run = yield* runFor(key);
          yield* eventSink.stream({ threadId, afterSequence: 0, eventType: "run.updated" }).pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "run.updated" &&
                stored.event.payload.id === run.id &&
                stored.event.payload.queueHeld === true,
            ),
            Stream.runHead,
          );
        });
      return { send, runFor, end, startedRunIds, releasedAfter, awaitHeld };
    });

  it.effect.each([
    { issue: 70620, status: "failed", compacting: false },
    { issue: 70692, status: "completed", compacting: true },
  ] as const)(
    "[#$issue] answering a delegated task's question keeps its parent $status",
    ({ status, compacting }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const reactor = yield* DelegatedTaskQuestionReactor.DelegatedTaskQuestionReactor;
        const threadId = ThreadId.make(`answered-question-${status}-parent`);
        const parent = yield* queueTestThread(threadId);
        yield* parent.send("work", "user", true);
        const run = yield* parent.runFor("work");
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          createdBy: "agent",
          creationSource: "mcp",
          commandId: CommandId.make(`${threadId}:delegate`),
          parentThreadId: threadId,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task: "Research the sources.",
          modelSelection,
          runtimeMode: "full-access",
          completionWake: "always",
        });
        const childThreadId = (yield* orchestrator.getThreadProjection(threadId)).subagents[0]!
          .childThreadId!;
        const childRun = (yield* orchestrator.getThreadProjection(childThreadId)).runs[0]!;
        const requestId = RuntimeRequestId.make(`${childThreadId}:question`);
        const updateQuestion = Effect.fnUntraced(function* (status: "pending" | "resolved") {
          const now = yield* DateTime.now;
          const event = {
            id: EventId.make(`${requestId}:${status}`),
            type: "runtime-request.updated",
            threadId: childThreadId,
            runId: childRun.id,
            occurredAt: now,
            payload: {
              id: requestId,
              nodeId: childRun.rootNodeId!,
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "user_input",
              status,
              responseCapability: { type: "message" },
              createdAt: now,
              resolvedAt: status === "resolved" ? now : null,
            },
          } satisfies OrchestrationV2DomainEvent;
          yield* eventSink.write({ events: [event] });
          yield* reactor.handle(event);
        });
        const wakeStatus = Effect.map(
          orchestrator.getThreadProjection(threadId),
          ({ runs }) =>
            runs.find(
              ({ userMessageId }) =>
                userMessageId === `message:delegated-task-question:${threadId}:${requestId}`,
            )?.status,
        );

        if (compacting) {
          yield* parent.end("work", status);
          yield* parent.send("/compact", "agent", true);
          yield* updateQuestion("pending");
        } else {
          yield* updateQuestion("pending");
          yield* parent.end("work", status);
        }
        assert.equal(yield* wakeStatus, "queued");
        if (!compacting)
          assert.equal((yield* orchestrator.getThreadShell(threadId))?.status, status);

        yield* TestClock.adjust("1 second");
        yield* updateQuestion("resolved");
        assert.equal(yield* wakeStatus, "cancelled");
        if (compacting) {
          yield* TestClock.adjust("1 second");
          yield* parent.end("/compact", "completed");
        }
        assert.equal((yield* orchestrator.getThreadShell(threadId))?.status, status);
      }).pipe(Effect.provide(DelegatedTaskQuestionReactor.layer)),
  );

  it.effect.each(["unresolved", "completion", "resume"] as const)(
    "keeps a worktree queue hold only while setup is unresolved: %s",
    (release) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`runtime-layer-held-queue-worktree-${release}`);
        yield* seedProject({
          projectId: ProjectId.make(`${threadId}:project`),
          title: "Queue recovery",
          workspaceRoot: process.cwd(),
          defaultModelSelection: modelSelection,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
        const dispatcher = yield* queueTestThread(threadId);
        yield* dispatcher.send("setup", "agent", true);
        yield* dispatcher.send("held", release === "completion" ? "agent" : "user", false);
        yield* dispatcher.end("setup", "failed", "", {
          workspacePreparation: { type: "worktree", baseRef: "main" },
          startedAt: null,
        });
        yield* dispatcher.awaitHeld("held");
        if (release !== "unresolved") yield* dispatcher.send("later", "agent", true);
        const { thread } = yield* orchestrator.getThreadProjection(threadId);
        yield* eventSink.write({
          events: [
            {
              id: EventId.make(`${threadId}:worktree-missing`),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: yield* DateTime.now,
              payload: { ...thread, worktreePath: null },
            },
          ],
        });
        const held = yield* dispatcher.runFor("held");
        const resume = orchestrator.dispatch({
          type: "queue.resume",
          commandId: CommandId.make(`${threadId}:resume`),
          threadId,
        });
        if (release === "unresolved") {
          const sendNow = orchestrator.dispatch({
            type: "queued-message.promote-to-steer",
            commandId: CommandId.make(`${threadId}:send-now`),
            threadId,
            queuedRunId: held.id,
            targetRunId: (yield* dispatcher.runFor("setup")).id,
          });
          assert.include(String((yield* Effect.flip(resume)).cause), "Retry worktree setup");
          assert.include(String((yield* Effect.flip(sendNow)).cause), "Retry worktree setup");
          assert.isTrue((yield* dispatcher.runFor("held")).queueHeld);
          return;
        }
        yield* dispatcher.end("later", "completed");
        if (release === "resume") yield* resume;
        assert.equal(yield* Queue.take(dispatcher.startedRunIds), held.id);
        assert.isFalse((yield* dispatcher.runFor("held")).queueHeld);
      }),
  );

  it.effect("a restart during worktree setup holds the next scheduled message until Retry", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const threadId = ThreadId.make("restart-worktree");
      const scheduledTaskId = ScheduledTaskId.make("recurring");
      const projectId = ProjectId.make("restart-worktree-project");
      yield* seedProject({
        projectId,
        title: "Task project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("first-slot"),
        threadId,
        projectId,
        title: "Scheduled work",
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        initialMessage: {
          messageId: MessageId.make("first-slot"),
          scheduledTaskId,
          text: "Run the checks",
          attachments: [],
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        },
      });
      yield* recovery.recover;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("next-slot"),
        threadId,
        messageId: MessageId.make("next-slot"),
        scheduledTaskId,
        text: "Run the checks",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
        deliveryIntent: "auto",
      });
      const { thread, runs, visibleTurnItems } = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(thread.worktreePath);
      assert.isTrue(
        visibleTurnItems.some(
          ({ item }) => item.type === "run_interrupt_result" && item.runId === runs[0]?.id,
        ),
        "clients show Retry on this row",
      );
      assert.equal(runs[1]?.status, "queued");
      assert.isTrue(runs[1]?.queueHeld);
      yield* orchestrator.dispatch({
        type: "prepared-run.retry",
        commandId: CommandId.make("retry-setup"),
        threadId,
        runId: runs[0]!.id,
      });
      const retried = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(retried.runs[0]?.status, "preparing");
      assert.include(retried.runs[1], { status: "queued", queueHeld: false });
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each([
    { read: "throws", failure: Effect.die(new Error("database is locked")) },
    {
      read: "returns an error",
      failure: Effect.fail(
        new ProjectionStore.ProjectionStoreReadError({
          threadId: ThreadId.make("failed-setup-queue"),
        }),
      ),
    },
  ])("messages wait after a failed worktree setup when a queue read $read", ({ failure }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("failed-setup-queue");
      const projectId = ProjectId.make("failed-setup-queue-project");
      yield* seedProject({
        projectId,
        title: "Project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("first"),
        threadId,
        projectId,
        title: "Work",
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        initialMessage: {
          messageId: MessageId.make("first"),
          text: "First",
          attachments: [],
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        },
      });
      const send = (key: string, type: "queue_after_active" | "start_immediately") =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(key),
          threadId,
          messageId: MessageId.make(key),
          text: key,
          attachments: [],
          createdBy: "user",
          creationSource: "web",
          dispatchMode: { type },
          deliveryIntent: "auto",
        });
      yield* send("second", "queue_after_active");
      yield* send("third", "queue_after_active");
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      // One read fails as the queue should be held.
      const readAttempted = yield* Deferred.make<void>();
      vi.spyOn(projections, "canStartQueuedRun").mockImplementationOnce(() =>
        Deferred.succeed(readAttempted, undefined).pipe(Effect.andThen(failure)),
      );
      yield* orchestrator.dispatch({
        type: "prepared-run.fail",
        commandId: CommandId.make("setup-failed"),
        threadId,
        runId: runs[0]!.id,
        failure: {
          class: "provider_error",
          message: "git worktree add failed",
          code: null,
          retryable: null,
        },
      });
      yield* Deferred.await(readAttempted);
      const eventSink = yield* EventSink.EventSinkV2;
      yield* orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("remove-second"),
        threadId,
        runId: runs[1]!.id,
      });
      // The removal reaction either holds the last waiting message or starts it.
      yield* eventSink.stream({ threadId, afterSequence: 0, eventType: "run.updated" }).pipe(
        Stream.filter(
          (stored) =>
            stored.event.type === "run.updated" &&
            stored.event.payload.id === runs[2]!.id &&
            (stored.event.payload.queueHeld === true || stored.event.payload.status !== "queued"),
        ),
        Stream.runHead,
      );
      yield* send("fourth", "start_immediately");
      const after = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(after.thread.worktreePath);
      assert.isTrue(after.runs.slice(2).every(({ queueHeld }) => queueHeld === true));
      assert.deepEqual(
        after.runs.map(({ status }) => status),
        ["failed", "cancelled", "queued", "queued"],
      );
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each([
    { workspace: "root", trigger: "startup", createdBy: "user" },
    { workspace: "root", trigger: "shutdown", createdBy: "user" },
    { workspace: "existing_worktree", trigger: "startup", createdBy: "user" },
    { workspace: "existing_worktree", trigger: "shutdown", createdBy: "user" },
    { workspace: "unbound_worktree", trigger: "startup", createdBy: "user" },
    { workspace: "root", trigger: "startup", createdBy: "agent" },
  ] as const)(
    "[#65347] a $trigger during $workspace preparation keeps the first $createdBy message sendable",
    ({ workspace, trigger, createdBy }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const threadId = ThreadId.make(`restart-preparing-${workspace}-${trigger}`);
        const projectId = ProjectId.make(`${threadId}:project`);
        yield* seedProject({
          projectId,
          title: "Project",
          workspaceRoot: process.cwd(),
          defaultModelSelection: modelSelection,
          createdAt: DateTime.formatIso(yield* DateTime.now),
        });
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId,
          title: "First message",
          createdBy,
          creationSource: createdBy === "agent" ? "mcp" : "web",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: workspace === "existing_worktree" ? process.cwd() : null,
          initialMessage: {
            messageId: MessageId.make(`${threadId}:first`),
            text: "Reply with ONE",
            attachments: [],
            workspaceStrategy:
              workspace === "root"
                ? { type: "root" }
                : { type: "existing_worktree", worktreePath: process.cwd() },
          },
        });
        const before = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(before.runs[0]?.status, "preparing");
        yield* recovery.reconcile(trigger);
        const after = yield* orchestrator.getThreadProjection(threadId);
        const run = after.runs[0]!;
        assert.include(run, { status: "queued", queueHeld: true });
        assert.equal(after.thread.worktreePath, workspace === "root" ? null : process.cwd());
        assert.equal(after.nodes.find((node) => node.id === run.rootNodeId)?.status, "pending");
        assert.isFalse(
          after.turnItems.some(
            (item) => item.type === "command_execution" && item.status === "running",
          ),
        );
        yield* orchestrator.dispatch({
          type: "queued-run.start",
          commandId: CommandId.make(`${threadId}:send-now`),
          threadId,
          runId: run.id,
        });
        const sent = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(sent.runs.length, 1);
        assert.include(sent.runs[0], { id: run.id, status: "starting" });
        assert.equal(sent.checkpointScopes[0]?.cwd, process.cwd());
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each(["workflow", "delegated", "scheduled"] as const)(
    "a restart during preparation still ends the first message of a %s thread",
    (kind) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const threadId = ThreadId.make(`restart-preparing-${kind}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make(`${threadId}:project`),
          title: "First message",
          createdBy: "agent",
          creationSource: "mcp",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
          ...(kind === "workflow"
            ? {
                workflowRun: {
                  environmentId: EnvironmentId.make("env"),
                  runId: "run",
                  workflow: "review",
                  step: "triage",
                },
              }
            : {}),
          ...(kind === "delegated"
            ? {
                linkOrigin: { sessionId: "link", label: "Laptop" },
                delegatedFrom: {
                  environmentId: EnvironmentId.make("env"),
                  threadId: ThreadId.make("parent"),
                  title: "Parent",
                },
              }
            : {}),
          initialMessage: {
            messageId: MessageId.make(`${threadId}:first`),
            ...(kind === "scheduled" ? { scheduledTaskId: ScheduledTaskId.make("nightly") } : {}),
            text: "Reply with ONE",
            attachments: [],
            workspaceStrategy: { type: "root" },
          },
        });
        yield* recovery.recover;
        const { runs } = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(runs[0]?.status, "cancelled");
      }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect("[#60350] a planned restart sends the first message once, up to three attempts", () =>
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make("restart-first-send");
      const thread = yield* queueTestThread(threadId);
      yield* thread.send("first", "user", true);
      const first = yield* thread.runFor("first");
      const restart = Effect.gen(function* () {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        yield* TestClock.adjust("1 second");
        yield* recovery.recover;
      });
      const claim = outbox.claimNext({ workerId: "restart-worker", lane: "turns" });
      for (let attempt = 0; attempt < 3; attempt++) {
        yield* restart;
        assert.deepEqual(yield* thread.runFor("first"), first);
        const start = Option.getOrThrow(yield* claim);
        assert.deepEqual(start.request, { type: "provider-turn.start", runId: first.id });
        // Another shutdown cuts the worker before it reaches the provider.
      }
      yield* restart;
      assert.include(yield* thread.runFor("first"), { status: "queued", queueHeld: true });
      assert.isTrue(Option.isNone(yield* claim));
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each([
    "crash",
    "crash-after-restart",
    "stale-quit",
    "disabled",
    "stop",
    "started",
    "follow-up",
  ] as const)("keeps an unsent user message held on restart after %s", (scenario) =>
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const threadId = ThreadId.make(`restart-hold-${scenario}`);
      const thread = yield* queueTestThread(threadId);
      if (scenario === "follow-up") {
        yield* thread.send("earlier", "user", true);
        yield* thread.end("earlier", "completed");
      }
      yield* thread.send("prompt", "user", true);
      const run = yield* thread.runFor("prompt");
      const now = yield* DateTime.now;
      if (scenario === "started" || scenario === "stop") {
        const event = {
          id: EventId.make(`${threadId}:cut`),
          threadId,
          runId: run.id,
          occurredAt: now,
        };
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            scenario === "started"
              ? {
                  ...event,
                  type: "run.updated",
                  payload: { ...run, status: "running", startedAt: now },
                }
              : {
                  ...event,
                  type: "turn-item.updated",
                  payload: {
                    id: TurnItemId.make(`${threadId}:stop`),
                    type: "run_interrupt_request",
                    threadId,
                    runId: run.id,
                    nodeId: run.rootNodeId,
                    providerThreadId: run.providerThreadId,
                    providerTurnId: null,
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal: 2,
                    status: "completed",
                    title: "Interrupt requested",
                    message: "Stop",
                    startedAt: now,
                    completedAt: now,
                    updatedAt: now,
                  },
                },
          ],
        });
      }
      if (scenario === "crash-after-restart") {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        yield* TestClock.adjust("1 second");
        yield* recovery.recover;
        const claimed = Option.getOrThrow(
          yield* outbox.claimNext({ workerId: "worker", lane: "turns" }),
        );
        assert.equal(claimed.threadId, threadId);
        yield* TestClock.adjust("1 second");
      } else if (scenario !== "crash") {
        yield* recovery.prepareForShutdown;
        yield* recovery.reconcile("shutdown");
        if (scenario === "stale-quit") yield* TestClock.adjust("6 minutes");
      }
      if (scenario === "disabled") {
        yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
          projectSettingsOverrides: {
            [`${threadId}:project`]: { continueThreadsAfterServerUpdate: false },
          },
        });
      }
      yield* recovery.recover;
      assert.include(yield* thread.runFor("prompt"), { status: "queued", queueHeld: true });
      const resends = yield* outbox.listByCommandId(
        CommandId.make(`command:restart-resend:${run.id}`),
      );
      assert.deepEqual(
        resends.filter((effect) => effect.status === "pending"),
        [],
      );
    }),
  );

  it.effect("[#69369] stops resuming a limited thread whose resume keeps crashing the server", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make("crashing-resume");
      const thread = yield* queueTestThread(threadId);
      yield* thread.send("prompt", "user", true);
      const run = yield* thread.runFor("prompt");
      const claim = outbox.claimNext({ workerId: "worker", lane: "turns" });
      const first = Option.getOrThrow(yield* claim);
      yield* outbox.succeed({ effectId: first.id, workerId: "worker" });
      const now = yield* DateTime.now;
      const resetAt = DateTime.formatIso(DateTime.add(now, { minutes: 1 }));
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("crashing-resume:run"),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "failed", startedAt: now, completedAt: now },
          },
          {
            id: EventId.make("crashing-resume:error"),
            type: "turn-item.updated",
            threadId,
            occurredAt: now,
            payload: {
              id: TurnItemId.make("crashing-resume:error"),
              type: "error",
              threadId,
              runId: run.id,
              nodeId: run.rootNodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              status: "failed",
              title: "Usage limit reached",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              failure: {
                class: "usage_limit",
                message: "Plan limit reached.",
                code: "usageLimitExceeded",
                retryable: null,
                resetAt,
              },
            },
          },
        ],
      });
      const nextCommand = Effect.gen(function* () {
        const at = yield* DateTime.now;
        const candidates = yield* projections.getLimitRecoveryCandidates({
          now: at,
          autoResume: true,
          snooze: false,
        });
        const candidate = candidates.find((row) => row.id === threadId);
        return candidate === undefined
          ? null
          : limitRecoveryCommand(candidate, true, DateTime.toEpochMillis(at));
      });
      const arm = yield* nextCommand;
      assert(arm?.type === "thread.metadata.update" && arm.limitRecovery != null);
      yield* orchestrator.autoArmLimitRecovery({
        commandId: arm.commandId,
        threadId,
        limitRecovery: arm.limitRecovery,
      });
      yield* TestClock.adjust("1 minute");
      const sendResume = Effect.gen(function* () {
        const resume = yield* nextCommand;
        if (resume === null) return false;
        assert.equal(resume.type, "message.dispatch");
        yield* orchestrator.dispatch(resume);
        const start = Option.getOrThrow(yield* claim);
        assert.equal(start.request.type, "provider-turn.start");
        return true;
      });
      for (let restarts = 0; restarts < 4; restarts++) {
        assert.isTrue(yield* sendResume, "planned restarts used up the crash limit");
        yield* recovery.reconcile("shutdown");
        yield* TestClock.adjust("8 seconds");
        yield* recovery.recover;
      }
      let crashes = 0;
      for (; crashes < 10; crashes++) {
        if (!(yield* sendResume)) break;
        // The process dies here: no shutdown pass runs before the next startup.
        yield* TestClock.adjust("8 seconds");
        yield* recovery.recover;
      }
      assert.isBelow(crashes, 10, "every restart sent the crashing resume again");
      const { visibleTurnItems } = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(
        visibleTurnItems.flatMap(({ item }) => (item.type === "system_notice" ? [item.title] : [])),
        ["Auto-resume stopped"],
      );
    }).pipe(Effect.provide(Layer.fresh(layerTest))),
  );

  it.effect.each(["startup"] as const)(
    "sends a delegated task's prompt again after a %s cut it before the provider accepted it",
    (trigger) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const parentThreadId = ThreadId.make(`delegate-resend-${trigger}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:create`),
          threadId: parentThreadId,
          projectId: ProjectId.make(`${parentThreadId}:project`),
          title: "Delegating parent",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: process.cwd(),
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${parentThreadId}:message`),
          threadId: parentThreadId,
          messageId: MessageId.make(`${parentThreadId}:message`),
          text: "Delegate a review",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make(`${parentThreadId}:delegate`),
          parentThreadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId!,
          task: "Review the diff",
          modelSelection,
          runtimeMode: "full-access",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        const threadId = (yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0]!
          .childThreadId!;
        const before = yield* orchestrator.getThreadProjection(threadId);
        const run = before.runs[0]!;
        const attempt = before.attempts.find((row) => row.id === run.activeAttemptId)!;
        const rootNode = before.nodes.find((row) => row.id === run.rootNodeId)!;
        // What a provider turn start commits before the provider accepts the prompt.
        const startedAt = yield* DateTime.now;
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make(`${threadId}:running:run`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: startedAt,
              payload: { ...run, status: "running", startedAt },
            },
            {
              id: EventId.make(`${threadId}:running:attempt`),
              type: "run-attempt.updated",
              threadId,
              runId: run.id,
              nodeId: rootNode.id,
              occurredAt: startedAt,
              payload: { ...attempt, status: "running", startedAt },
            },
            {
              id: EventId.make(`${threadId}:running:node`),
              type: "node.updated",
              threadId,
              runId: run.id,
              nodeId: rootNode.id,
              occurredAt: startedAt,
              payload: { ...rootNode, status: "running", startedAt },
            },
          ],
        });
        const expectResent = Effect.gen(function* () {
          const child = yield* orchestrator.getThreadProjection(threadId);
          assert.deepEqual(
            child.runs.map((row) => [row.id, row.status, row.startedAt]),
            [[run.id, "starting", null]],
          );
          assert.deepEqual(child.messages, before.messages);
          const starts = yield* outbox.listByCommandId(
            CommandId.make(`command:restart-resend:${run.id}`),
          );
          assert.deepEqual(
            starts.filter((effect) => effect.status === "pending").map((effect) => effect.request),
            [{ type: "provider-turn.start", runId: run.id }],
          );
        });
        yield* recovery.reconcile(trigger);
        yield* expectResent;
        // The server stops again before the worker sent the prompt.
        yield* TestClock.adjust("1 second");
        yield* recovery.reconcile("startup");
        yield* orchestrator.recoverDelegatedTasks;
        yield* expectResent;
        assert.deepInclude((yield* orchestrator.getThreadProjection(parentThreadId)).subagents[0], {
          status: "running",
          result: null,
        });
      }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("workflow interruption", (it) => {
  it.effect.each(["pending", "published"] as const)(
    "cancels a workflow agent when its restart is %s",
    (restart) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const projectId = ProjectId.make(`workflow-deadline:${restart}`);
        const threadId = ThreadId.make(`workflow-deadline:${restart}`);

        yield* projects.create({
          commandId: CommandId.make(`${threadId}:project`),
          projectId,
          title: "Workflow deadline",
          workspaceRoot: `/tmp/workflow-deadline-${restart}`,
        });
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:thread`),
          threadId,
          projectId,
          title: "Workflow deadline",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:original`),
          threadId,
          messageId: MessageId.make(`${threadId}:original`),
          text: "Original work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
        });
        const source = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        const now = yield* DateTime.now;
        yield* eventSink.writeWithEffects({
          events: [
            {
              id: EventId.make(`${threadId}:cut`),
              type: "run.updated",
              threadId,
              runId: source.id,
              occurredAt: now,
              payload: { ...source, status: "cancelled", completedAt: now },
            },
          ],
          effects: [
            {
              id: `effect:restart-continuation:${source.id}`,
              commandId: CommandId.make(`${threadId}:recovery`),
              threadId,
              request: { type: "provider-runtime.continue", sourceRunId: source.id },
            },
          ],
        });
        // Send the recovery command directly to model a worker that already passed its preflight.
        const publish = orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "agent",
          creationSource: "server",
          commandId: CommandId.make(`command:restart-continuation:${source.id}`),
          threadId,
          messageId: MessageId.make(`${threadId}:restart`),
          text: "Continue the original work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          restartContinuationOfRunId: source.id,
        });
        if (restart === "published") {
          yield* publish;
          const continuation = (yield* orchestrator.getThreadProjection(threadId)).runs[1]!;
          assert.equal(continuation.status, "starting");
        }

        const threads = yield* ThreadManagementService.ThreadManagementService;
        const target = { threadId, projectId, runId: source.id };
        const original = yield* threads.interruptThread({
          ...target,
          commandId: CommandId.make(`${threadId}:original-only`),
        });
        assert.equal(original.type, "already_terminal");
        const stopped = yield* threads.interruptThread({
          ...target,
          commandId: CommandId.make(`${threadId}:stop`),
          followRestart: true,
        });
        assert.equal(stopped.type, "interrupt_requested");
        if (restart === "pending") yield* publish;
        const { runs } = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(
          runs.slice(1).map((run) => run.status),
          restart === "pending" ? [] : ["interrupted"],
        );
      }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("pending provider interruption", (it) => {
  it.effect("a first prompt stopped before provider start keeps a thread-start checkpoint", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const effectWorker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const projectId = ProjectId.make("runtime-layer-unsent-edit-project");
      const threadId = ThreadId.make("runtime-layer-unsent-edit-thread");

      yield* projects.create({
        commandId: CommandId.make("runtime-layer-unsent-edit-project-create"),
        projectId,
        title: "Unsent edit project",
        workspaceRoot: "/tmp/runtime-layer-unsent-edit-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-unsent-edit-create"),
        threadId,
        projectId,
        title: "Unsent edit",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-unsent-edit-message"),
        threadId,
        messageId: MessageId.make("runtime-layer-unsent-edit-message"),
        text: "Stopped while the provider was starting.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });
      const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
      assert.equal(run.status, "starting");

      yield* threadManagement.interruptThread({
        projectId,
        commandId: CommandId.make("runtime-layer-unsent-edit-interrupt"),
        threadId,
        runId: run.id,
      });
      yield* effectWorker.drain();

      // The web offers "Edit from here" on the first prompt only when this baseline exists.
      const { checkpoints } = yield* orchestrator.getThreadProjection(threadId);
      const baseline = checkpoints.find(
        (checkpoint) => checkpoint.ordinalWithinScope === 0 && checkpoint.appRunOrdinal === null,
      );
      assert.isDefined(baseline);

      // The provider never started, so it has no conversation to rewind.
      const rollbackThread = vi.fn(() => Effect.die("no provider conversation to roll back"));
      const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const sessionSpy = vi.spyOn(sessions, "open").mockReturnValue(
        Effect.succeed({
          rollbackThread,
        } as unknown as ProviderAdapter.ProviderAdapterSessionRuntime),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => sessionSpy.mockRestore()));
      const rewindCommandId = CommandId.make("runtime-layer-unsent-edit-rewind");
      yield* orchestrator.dispatch({
        type: "checkpoint.rollback",
        commandId: rewindCommandId,
        threadId,
        checkpointId: baseline.id,
        scopeId: baseline.scopeId,
        restoreFiles: false,
      });
      yield* effectWorker.drain();
      const rewound = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(rewound.thread.rollbackFailure);
      assert.equal(rewound.runs[0]?.status, "rolled_back");
      assert.equal(rollbackThread.mock.calls.length, 0);
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("run output after a stop", (it) => {
  it.effect("takes a result a completed turn still owes from the turn after it", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const projectId = ProjectId.make("runtime-layer-owed-output-project");
      const threadId = ThreadId.make("runtime-layer-owed-output-thread");
      yield* projects.create({
        commandId: CommandId.make("runtime-layer-owed-output-project-create"),
        projectId,
        title: "Owed output project",
        workspaceRoot: "/tmp/runtime-layer-owed-output-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-owed-output-create"),
        threadId,
        projectId,
        title: "Owed output",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const send = (
        key: string,
        outputSchema?: { readonly type: "object" },
        freshContext?: boolean,
      ) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`runtime-layer-owed-output-${key}`),
          threadId,
          messageId: MessageId.make(`runtime-layer-owed-output-${key}`),
          text: key,
          attachments: [],
          modelSelection,
          ...(outputSchema === undefined ? {} : { outputSchema }),
          ...(freshContext === undefined ? {} : { freshContext }),
          dispatchMode: { type: "start_immediately" },
        });
      const runOf = Effect.fn(function* (key: string) {
        const runs = (yield* orchestrator.getThreadProjection(threadId)).runs;
        return runs.find(
          (run) => run.userMessageId === MessageId.make(`runtime-layer-owed-output-${key}`),
        )!;
      });
      // The agent ends its turn, to wait for something or because it is done.
      const complete = Effect.fn(function* (key: string) {
        const run = yield* runOf(key);
        yield* eventSink.write({
          events: [
            {
              id: EventId.make(`${threadId}-${key}-completed`),
              type: "run.updated",
              threadId,
              runId: run.id,
              occurredAt: run.requestedAt,
              payload: { ...run, status: "completed", completedAt: run.requestedAt },
            },
          ],
        });
      });
      const submit = (key: string, json = '{"head":"abc"}') =>
        threadManagement.submitRunOutput({
          threadId,
          commandId: CommandId.make(`runtime-layer-owed-output-submit-${key}`),
          json,
        });
      const refused = Effect.fn(function* (key: string) {
        const rejected = yield* submit(key).pipe(Effect.flip);
        assert.include(rejected.message, "not asked for a result");
      });
      yield* send("asked", { type: "object" });
      const asked = yield* runOf("asked");
      yield* complete("asked");
      yield* send("woken");

      const accepted = yield* submit("asked");
      assert.equal(accepted.runId, asked.id);
      const after = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(after.runs.find((run) => run.id === asked.id)?.output?.value, {
        head: "abc",
      });

      // Its reply was lost, and the retry comes once the next step's turn asked for a result.
      yield* complete("woken");
      yield* send("next", { type: "object" });
      assert.equal((yield* submit("asked")).runId, asked.id);
      assert.isUndefined((yield* runOf("next")).output);

      // A correction gave the result `next` owed, so a later plain turn owes nothing.
      yield* complete("next");
      yield* send("correction", { type: "object" });
      yield* submit("correction");
      yield* complete("correction");
      yield* send("plain");
      yield* refused("plain");

      // A turn in a fresh conversation cannot answer for one the agent no longer sees.
      yield* complete("plain");
      yield* send("before-fresh", { type: "object" });
      yield* complete("before-fresh");
      yield* send("fresh", undefined, true);
      yield* refused("fresh");
    }),
  );
});

it.layer(layerTest)("snooze queued runs", (it) => {
  it.effect.each([
    "notification",
    "delegated-completion",
    "scheduled-task",
    "user",
    "limited-user",
  ] as const)(
    "only user messages block snooze with a queued %s run, unless a usage limit holds them",
    (kind) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`snooze-queued:${kind}`);
        const snoozedUntil = "2099-07-25T09:00:00.000Z";
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${threadId}`),
          threadId,
          projectId: ProjectId.make("snooze-queued-project"),
          title: "Snooze with held queued work",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: "/tmp/snooze-queued",
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`active:${threadId}`),
          threadId,
          messageId: MessageId.make(`active:${threadId}`),
          text: "Active run",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        const activeRun = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
        const now = yield* DateTime.now;
        if (kind === "delegated-completion") {
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`completion:${threadId}`),
                type: "run.updated",
                threadId,
                runId: activeRun.id,
                occurredAt: now,
                payload: {
                  ...activeRun,
                  delegatedCompletion: {
                    disposition: "open",
                    nextGeneration: 2,
                    delivery: {
                      messageId: MessageId.make(`queued:${threadId}`),
                      generation: 1,
                      taskIds: [NodeId.make("snooze-queued-task")],
                    },
                  },
                },
              },
            ],
          });
        }
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`queued:${threadId}`),
          threadId,
          messageId: MessageId.make(`queued:${threadId}`),
          text: "Queued work",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
          createdBy:
            kind === "user" || kind === "limited-user" || kind === "scheduled-task"
              ? "user"
              : "agent",
          creationSource:
            kind === "user" || kind === "limited-user" || kind === "scheduled-task"
              ? "web"
              : "server",
          ...(kind === "notification"
            ? {
                notification: {
                  source: { kind: "background_task" as const },
                  outcome: "updated" as const,
                  summary: "Background activity updated",
                },
              }
            : kind === "delegated-completion"
              ? {
                  delegatedCompletion: {
                    parentRunId: activeRun.id,
                    generation: 1,
                    taskIds: [NodeId.make("snooze-queued-task")],
                  },
                }
              : kind === "scheduled-task"
                ? { scheduledTaskId: ScheduledTaskId.make(`scheduled-task:${threadId}`) }
                : {}),
        });
        if (kind === "limited-user") {
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`limited:${threadId}`),
                type: "turn-item.updated",
                threadId,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`limited:${threadId}`),
                  type: "error",
                  threadId,
                  runId: activeRun.id,
                  nodeId: activeRun.rootNodeId,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 2,
                  status: "failed",
                  title: "Usage limit reached",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  // A proxied provider can report no reset time.
                  failure: {
                    class: "usage_limit",
                    message: "Claude API rate limit reached. Try again later.",
                    code: "api_error_429",
                    retryable: true,
                    resetAt: null,
                  },
                },
              },
            ],
          });
        }
        const beforeRecovery = yield* orchestrator.getThreadProjection(threadId);
        yield* eventSink.commitCommand({
          commandId: CommandId.make(`recovery:${threadId}`),
          threadId,
          commandType: "provider-runtime.reconcile",
          acceptedAt: now,
          events: beforeRecovery.runs.map((run) => ({
            id: EventId.make(`recovery:${run.id}`),
            type: "run.updated" as const,
            threadId,
            runId: run.id,
            occurredAt: now,
            payload:
              run.status === "queued"
                ? // A usage limit stops the queue from starting without marking it held.
                  kind === "limited-user"
                  ? run
                  : { ...run, queueHeld: true }
                : {
                    ...run,
                    status: kind === "limited-user" ? ("failed" as const) : ("cancelled" as const),
                    completedAt: now,
                  },
          })),
          effects: [],
        });
        const beforeSnooze = yield* orchestrator.getThreadProjection(threadId);
        assert.isTrue(
          beforeSnooze.runs.some(
            (run) => run.status === "queued" && (kind === "limited-user" || run.queueHeld),
          ),
        );
        const snooze = orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`snooze:${threadId}`),
          threadId,
          snoozedUntil,
        });
        if (kind === "user") {
          const error = yield* snooze.pipe(Effect.flip);
          assert.equal(error._tag, "OrchestratorDispatchError");
          assert.equal(error.cause, `Thread ${threadId} has a queued run and cannot be snoozed.`);
          assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.snoozedUntil);
        } else {
          yield* snooze;
          const snoozed = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(DateTime.formatIso(snoozed.thread.snoozedUntil!), snoozedUntil);
          assert.deepEqual(snoozed.runs, beforeSnooze.runs);
          yield* orchestrator.dispatch({
            type: "thread.unsnooze",
            commandId: CommandId.make(`unsnooze:${threadId}`),
            threadId,
            reason: "user",
          });
          const awake = yield* orchestrator.getThreadProjection(threadId);
          assert.isNull(awake.thread.snoozedUntil);
          assert.deepEqual(awake.runs, beforeSnooze.runs);
        }
      }),
  );

  it.effect.each(["notification", "scheduled-task", "user"] as const)(
    "a %s message on a snoozed thread keeps the snooze only when automatic",
    (kind) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = ThreadId.make(`snooze-wake:${kind}`);
        const snoozedUntil = "2099-07-25T09:00:00.000Z";
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${threadId}`),
          threadId,
          projectId: ProjectId.make("snooze-wake-project"),
          title: "Snoozed long-running thread",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: "/tmp/snooze-wake",
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`snooze:${threadId}`),
          threadId,
          snoozedUntil,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`wake:${threadId}`),
          threadId,
          messageId: MessageId.make(`wake:${threadId}`),
          text: "Continue",
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
          createdBy: kind === "notification" ? "agent" : "user",
          creationSource: kind === "notification" ? "provider" : "web",
          ...(kind === "notification"
            ? {
                notification: {
                  source: { kind: "background_task" as const },
                  outcome: "updated" as const,
                  summary: "Background activity updated",
                },
              }
            : {}),
          ...(kind === "scheduled-task"
            ? { scheduledTaskId: ScheduledTaskId.make(`scheduled-task:${threadId}`) }
            : {}),
        });
        const thread = (yield* orchestrator.getThreadProjection(threadId)).thread;
        if (kind === "user") {
          assert.isNull(thread.snoozedUntil);
        } else {
          assert.isNotNull(thread.snoozedUntil);
          assert.equal(DateTime.formatIso(thread.snoozedUntil!), snoozedUntil);
        }
      }),
  );
});

const SCRATCH_ROOT = "/tmp/runtime-layer-promotion-scratch";
const SCRATCH_PROJECT_ID = ProjectId.make("runtime-layer-promotion-scratch");
const layerScratchPromotionTest = ThreadWorkspaceService.layer.pipe(
  Layer.provide(
    Layer.effect(
      ManagedProjectFolders.ManagedProjectFolders,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const recoveryFolder = yield* fs.makeTempDirectoryScoped({
          prefix: "supaterm-scratch-recovery-",
        });
        return ManagedProjectFolders.ManagedProjectFolders.of({
          scratchRoot: Effect.succeedSome(SCRATCH_ROOT),
          settledScratchRoot: Effect.succeedSome(SCRATCH_ROOT),
          relocateScratchProject: Effect.void,
          ensureScratchProject: Effect.succeed({ projectId: SCRATCH_PROJECT_ID }),
          isScratchProject: (projectId) => Effect.succeed(projectId === SCRATCH_PROJECT_ID),
          folderForThread: () => Effect.succeedSome(recoveryFolder),
          namedProjectsRoot: "/projects",
          createNamedProject: () => Effect.die("unused createNamedProject"),
        });
      }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.provideMerge(layerProjectDeletionTest),
);

it.layer(layerScratchPromotionTest)("turning a No project thread into a project", (it) => {
  const setup = Effect.fn(function* (name: string) {
    const projects = yield* ProjectService.ProjectService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const folder = `${SCRATCH_ROOT}/2026-01-01-${name}`;
    if (Option.isNone(yield* projects.getById(SCRATCH_PROJECT_ID))) {
      yield* projects.create({
        commandId: CommandId.make("promotion-scratch-create"),
        projectId: SCRATCH_PROJECT_ID,
        title: "No project",
        workspaceRoot: SCRATCH_ROOT,
      });
    }
    const createThread = (suffix: string, worktreePath: string) =>
      orchestrator
        .dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`promotion-${name}-${suffix}-create`),
          threadId: ThreadId.make(`promotion-${name}-${suffix}`),
          projectId: SCRATCH_PROJECT_ID,
          title: `${name} ${suffix}`,
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath,
        })
        .pipe(Effect.as(ThreadId.make(`promotion-${name}-${suffix}`)));
    return { folder, createThread };
  });
  const shellOf = (threadId: ThreadId) =>
    Orchestrator.OrchestratorV2.pipe(
      Effect.flatMap((orchestrator) => orchestrator.getThreadShell(threadId)),
    );

  it.effect("moves every thread in the folder and its bound tasks into one project", () =>
    Effect.gen(function* () {
      const promotion = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const { folder, createThread } = yield* setup("moves");
      const threadId = yield* createThread("main", folder);
      const siblingId = yield* createThread("sibling", folder);
      const otherId = yield* createThread("other", `${SCRATCH_ROOT}/2026-01-01-elsewhere`);
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("promotion-moves-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId: siblingId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("promotion-moves-sibling-archive"),
        threadId: siblingId,
      });

      const { projectId } = yield* promotion.promote({ threadId });

      const project = yield* projects.getById(projectId);
      assert.equal(Option.getOrUndefined(project)?.workspaceRoot, folder);
      assert.equal(Option.getOrUndefined(project)?.title, "moves main");
      for (const id of [threadId, siblingId]) {
        const shell = yield* shellOf(id);
        assert.equal(shell?.projectId, projectId);
        assert.isNull(shell?.worktreePath);
      }
      assert.equal((yield* shellOf(otherId))?.projectId, SCRATCH_PROJECT_ID);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.projectId, projectId);
      assert.deepEqual(yield* promotion.promote({ threadId }), { projectId });
    }),
  );

  it.effect("lets a side chat continue in No project only when its folder is missing", () =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const fs = yield* FileSystem.FileSystem;
      const { folder, createThread } = yield* setup("side-recovery");
      const parentId = yield* createThread("parent", folder);
      const { projectId } = yield* workspace.promote({ threadId: parentId });
      const worktree = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-side-worktree-" });
      yield* workspace.moveWorkspace({
        threadId: parentId,
        target: { type: "directory", path: worktree },
      });
      const threadId = ThreadId.make("side-recovery");
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("side-recovery"),
        sourceThreadId: parentId,
        targetThreadId: threadId,
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        createdBy: "user",
        creationSource: "web",
      });

      const recover = workspace.moveWorkspace({ threadId, target: { type: "scratch" } });
      assert.match((yield* Effect.flip(recover)).message, /Side chats cannot change projects/);
      yield* fs.remove(worktree, { recursive: true });
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const moveTasks = vi
        .spyOn(tasks, "moveThreadTasks")
        .mockReturnValueOnce(
          Effect.fail(new ScheduledTaskError({ message: "Task update failed." })),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => moveTasks.mockRestore()));
      assert.match((yield* Effect.flip(recover)).message, /Retry the move/);
      const recoveryFolder = (yield* shellOf(threadId))?.worktreePath;
      const moved = yield* recover;
      const side = yield* shellOf(threadId);
      assert.equal(moveTasks.mock.calls.length, 2);
      assert.equal(moved.cwd, recoveryFolder);
      assert.equal(side?.projectId, SCRATCH_PROJECT_ID);
      assert.equal(side?.worktreePath, moved.cwd);
      assert.equal(side?.lineage.parentThreadId, parentId);
      assert.isTrue(side?.lineage.sideChat);
      assert.equal((yield* shellOf(parentId))?.projectId, projectId);

      // Repairing the parent's folder stays in its project, so the recovered chat is left alone,
      // busy or not.
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("side-recovery-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        createdBy: "user",
        creationSource: "web",
      });
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const release = yield* tracker.holdWorkspace(threadId);
      const replacement = yield* fs.makeTempDirectoryScoped({
        prefix: "supaterm-side-replacement-",
      });
      const repaired = yield* workspace.moveWorkspace({
        threadId: parentId,
        target: { type: "directory", path: replacement },
      });
      yield* release;
      assert.equal(repaired.projectId, projectId);
      const kept = yield* shellOf(threadId);
      assert.equal(kept?.projectId, SCRATCH_PROJECT_ID);
      assert.equal(kept?.worktreePath, moved.cwd);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.projectId, SCRATCH_PROJECT_ID);

      yield* (yield* ProjectService.ProjectService).delete({
        commandId: CommandId.make("side-recovery-remove"),
        projectId,
        force: true,
      });
      assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.deletedAt);
    }).pipe(Effect.scoped),
  );

  it.effect("moves a thread and its schedule and starts the next run in the destination", () =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const fileSystem = yield* FileSystem.FileSystem;
      const destination = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-thread-move-",
      });
      const newProjectId = ProjectId.make("move-thread-destination");
      yield* projects.create({
        commandId: CommandId.make("move-thread-project"),
        projectId: newProjectId,
        title: "Destination",
        workspaceRoot: destination,
      });
      const { folder, createThread } = yield* setup("workspace-move");
      const threadId = yield* createThread("main", folder);
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("move-thread-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        createdBy: "user",
        creationSource: "web",
      });
      const target = { type: "project", projectId: newProjectId } as const;
      const sideId = ThreadId.make("workspace-move-side");
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make("workspace-move-side"),
        sourceThreadId: threadId,
        targetThreadId: sideId,
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        createdBy: "user",
        creationSource: "web",
      });
      const refused = yield* workspace
        .moveWorkspace({ threadId: sideId, target })
        .pipe(Effect.flip);
      assert.match(refused.message, /Side chats cannot change projects/);
      const direct = yield* orchestrator
        .dispatch({
          type: "thread.workspace.move",
          commandId: CommandId.make("workspace-move-side-direct"),
          threadId: sideId,
          projectId: newProjectId,
          worktreePath: null,
          expectedProjectId: SCRATCH_PROJECT_ID,
          expectedWorktreePath: folder,
        })
        .pipe(Effect.flip);
      assert.instanceOf(direct, Orchestrator.OrchestratorDispatchError);
      assert.equal(direct.cause, refused.message);
      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const release = yield* tracker.holdWorkspace(threadId);
      const blocked = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.flip);
      assert.match(blocked.message, /Finish or stop/);
      assert.equal((yield* shellOf(threadId))?.projectId, SCRATCH_PROJECT_ID);
      yield* tracker.failWorkspace(threadId, "Worktree creation failed.");
      yield* release;
      // Opened before the parent's folder changed, so its stored folder is no longer the parent's.
      const side = (yield* orchestrator.getThreadProjection(sideId)).thread;
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("workspace-move-side-stale"),
            type: "thread.metadata-updated",
            threadId: sideId,
            occurredAt: yield* DateTime.now,
            payload: { ...side, worktreePath: `${folder}-earlier` },
          },
        ],
      });
      const moved = yield* workspace.moveWorkspace({ threadId, target });
      const movedSide = yield* shellOf(sideId);
      assert.equal(movedSide?.projectId, newProjectId);
      assert.isNull(movedSide?.worktreePath);
      assert.equal(movedSide?.lineage.parentThreadId, threadId);
      assert.deepEqual(moved, { projectId: newProjectId, cwd: destination });
      const shell = yield* shellOf(threadId);
      assert.equal(shell?.id, threadId);
      assert.equal(shell?.projectId, newProjectId);
      assert.isNull(shell?.worktreePath);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.threadId, threadId);
      assert.equal(saved?.projectId, newProjectId);

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("move-thread-send"),
        threadId,
        messageId: MessageId.make("move-thread-send"),
        text: "Continue in the destination.",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.checkpointScopes.at(-1)?.cwd, destination);

      const error = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.flip);
      assert.match(error.message, /Finish or stop/);
    }).pipe(Effect.scoped),
  );

  it.effect("moves a captain without the threads it runs", () =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const destination = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-captain-move-",
      });
      const newProjectId = ProjectId.make("move-captain-destination");
      yield* projects.create({
        commandId: CommandId.make("move-captain-project"),
        projectId: newProjectId,
        title: "Destination",
        workspaceRoot: destination,
      });
      const { folder, createThread } = yield* setup("captain-move");
      const captainId = yield* createThread("captain", folder);
      const captain = (yield* orchestrator.getThreadProjection(captainId)).thread;
      const now = yield* DateTime.now;
      const workerId = ThreadId.make("move-captain-worker");
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("move-captain-promoted"),
            type: "thread.metadata-updated",
            threadId: captainId,
            occurredAt: now,
            payload: { ...captain, captain: { promotedAt: DateTime.formatIso(now) } },
          },
          {
            id: EventId.make("move-captain-worker-created"),
            type: "thread.created",
            threadId: workerId,
            occurredAt: now,
            payload: {
              ...captain,
              id: workerId,
              lineage: {
                parentThreadId: captainId,
                rootThreadId: captainId,
                relationshipToParent: "subagent",
              },
            },
          },
        ],
      });
      yield* workspace.moveWorkspace({
        threadId: captainId,
        target: { type: "project", projectId: newProjectId },
      });
      assert.equal((yield* shellOf(captainId))?.projectId, newProjectId);
      assert.equal((yield* shellOf(workerId))?.projectId, SCRATCH_PROJECT_ID);
    }).pipe(Effect.scoped),
  );

  it.effect("moves subagents with their parent, or refuses before splitting them", () =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const tasks = yield* ScheduledTaskService.ScheduledTaskService;
      const fileSystem = yield* FileSystem.FileSystem;
      const destination = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-family-move-",
      });
      const newProjectId = ProjectId.make("move-family-destination");
      yield* projects.create({
        commandId: CommandId.make("move-family-project"),
        projectId: newProjectId,
        title: "Destination",
        workspaceRoot: destination,
      });
      const { folder, createThread } = yield* setup("family-move");
      const threadId = yield* createThread("main", folder);
      const parent = (yield* orchestrator.getThreadProjection(threadId)).thread;
      const now = yield* DateTime.now;
      const subagentOf = (name: string, parentThreadId: ThreadId, archived: boolean) => {
        const id = ThreadId.make(`move-family-${name}`);
        return {
          id: EventId.make(`${id}-created`),
          type: "thread.created" as const,
          threadId: id,
          occurredAt: now,
          payload: {
            ...parent,
            id,
            title: name,
            creationSource: "provider" as const,
            archivedAt: archived ? now : null,
            lineage: {
              parentThreadId,
              rootThreadId: threadId,
              relationshipToParent: "subagent" as const,
            },
          },
        };
      };
      const child = subagentOf("child", threadId, true);
      const grandchild = subagentOf("grandchild", child.threadId, false);
      const isolated = subagentOf("isolated", threadId, false);
      const isolatedRunId = RunId.make("move-family-isolated-run");
      const isolatedFolder = `${folder}-isolated`;
      // Delegated into a project of its own, so it and its subagents stay there.
      const awayProjectId = ProjectId.make("move-family-away");
      const away = subagentOf("away", threadId, false);
      const awayChild = subagentOf("away-child", away.threadId, false);
      yield* eventSink.write({
        events: [
          child,
          grandchild,
          {
            ...away,
            payload: {
              ...away.payload,
              projectId: awayProjectId,
              lineage: { ...away.payload.lineage, ownProject: true },
            },
          },
          { ...awayChild, payload: { ...awayChild.payload, projectId: awayProjectId } },
        ],
      });
      const { task } = yield* tasks.upsert({
        id: ScheduledTaskId.make("move-family-bound"),
        title: "Bound",
        prompt: "Check in",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: SCRATCH_PROJECT_ID,
        threadId: grandchild.threadId,
        workspaceStrategy: { type: "root" },
        modelSelection,
        runtimeMode: "full-access",
        createdBy: "user",
        creationSource: "web",
      });
      const target = { type: "project", projectId: newProjectId } as const;
      const family = [threadId, child.threadId, grandchild.threadId];
      const assertStayed = Effect.fn(function* (pattern: RegExp) {
        const refused = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.flip);
        assert.match(refused.message, pattern);
        for (const id of family) {
          const shell = yield* shellOf(id);
          assert.equal(shell?.projectId, SCRATCH_PROJECT_ID);
          assert.equal(shell?.worktreePath, folder);
        }
      });

      yield* eventSink.write({
        events: [
          { ...isolated, payload: { ...isolated.payload, worktreePath: isolatedFolder } },
          {
            id: EventId.make("move-family-isolated-run"),
            type: "run.created",
            threadId: isolated.threadId,
            runId: isolatedRunId,
            occurredAt: now,
            payload: {
              id: isolatedRunId,
              threadId: isolated.threadId,
              ordinal: 1,
              providerInstanceId: modelSelection.instanceId,
              modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make("move-family-isolated-message"),
              rootNodeId: null,
              activeAttemptId: null,
              status: "completed",
              requestedAt: now,
              startedAt: now,
              completedAt: now,
              checkpointId: null,
              contextHandoffId: null,
              workspacePreparation: { type: "worktree", baseRef: "main" },
            },
          },
        ],
      });
      yield* assertStayed(/"isolated" is a subagent with its own checkout/);
      assert.equal((yield* shellOf(isolated.threadId))?.worktreePath, isolatedFolder);
      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("move-family-isolated-delete"),
        threadId: isolated.threadId,
      });

      const tracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const release = yield* tracker.holdWorkspace(grandchild.threadId);
      yield* assertStayed(/"grandchild" is still working/);
      yield* release;
      const releaseAway = yield* tracker.holdWorkspace(awayChild.threadId);

      // The threads commit before their schedules, so a retry has to find the ones that followed.
      const moveTasks = vi
        .spyOn(tasks, "moveThreadTasks")
        .mockReturnValueOnce(
          Effect.fail(new ScheduledTaskError({ message: "Task update failed." })),
        );
      yield* Effect.addFinalizer(() => Effect.sync(() => moveTasks.mockRestore()));
      const move = workspace.moveWorkspace({ threadId, target });
      assert.match((yield* Effect.flip(move)).message, /Retry the move/);
      yield* move;
      for (const id of family) {
        const shell = yield* shellOf(id);
        assert.equal(shell?.projectId, newProjectId);
        assert.isNull(shell?.worktreePath);
      }
      yield* releaseAway;
      for (const id of [away.threadId, awayChild.threadId])
        assert.equal((yield* shellOf(id))?.projectId, awayProjectId);
      assert.equal((yield* shellOf(grandchild.threadId))?.lineage.parentThreadId, child.threadId);
      const saved = (yield* tasks.list()).tasks.find((candidate) => candidate.id === task.id);
      assert.equal(saved?.projectId, newProjectId);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["completed", "interrupted"] as const)("repairs after %s capture", (status) =>
    Effect.gen(function* () {
      const workspace = yield* ThreadWorkspaceService.ThreadWorkspaceService;
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const missing = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-repair-missing-",
      });
      const replacement = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-repair-replacement-",
      });
      const prefix = `repair-${status}`;
      const projectId = ProjectId.make(`${prefix}-project`);
      yield* projects.create({
        commandId: CommandId.make(`${prefix}-project-create`),
        projectId,
        title: "Repair",
        workspaceRoot: missing,
      });
      const createThread = (suffix: string) =>
        orchestrator
          .dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${prefix}-${suffix}-create`),
            threadId: ThreadId.make(`${prefix}-${suffix}`),
            projectId,
            title: suffix,
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
          })
          .pipe(Effect.as(ThreadId.make(`${prefix}-${suffix}`)));
      const failed = yield* createThread("failed");
      const idle = yield* createThread("idle");
      const providerSessionId = ProviderSessionId.make(`${prefix}-session`);
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`${prefix}-send`),
        threadId: idle,
        messageId: MessageId.make(`${prefix}-send`),
        text: "Finish this turn.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      if (status === "completed") {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${prefix}-queue`),
          threadId: idle,
          messageId: MessageId.make(`${prefix}-queue`),
          text: "Cancel this follow-up before it starts.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
      }
      const { runs, checkpointScopes } = yield* orchestrator.getThreadProjection(idle);
      const run = runs[0]!;
      const scopeId = checkpointScopes[0]!.id;
      const captureEffectId = `effect:checkpoint.capture:${run.id}`;
      const now = yield* DateTime.now;
      yield* outbox.cancelUnsettled({
        threadId: idle,
        effectTypes: ["provider-turn.start"],
        reason: "provider completion supplied by fixture",
      });
      yield* eventSink.writeWithEffects({
        commandId: CommandId.make(`${prefix}-session-seed`),
        events: [
          {
            id: EventId.make(`${prefix}-run-ended`),
            type: "run.updated",
            threadId: idle,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status, startedAt: now, completedAt: now },
          },
          {
            id: EventId.make(`${prefix}-session-attached`),
            type: "provider-session.attached",
            threadId: idle,
            driver,
            occurredAt: now,
            payload: {
              id: providerSessionId,
              driver,
              providerInstanceId: modelSelection.instanceId,
              status: "ready",
              cwd: missing,
              model: modelSelection.model,
              capabilities: CodexProviderCapabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
          },
        ],
        effects: [
          {
            id: captureEffectId,
            commandId: CommandId.make(`${prefix}-capture`),
            threadId: idle,
            request: { type: "checkpoint.capture", runId: run.id, scopeId },
          },
        ],
      });
      if (status === "completed") {
        const queued = runs.find((candidate) => candidate.status === "queued")!;
        assert.isAbove(queued.ordinal, run.ordinal);
        assert.isNull(queued.startedAt);
        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`${prefix}-cancel`),
          threadId: idle,
          runId: queued.id,
        });
      }
      yield* fileSystem.remove(missing, { recursive: true });

      const target = { type: "project-directory", path: replacement } as const;
      const root = projects.getById(projectId).pipe(Effect.map(Option.getOrThrow));
      const session = orchestrator
        .getThreadProjection(idle)
        .pipe(
          Effect.map(({ providerSessions }) =>
            providerSessions.find(({ id }) => id === providerSessionId),
          ),
        );
      const assertBlocked = Effect.fn(function* (threadId: ThreadId) {
        const result = yield* workspace.moveWorkspace({ threadId, target }).pipe(Effect.result);
        assert.equal((yield* root).workspaceRoot, missing);
        const error = Option.getOrThrow(Result.getFailure(result));
        assert.match(error.message, /saving a checkpoint/);
      });
      yield* assertBlocked(failed);
      yield* assertBlocked(idle);
      assert.equal((yield* session)?.status, "ready");

      if (status === "interrupted") {
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`${prefix}-archive`),
          threadId: idle,
        });
        yield* assertBlocked(failed);
      }
      assert.deepEqual(
        yield* outbox.cancelUnsettled({
          threadId: idle,
          effectTypes: ["checkpoint.capture"],
          reason: "checkpoint capture settled by fixture",
        }),
        [captureEffectId],
      );

      assert.deepEqual(yield* workspace.moveWorkspace({ threadId: failed, target }), {
        projectId,
        cwd: replacement,
      });
      assert.equal((yield* root).workspaceRoot, replacement);
      assert.isUndefined(yield* session);
    }).pipe(Effect.scoped),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("snooze projection", (it) => {
  it.effect("carries snooze, done and title state through the V2 shell projection", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make("runtime-layer-snoozed-project");
      const threadId = ThreadId.make("runtime-layer-snoozed-thread");
      const snoozedUntil = "2099-07-25T09:00:00.000Z";

      yield* projects.create({
        commandId: CommandId.make("runtime-layer-snoozed-project-create"),
        projectId,
        title: "Snoozed shell projection",
        workspaceRoot: "/tmp/runtime-layer-snoozed-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-snoozed-thread-create"),
        threadId,
        projectId,
        title: "New thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("runtime-layer-snoozed-thread-snooze"),
        threadId,
        snoozedUntil,
      });

      const firstProjection = yield* orchestrator.getThreadProjection(threadId);
      const firstSnoozedAt = firstProjection.thread.snoozedAt;
      assert.isNotNull(firstSnoozedAt);

      yield* TestClock.adjust("1 second");
      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("runtime-layer-snoozed-thread-snooze-again"),
        threadId,
        snoozedUntil,
      });

      const shell = yield* orchestrator.getShellSnapshot();
      const thread = shell.threads.find((candidate) => candidate.id === threadId);
      assert.isDefined(thread);
      assert.equal(DateTime.formatIso(thread.snoozedUntil!), snoozedUntil);
      assert.equal(
        DateTime.toEpochMillis(thread.snoozedAt!),
        DateTime.toEpochMillis(firstSnoozedAt!) + 1_000,
      );
      assert.deepEqual(thread.updatedAt, thread.snoozedAt);

      yield* orchestrator.dispatch({
        type: "thread.unsnooze",
        commandId: CommandId.make("runtime-layer-snoozed-thread-wake"),
        threadId,
        reason: "user",
      });
      const projections = yield* ProjectionStore.ProjectionStoreV2.pipe(
        Effect.provide(ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer))),
      );
      const [candidate] = yield* projections.getAutoMarkDoneCandidates(threadId);
      assert.deepEqual(candidate?.lastSnoozeWakeAt, yield* DateTime.now);
      yield* orchestrator.dispatch({
        type: "thread.mark-done",
        commandId: CommandId.make("runtime-layer-snoozed-thread-mark-done"),
        threadId,
      });
      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("runtime-layer-snoozed-thread-snooze-after-wake"),
        threadId,
        snoozedUntil,
      });

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-snoozed-message"),
        threadId,
        messageId: MessageId.make("runtime-layer-snoozed-message"),
        text: "Wake this thread.",
        titleSeed: "Woken thread",
        attachments: [],
        modelSelection,
        dispatchMode: { type: "start_immediately" },
      });

      const awakened = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(awakened.thread.snoozedUntil);
      assert.isNull(awakened.thread.snoozedAt);
      assert.isNull(awakened.thread.doneOverride);
      assert.isNull(awakened.thread.doneAt);
      assert.equal(awakened.thread.title, "Woken thread");
      assert.equal(
        awakened.thread.titleRegeneration?.requestId,
        CommandId.make("runtime-layer-snoozed-message"),
      );
    }),
  );

  it.effect("clears snooze state when marking a snoozed thread done", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("runtime-layer-mark-done-snoozed-thread");
      const snoozedUntil = "2099-07-25T09:00:00.000Z";

      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-mark-done-snoozed-thread-create"),
        threadId,
        projectId: ProjectId.make("runtime-layer-mark-done-snoozed-project"),
        title: "Done snoozed thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("runtime-layer-mark-done-snoozed-thread-snooze"),
        threadId,
        snoozedUntil,
      });
      yield* orchestrator.dispatch({
        type: "thread.mark-done",
        commandId: CommandId.make("runtime-layer-mark-done-snoozed-thread-settle"),
        threadId,
      });

      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(projection.thread.doneOverride, "done");
      assert.isNull(projection.thread.snoozedUntil);
      assert.isNull(projection.thread.snoozedAt);

      const shell = yield* orchestrator.getShellSnapshot();
      const done = shell.threads.find((thread) => thread.id === threadId);
      assert.isDefined(done);
      assert.isNull(done.snoozedUntil);
      assert.isNull(done.snoozedAt);
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("visited projection", (it) => {
  it.effect("carries the visited watermark through the V2 shell projection", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make("runtime-layer-visited-project");
      const threadId = ThreadId.make("runtime-layer-visited-thread");
      const visitedAt = "2026-07-24T01:00:00.000Z";

      yield* projects.create({
        commandId: CommandId.make("runtime-layer-visited-project-create"),
        projectId,
        title: "Visited shell projection",
        workspaceRoot: "/tmp/runtime-layer-visited-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-visited-thread-create"),
        threadId,
        projectId,
        title: "Visited thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const created = yield* orchestrator.getThreadProjection(threadId);
      assert.isNull(created.thread.lastVisitedAt);
      const createdUpdatedAt = created.thread.updatedAt;

      yield* TestClock.adjust("1 second");
      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("runtime-layer-visited-thread-visit"),
        threadId,
        visitedAt,
      });
      const visited = yield* orchestrator.getThreadProjection(threadId);
      assert.isNotNull(visited.thread.lastVisitedAt);
      assert.equal(DateTime.formatIso(visited.thread.lastVisitedAt!), visitedAt);
      assert.deepEqual(visited.thread.updatedAt, createdUpdatedAt);
      const sql = yield* SqlClient.SqlClient;
      const visitPayloadKeys = (commandId: string) =>
        sql<{ readonly payload_json: string }>`
          SELECT payload_json FROM orchestration_events WHERE command_id = ${commandId}
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => Object.keys(JSON.parse(row.payload_json)).toSorted()),
          ),
        );
      // A visit stores read state, not a copy of the thread.
      for (const keys of yield* visitPayloadKeys("runtime-layer-visited-thread-visit")) {
        assert.includeMembers(["lastVisitedAt", "opens", "threadId"], keys);
      }

      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("runtime-layer-visited-thread-visit-stale"),
        threadId,
        visitedAt: "2026-07-24T00:30:00.000Z",
      });
      const afterStaleVisit = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(DateTime.formatIso(afterStaleVisit.thread.lastVisitedAt!), visitedAt);
      // A stale visit with no open changes nothing, so it stores nothing.
      assert.deepEqual(yield* visitPayloadKeys("runtime-layer-visited-thread-visit-stale"), []);

      const shell = yield* orchestrator.getShellSnapshot();
      const thread = shell.threads.find((candidate) => candidate.id === threadId);
      assert.isDefined(thread);
      assert.equal(DateTime.formatIso(thread!.lastVisitedAt!), visitedAt);
      assert.deepEqual(thread!.updatedAt, createdUpdatedAt);

      const markUnread = yield* orchestrator
        .dispatch({
          type: "thread.mark-unread",
          commandId: CommandId.make("runtime-layer-visited-thread-mark-unread"),
          threadId,
        })
        .pipe(Effect.flip);
      assert.instanceOf(markUnread, Orchestrator.OrchestratorDispatchError);

      yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
      ) VALUES (
        'item:visited:unreadable-history', ${threadId}, 1, 'dynamic_tool', 'completed',
        ${visitedAt}, '{broken'
      )`;
      const nextVisitedAt = "2026-07-24T02:00:00.000Z";
      yield* orchestrator.dispatch({
        type: "thread.visit",
        commandId: CommandId.make("runtime-layer-visited-without-history"),
        threadId,
        visitedAt: nextVisitedAt,
      });
      const [watermark] = yield* sql<{ readonly visited_at: string; readonly updated_at: string }>`
        SELECT json_extract(payload_json, '$.lastVisitedAt') AS visited_at, updated_at
        FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
      `;
      assert.equal(watermark!.visited_at, nextVisitedAt);
      assert.equal(watermark!.updated_at, DateTime.formatIso(createdUpdatedAt));
      const invalidVisit = yield* orchestrator
        .dispatch({
          type: "thread.visit",
          commandId: CommandId.make("runtime-layer-visited-invalid-timestamp"),
          threadId,
          visitedAt: "invalid-timestamp",
        })
        .pipe(Effect.flip);
      assert.instanceOf(invalidVisit, Orchestrator.OrchestratorDispatchError);
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("pinned messages", (it) => {
  it.effect("pins messages in conversation order without counting as thread activity", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("runtime-layer-pinned-messages-project");
      const threadId = ThreadId.make("runtime-layer-pinned-messages-thread");

      yield* projects.create({
        commandId: CommandId.make("runtime-layer-pinned-messages-project-create"),
        projectId,
        title: "Pinned messages",
        workspaceRoot: "/tmp/runtime-layer-pinned-messages-project",
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-pinned-messages-thread-create"),
        threadId,
        projectId,
        title: "Pinned messages thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const itemBase = {
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        status: "completed",
        title: null,
        attachments: [],
      };
      const items = [
        {
          ...itemBase,
          id: "item:pin:user",
          ordinal: 1,
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: "message:pin:user",
          inputIntent: "turn_start",
          text: "## Plan\n\nShip pins",
          startedAt: "2026-07-24T01:00:00.000Z",
          completedAt: "2026-07-24T01:00:00.000Z",
          updatedAt: "2026-07-24T01:00:00.000Z",
        },
        {
          ...itemBase,
          id: "item:pin:assistant",
          ordinal: 2,
          type: "assistant_message",
          messageId: "message:pin:assistant",
          text: "\n\n- **Root cause:**   [the cache key](https://example.com) drops the `host`.\nMore",
          streaming: false,
          startedAt: "2026-07-24T01:01:00.000Z",
          completedAt: "2026-07-24T01:02:00.000Z",
          updatedAt: "2026-07-24T01:02:00.000Z",
        },
        {
          ...itemBase,
          id: "item:pin:reasoning",
          ordinal: 3,
          type: "reasoning",
          text: "Thinking",
          streaming: false,
          startedAt: "2026-07-24T01:03:00.000Z",
          completedAt: "2026-07-24T01:03:00.000Z",
          updatedAt: "2026-07-24T01:03:00.000Z",
        },
        {
          ...itemBase,
          id: "item:pin:attachments",
          ordinal: 4,
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          messageId: "message:pin:attachments",
          inputIntent: "turn_start",
          text: `Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`,
          startedAt: "2026-07-24T01:04:00.000Z",
          completedAt: "2026-07-24T01:04:00.000Z",
          updatedAt: "2026-07-24T01:04:00.000Z",
        },
      ];
      const otherThreadId = ThreadId.make("runtime-layer-pinned-messages-other-thread");
      const otherThreadItem = {
        ...items[0]!,
        id: "item:pin:other-thread",
        threadId: otherThreadId,
        messageId: "message:pin:other-thread",
      };
      for (const [rowThreadId, item] of [
        ...items.map((item) => [threadId, item] as const),
        [otherThreadId, otherThreadItem] as const,
      ]) {
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        ) VALUES (
          ${item.id}, ${rowThreadId}, ${item.ordinal}, ${item.type}, 'completed',
          ${item.updatedAt}, ${JSON.stringify(item)}
        )`;
      }
      const createdUpdatedAt = (yield* orchestrator.getThreadProjection(threadId)).thread.updatedAt;

      yield* TestClock.adjust("1 second");
      let pinCount = 0;
      const pin = (itemId: string) =>
        orchestrator.dispatch({
          type: "thread.message.pin",
          commandId: CommandId.make(`runtime-layer-pin:${(pinCount += 1)}`),
          threadId,
          itemId: TurnItemId.make(itemId),
        });
      yield* pin("item:pin:assistant");
      yield* pin("item:pin:user");
      yield* pin("item:pin:user");
      yield* pin("item:pin:attachments");

      const pinned = (yield* orchestrator.getThreadProjection(threadId)).thread;
      assert.deepEqual(pinned.pinnedMessages, [
        {
          itemId: TurnItemId.make("item:pin:user"),
          messageId: MessageId.make("message:pin:user"),
          sourceThreadId: threadId,
          role: "user",
          preview: "Plan",
          sentAt: "2026-07-24T01:00:00.000Z",
        },
        {
          itemId: TurnItemId.make("item:pin:assistant"),
          messageId: MessageId.make("message:pin:assistant"),
          sourceThreadId: threadId,
          role: "assistant",
          preview: "Root cause: the cache key drops the host.",
          sentAt: "2026-07-24T01:01:00.000Z",
        },
        {
          itemId: TurnItemId.make("item:pin:attachments"),
          messageId: MessageId.make("message:pin:attachments"),
          sourceThreadId: threadId,
          role: "user",
          preview: "",
          sentAt: "2026-07-24T01:04:00.000Z",
        },
      ]);
      assert.deepEqual(pinned.updatedAt, createdUpdatedAt);

      const notAMessage = yield* pin("item:pin:reasoning").pipe(Effect.flip);
      assert.instanceOf(notAMessage, Orchestrator.OrchestratorDispatchError);
      const notInThisThread = yield* pin("item:pin:other-thread").pipe(Effect.flip);
      assert.instanceOf(notInThisThread, Orchestrator.OrchestratorDispatchError);

      yield* orchestrator.dispatch({
        type: "thread.message.unpin",
        commandId: CommandId.make("runtime-layer-unpin-user"),
        threadId,
        itemId: TurnItemId.make("item:pin:user"),
      });
      const unpinned = (yield* orchestrator.getThreadProjection(threadId)).thread;
      assert.deepEqual(
        unpinned.pinnedMessages?.map((pinnedMessage) => pinnedMessage.itemId),
        [TurnItemId.make("item:pin:assistant"), TurnItemId.make("item:pin:attachments")],
      );
    }),
  );
});

it.layer(Layer.fresh(layerSharedApplicationDataPlaneTest))("PR link events", (it) => {
  it.effect("keeps a snooze when a PR reopens after the Done sweep", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2.pipe(
        Effect.provide(ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer))),
      );
      const threadId = ThreadId.make("pr-reopens-before-done");
      const key = { host: "github.com", repository: "owner/repository", number: 17 };
      const now = yield* DateTime.now;
      const snoozedUntil = DateTime.formatIso(DateTime.add(now, { days: 1 }));
      const dispatch = orchestrator.dispatch;
      yield* dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-pr-reopens-before-done"),
        threadId,
        projectId: ProjectId.make("project:pr-reopens-before-done"),
        title: "PR follow-up",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* dispatch({
        type: "thread.pull-request.link",
        commandId: CommandId.make("link-pr-before-done"),
        threadId,
        ...key,
        url: "https://github.com/owner/repository/pull/17",
        source: "manual",
      });
      yield* dispatch({
        type: "thread.snooze",
        commandId: CommandId.make("snooze-before-pr-close"),
        threadId,
        snoozedUntil,
      });
      const sync = (state: "open" | "closed", id: string) =>
        Effect.flatMap(DateTime.now, (updatedAt) =>
          dispatch({
            type: "thread.pull-request-link.sync",
            commandId: CommandId.make(id),
            threadId,
            ...key,
            snapshot: {
              state,
              title: "PR follow-up",
              headBranch: "feature",
              baseBranch: "main",
              isDraft: false,
              updatedAt: DateTime.formatIso(updatedAt),
              syncedAt: DateTime.formatIso(updatedAt),
              closedAt: state === "closed" ? DateTime.formatIso(updatedAt) : null,
            },
            stack: null,
          }),
        );
      const doneCommand = (id: string) =>
        Effect.gen(function* () {
          const [candidate] = yield* projections.getAutoMarkDoneCandidates(threadId);
          const doneAt = resolveAutoMarkDoneAt({
            thread: candidate!,
            pullRequest: null,
            nowMs: DateTime.toEpochMillis(yield* DateTime.now),
            autoMarkDoneAfterDays: null,
            autoMarkDoneOnMerge: true,
          });
          assert.isNotNull(doneAt);
          return {
            type: "thread.auto-mark-done",
            commandId: CommandId.make(id),
            threadId,
            snapshotAt: candidate!.updatedAt,
            doneAt: doneAt!,
            pullRequestsAtDecision: candidate!,
          } as const;
        });
      yield* TestClock.adjust("1 second");
      yield* sync("closed", "sync-pr-closed-before-sweep");
      const stale = yield* doneCommand("stale-pr-done");
      yield* TestClock.adjust("1 second");
      yield* sync("open", "sync-pr-reopened-before-commit");
      const rejected = yield* dispatch(stale).pipe(Effect.flip);
      assert.instanceOf(rejected, Orchestrator.OrchestratorDispatchError);
      const parked = (yield* orchestrator.getThreadProjection(threadId)).thread;
      assert.deepEqual(parked.updatedAt, stale.snapshotAt);
      assert.isNull(parked.doneAt);
      assert.equal(DateTime.formatIso(parked.snoozedUntil!), snoozedUntil);

      yield* TestClock.adjust("1 second");
      yield* sync("closed", "sync-pr-still-closed");
      yield* dispatch(yield* doneCommand("current-pr-done"));
      const done = (yield* orchestrator.getThreadProjection(threadId)).thread;
      assert.equal(done.doneOverride, "done");
      assert.isNull(done.snoozedUntil);
    }),
  );

  it.effect("persists only the changed PR link and replays it without losing other links", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const maintenance = yield* ProjectionReplay.ProjectionReplay;
      const sql = yield* SqlClient.SqlClient;
      const threadId = ThreadId.make("compact-pr-sync");
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("compact-pr-create"),
        threadId,
        projectId: ProjectId.make("compact-pr-project"),
        title: "PR sync",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const key = { host: "github.com", repository: "supabitapp/supaterm" };
      const repositoryWebUrl = "https://github.com/supabitapp/supaterm/pull/2";
      for (const number of [1, 2]) {
        yield* orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make(`compact-pr-link-${number}`),
          threadId,
          ...key,
          number,
          url: `https://github.com/supabitapp/supaterm/pull/${number}`,
          source: "manual",
          ...(number === 2 ? { repositoryWebUrl } : {}),
        });
      }
      const watchedLink = {
        url: "https://github.com/supabitapp/supaterm/pull/3",
        repositoryWebUrl: "https://github.com/supabitapp/supaterm/pull/3",
        source: "manual" as const,
      };
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("compact-pr-watch-new"),
        threadId,
        ...key,
        number: 3,
        watching: true,
        link: watchedLink,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("compact-pr-watch-existing"),
        threadId,
        ...key,
        number: 2,
        watching: true,
      });
      const before = yield* orchestrator.getThreadShell(threadId);
      yield* orchestrator.dispatch({
        type: "thread.pull-request-link.sync",
        commandId: CommandId.make("compact-pr-sync"),
        threadId,
        ...key,
        number: 2,
        snapshot: {
          state: "open",
          title: "Updated PR",
          headBranch: "feature/pr",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: "2026-10-13T12:00:00.000Z",
        },
        stack: {
          kind: "native",
          id: "updated",
          number: 2,
          url: "https://github.com/supabitapp/supaterm/pull/2",
          base: "main",
          layers: [],
        },
      });
      const rows = yield* sql<{ event_type: string; payload_json: string }>`
        SELECT event_type, payload_json FROM orchestration_events
        WHERE command_id = ${"compact-pr-sync"}
      `;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.event_type, "thread.pull-request-link-updated");
      const payload = JSON.parse(rows[0]!.payload_json);
      assert.equal(payload.number, 2);
      assert.isUndefined(payload.pullRequests);
      const after = yield* orchestrator.getThreadShell(threadId);
      assert.equal(after?.pullRequests?.length, 3);
      assert.deepEqual(after?.pullRequests?.[0], before?.pullRequests?.[0]);
      assert.deepEqual(after?.pullRequests?.[2], before?.pullRequests?.[2]);
      assert.equal(after?.pullRequests?.[1]?.stack?.id, "updated");
      assert.propertyVal(after?.pullRequests?.[1], "repositoryWebUrl", repositoryWebUrl);
      assert.deepInclude(after?.pullRequests?.[2], watchedLink);
      assert.isTrue((yield* maintenance.rebuild).valid);
      assert.deepEqual(
        (yield* orchestrator.getThreadShell(threadId))?.pullRequests,
        after?.pullRequests,
      );

      // Unlinking any PR leaves a lean tombstone (no snapshot or stack) so discovery does not
      // bring it back.
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("compact-pr-unlink-1"),
        threadId,
        ...key,
        number: 1,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("compact-pr-unlink-2"),
        threadId,
        ...key,
        number: 2,
      });
      const afterUnlink = yield* orchestrator.getThreadShell(threadId);
      const unlinked1 = afterUnlink?.pullRequests?.find((link) => link.number === 1);
      const unlinked2 = afterUnlink?.pullRequests?.find((link) => link.number === 2);
      assert.equal(unlinked1?.source, "stack-dismissed");
      assert.equal(unlinked1?.snapshot, null);
      assert.equal(unlinked1?.stack, null);
      assert.equal(unlinked2?.source, "stack-dismissed");
      assert.equal(unlinked2?.snapshot, null);
      assert.equal(unlinked2?.stack, null);
      assert.isUndefined(unlinked2?.watch);
      assert.isDefined(unlinked2?.endedWatch);
      assert.isTrue((yield* maintenance.rebuild).valid);
    }),
  );

  it.effect("links a dismissed stack layer anew when the user restores it", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("restore-pr-link");
      const key = { host: "github.com", repository: "supabitapp/supaterm", number: 7 };
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("restore-pr-create"),
        threadId,
        projectId: ProjectId.make("restore-pr-project"),
        title: "Restore PR link",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const link = (commandId: string, source: "stack" | "manual") =>
        orchestrator.dispatch({
          type: "thread.pull-request.link",
          commandId: CommandId.make(commandId),
          threadId,
          ...key,
          url: "https://github.com/supabitapp/supaterm/pull/7",
          source,
        });
      const linkOf = Effect.map(orchestrator.getThreadShell(threadId), (shell) =>
        shell?.pullRequests?.find((entry) => entry.number === key.number),
      );
      yield* link("restore-pr-stack", "stack");
      const stacked = yield* linkOf;
      yield* TestClock.adjust("1 hour");
      yield* orchestrator.dispatch({
        type: "thread.pull-request.unlink",
        commandId: CommandId.make("restore-pr-unlink"),
        threadId,
        ...key,
      });
      assert.equal((yield* linkOf)?.source, "stack-dismissed");
      yield* link("restore-pr-manual", "manual");
      const restored = yield* linkOf;
      assert.equal(restored?.source, "manual");
      assert.isAbove(Date.parse(restored!.linkedAt), Date.parse(stacked!.linkedAt));
    }),
  );

  it.effect("records stoppedAt only on PR watches active when thread.stop runs", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("stop-pr-watch");
      const key = { host: "github.com", repository: "supabitapp/supaterm" };
      yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("stop-pr-create"),
        threadId,
        projectId: ProjectId.make("stop-pr-project"),
        title: "Stop PR watch",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      for (const number of [1, 2]) {
        yield* orchestrator.dispatch({
          type: "thread.pull-request.watch",
          commandId: CommandId.make(`stop-pr-watch-${number}`),
          threadId,
          ...key,
          number,
          watching: true,
          link: { url: `https://github.com/supabitapp/supaterm/pull/${number}`, source: "agent" },
        });
      }
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-unwatch-1"),
        threadId,
        ...key,
        number: 1,
        watching: false,
      });
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("stop-pr-stop"),
        threadId,
      });
      const stopped = yield* orchestrator.getThreadShell(threadId);
      const pr1 = stopped?.pullRequests?.find((link) => link.number === 1);
      const pr2 = stopped?.pullRequests?.find((link) => link.number === 2);
      assert.isUndefined(pr1?.watch);
      assert.isUndefined(pr1?.endedWatch?.stoppedAt);
      assert.isUndefined(pr2?.watch);
      assert.isDefined(pr2?.endedWatch?.stoppedAt);

      // Re-watching and explicitly unwatching clears the Stop stamp.
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-rewatch-2"),
        threadId,
        ...key,
        number: 2,
        watching: true,
      });
      yield* orchestrator.dispatch({
        type: "thread.pull-request.watch",
        commandId: CommandId.make("stop-pr-unwatch-2"),
        threadId,
        ...key,
        number: 2,
        watching: false,
      });
      const unwatched = yield* orchestrator.getThreadShell(threadId);
      assert.isUndefined(
        unwatched?.pullRequests?.find((link) => link.number === 2)?.endedWatch?.stoppedAt,
      );
    }),
  );
});

it.layer(layerSharedApplicationDataPlaneTest)("shared application data plane", (it) => {
  it.effect("orders retained project transactions and V2 thread transactions in one source", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("runtime-layer-shared-project");
      const threadId = ThreadId.make("runtime-layer-shared-thread");
      const projectInput = {
        commandId: CommandId.make("runtime-layer-shared-project-create"),
        projectId,
        title: "Shared application source",
        workspaceRoot: "/tmp/runtime-layer-shared-project",
      };

      const created = yield* projects.create(projectInput);
      const retried = yield* projects.create(projectInput);
      assert.deepEqual(retried, created);

      const delivered = yield* Queue.unbounded<ApplicationStoredEvent>();
      yield* applicationEvents.streamApplicationEvents().pipe(
        Stream.take(2),
        Stream.runForEach((event) => Queue.offer(delivered, event)),
        Effect.forkScoped,
      );

      const projectEvent = yield* Queue.take(delivered);
      assert.isTrue("aggregateKind" in projectEvent && projectEvent.aggregateId === projectId);

      const threadResult = yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("runtime-layer-shared-thread-create"),
        threadId,
        projectId,
        title: "Shared thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
      });
      const threadEvent = yield* Queue.take(delivered);

      assert.equal(threadEvent.sequence, threadResult.sequence);
      assert.isAbove(threadEvent.sequence, projectEvent.sequence);
      assert.isTrue("aggregateKind" in projectEvent);
      assert.isTrue("event" in threadEvent);
      assert.equal((yield* projects.getById(projectId))._tag, "Some");

      const retainedReceipts = yield* sql<{
        readonly aggregate_kind: string;
        readonly aggregate_id: string;
      }>`
        SELECT aggregate_kind, aggregate_id
        FROM orchestration_command_receipts
        ORDER BY result_sequence ASC
      `;
      assert.deepEqual(retainedReceipts, [
        { aggregate_kind: "project", aggregate_id: projectId },
        { aggregate_kind: "thread", aggregate_id: threadId },
      ]);
    }),
  );
});

it.layer(layerTest)("usage-limit recovery", (it) => {
  it.effect.each(["interrupted", "usage_limit"] as const)(
    "manually resumes an %s run ahead of its queued message only once",
    (reason) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const events = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make(`manual-resume:${reason}`);
        const projectId = ProjectId.make(`manual-resume:project:${reason}`);
        const now = yield* DateTime.now;
        const createdAt = DateTime.formatIso(now);
        yield* seedProject({
          projectId,
          title: "Resume project",
          workspaceRoot: process.cwd(),
          defaultModelSelection: modelSelection,
          createdAt,
        });
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`manual-resume:create:${reason}`),
          threadId,
          projectId,
          title: "Interrupted thread",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`manual-resume:start:${reason}`),
          threadId,
          messageId: MessageId.make(`manual-resume:start:${reason}`),
          text: "Start work.",
          attachments: [],
          dispatchMode: { type: "defer_start" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`manual-resume:queue:${reason}`),
          threadId,
          messageId: MessageId.make(`manual-resume:queue:${reason}`),
          text: "Follow up.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
        const [source, queued] = (yield* orchestrator.getThreadProjection(threadId)).runs as [
          OrchestrationV2Run,
          OrchestrationV2Run,
        ];
        // A user stop holds the queue as the run ends (thread.turn.interrupt with
        // holdQueue). Without the hold, the terminal-run worker may start the
        // queued run before the resume below, depending on fiber scheduling.
        yield* events.write({
          events: [
            {
              id: EventId.make(`manual-resume:hold:${reason}`),
              type: "run.updated",
              threadId,
              occurredAt: now,
              payload: { ...queued, queueHeld: true },
            },
            {
              id: EventId.make(`manual-resume:stop:${reason}`),
              type: "run.updated",
              threadId,
              occurredAt: now,
              payload: {
                ...source,
                status: reason === "interrupted" ? "interrupted" : "failed",
                completedAt: now,
              },
            },
          ],
        });
        let scheduledResume: ReturnType<typeof limitRecoveryCommand> = null;
        if (reason === "usage_limit") {
          const resetAt = DateTime.formatIso(DateTime.add(now, { minutes: 1 }));
          yield* events.write({
            events: [
              {
                id: EventId.make(`manual-resume:error:${reason}`),
                type: "turn-item.updated",
                threadId,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`manual-resume:error:${reason}`),
                  type: "error",
                  threadId,
                  runId: source.id,
                  nodeId: source.rootNodeId,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 2,
                  status: "failed",
                  title: "Usage limit reached",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  failure: {
                    class: "usage_limit",
                    message: "Plan limit reached.",
                    code: "usageLimitExceeded",
                    retryable: null,
                    resetAt,
                  },
                },
              },
            ],
          });
          const shell = (yield* orchestrator.getShellSnapshot()).threads.find(
            (thread) => thread.id === threadId,
          )!;
          yield* orchestrator.dispatch(
            limitRecoveryCommand(shell, true, DateTime.toEpochMillis(now))!,
          );
          const armed = (yield* orchestrator.getShellSnapshot()).threads.find(
            (thread) => thread.id === threadId,
          )!;
          scheduledResume = limitRecoveryCommand(armed, true, Date.parse(resetAt));
          assert.isNotNull(scheduledResume);
        }
        const resume = (suffix: string) => ({
          type: "message.dispatch" as const,
          commandId: CommandId.make(`manual-resume:${suffix}:${reason}`),
          threadId,
          messageId: MessageId.make(`manual-resume:${suffix}:${reason}`),
          manualContinuationOfRunId: source.id,
          text: "Continue where you left off.",
          attachments: [],
          dispatchMode: { type: "start_immediately" as const },
          createdBy: "user" as const,
          creationSource: "web" as const,
        });
        yield* orchestrator.dispatch(resume("first"));
        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(after.runs, 3);
        assert.equal(after.runs[1]?.status, "queued");
        assert.equal(after.runs[2]?.status, "starting");
        assert.equal(after.runs[2]?.manualContinuationOfRunId, source.id);
        const resumeMessage = after.messages.find(
          (message) => message.id === resume("first").messageId,
        );
        assert.equal(resumeMessage?.text, "");
        assert.equal(resumeMessage?.notification?.summary, "Resumed thread");
        assert.isFalse(
          after.turnItems.some(
            (item) => item.runId === after.runs[2]?.id && item.type === "user_message",
          ),
        );
        assert.equal(
          (yield* orchestrator.dispatch(resume("second")).pipe(Effect.exit))._tag,
          "Failure",
        );
        if (scheduledResume !== null) {
          yield* TestClock.adjust("1 minute");
          yield* orchestrator.dispatch(scheduledResume);
        }
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 3);
      }),
  );

  // Older servers stored a recovery without `explicitResume`.
  const writeLegacyRecovery = Effect.fn("runtimeLayerTest.writeLegacyRecovery")(function* (
    threadId: ThreadId,
    lineage?: OrchestrationV2ThreadProjection["thread"]["lineage"],
  ) {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const events = yield* EventSink.EventSinkV2;
    const { thread } = yield* orchestrator.getThreadProjection(threadId);
    const { explicitResume: _, ...limitRecovery } = thread.limitRecovery!;
    assert.match(limitRecovery.requestId!, /^limit-arm:/);
    yield* events.write({
      events: [
        {
          id: EventId.make(`usage-limit:legacy:${threadId}`),
          type: "thread.metadata-updated",
          threadId,
          occurredAt: yield* DateTime.now,
          payload: { ...thread, limitRecovery, ...(lineage && { lineage }) },
        },
      ],
    });
  });

  const failRun = Effect.fn("runtimeLayerTest.failRun")(function* (
    run: OrchestrationV2Run,
    resetAt: string | null,
  ) {
    const { threadId } = run;
    const events = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    yield* events.write({
      events: [
        {
          id: EventId.make(`usage-limit:run:${run.id}`),
          type: "run.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: { ...run, status: "failed", startedAt: now, completedAt: now },
        },
        {
          id: EventId.make(`usage-limit:error:${run.id}`),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`usage-limit:error:${run.id}`),
            type: "error",
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "failed",
            title: "Usage limit reached",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            failure: {
              class: "usage_limit",
              message: "Plan limit reached.",
              code: "usageLimitExceeded",
              retryable: null,
              resetAt,
            },
          },
        },
      ],
    });
  });

  it.effect.each([
    "resume",
    "failed-read",
    "resume-started",
    "resume-untagged",
    "queued-resume",
    "cancel",
    "rearm",
    "snooze-race",
    "new-message",
    "archive",
    "mark-done",
    "replacement",
    "manual-snooze",
    "manual-snooze-after-recovery",
    "invalid-snooze",
    "snooze-only",
    "snooze-resume",
    "done",
    "cancel-resume-keep-snooze",
    "wake-preserve-resume",
    "independent-patches",
    "expired-snooze",
    "wake",
    "stop",
    "stop-before-arm",
    "auto-mark-done",
    "auto-mark-done-disabled",
    "stop-before-arm-mismatched-recovery",
    "parent-done",
    "parent-archived",
    "parent-reopened",
    "parent-done-explicit-resume",
    "workflow-step",
  ] as const)("guards a scheduled usage-limit continuation against %s", (scenario) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const events = yield* EventSink.EventSinkV2;
      const threadId = ThreadId.make(`recovery:${scenario}`);
      const projectId = ProjectId.make(`recovery:project:${scenario}`);
      yield* seedProject({
        projectId,
        title: "Recovery project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`recovery:create:${scenario}`),
        threadId,
        projectId,
        title: "Limited thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`recovery:message:${scenario}`),
        threadId,
        messageId: MessageId.make(`recovery:message:${scenario}`),
        text: "Work on this.",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      if (scenario === "queued-resume") {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`recovery:queued:${scenario}`),
          threadId,
          messageId: MessageId.make(`recovery:queued:${scenario}`),
          text: "Run after recovery.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
      }
      const projection = yield* orchestrator.getThreadProjection(threadId);
      const run = projection.runs[0]!;
      const now = yield* DateTime.now;
      const resetAt =
        scenario === "invalid-snooze"
          ? "not-a-date"
          : DateTime.formatIso(DateTime.add(now, { minutes: 1 })).replace(
              "Z",
              scenario === "wake" ? "+00:00" : "Z",
            );
      yield* events.write({
        commandId: CommandId.make(`recovery:failure:${scenario}`),
        events: [
          {
            id: EventId.make(`recovery:run:${scenario}`),
            type: "run.updated",
            threadId,
            occurredAt: now,
            payload: { ...run, status: "failed", completedAt: now },
          },
          {
            id: EventId.make(`recovery:error:${scenario}`),
            type: "turn-item.updated",
            threadId,
            occurredAt: now,
            payload: {
              id: TurnItemId.make(`recovery:error:${scenario}`),
              type: "error",
              threadId,
              runId: run.id,
              nodeId: run.rootNodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              status: "failed",
              title: "Usage limit reached",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              failure: {
                class: "usage_limit",
                message: "Plan limit reached.",
                code: "usageLimitExceeded",
                retryable: null,
                resetAt,
              },
            },
          },
        ],
      });
      if (scenario === "queued-resume") {
        const queuedRun = projection.runs[1]!;
        yield* events.write({
          events: [
            {
              id: EventId.make("recovery:held:queued-resume"),
              type: "run.updated",
              threadId,
              runId: queuedRun.id,
              occurredAt: now,
              payload: { ...queuedRun, queueHeld: true },
            },
          ],
        });
        const resumeHeldQueue = yield* orchestrator
          .dispatch({
            type: "queue.resume",
            commandId: CommandId.make("recovery:resume-held:queued-resume"),
            threadId,
          })
          .pipe(Effect.exit);
        assert.equal(resumeHeldQueue._tag, "Failure");
        assert.isTrue((yield* orchestrator.getThreadProjection(threadId)).runs[1]?.queueHeld);
      }
      const parentThreadId = ThreadId.make(`recovery:parent:${scenario}`);
      const checkAutoMarkDone =
        scenario === "auto-mark-done" || scenario === "auto-mark-done-disabled";
      const changeParent = scenario.startsWith("parent-");
      if (checkAutoMarkDone || changeParent) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`recovery:create-parent:${scenario}`),
          threadId: parentThreadId,
          projectId,
          title: "Delegating parent",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        yield* events.write({
          events: [
            {
              id: EventId.make(`recovery:lineage:${scenario}`),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: {
                ...projection.thread,
                lineage: {
                  parentThreadId,
                  rootThreadId: parentThreadId,
                  relationshipToParent: "subagent",
                },
              },
            },
          ],
        });
      }
      if (checkAutoMarkDone) {
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ autoResumeLimitedThreads: scenario === "auto-mark-done" });
        yield* Effect.addFinalizer(() =>
          settings.updateSettings({ autoResumeLimitedThreads: false }).pipe(Effect.ignore),
        );
        const result = yield* orchestrator
          .dispatch({
            type: "thread.auto-mark-done",
            commandId: CommandId.make(`recovery:settle-before-arm:${scenario}`),
            threadId,
            snapshotAt: now,
          })
          .pipe(Effect.exit);
        assert.equal(result._tag, scenario === "auto-mark-done" ? "Failure" : "Success");
        const current = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.equal(current.doneOverride, scenario === "auto-mark-done" ? null : "done");
        if (scenario === "auto-mark-done-disabled") return;
      }
      const explicitResume = scenario === "parent-done-explicit-resume";
      const shell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      )!;
      assert.isNull(limitRecoveryCommand(shell, false, DateTime.toEpochMillis(now)));
      if (scenario === "invalid-snooze") {
        const result = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("recovery:invalid-snooze"),
            threadId,
            limitRecovery: { runId: run.id, resetAt, snooze: true },
          })
          .pipe(Effect.exit);
        assert.equal(result._tag, "Failure");
        const current = yield* orchestrator.getThreadProjection(threadId);
        assert.isNull(current.thread.limitRecovery ?? null);
        assert.isNull(current.thread.snoozedUntil);
        return;
      }
      if (scenario === "done") {
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:arm-before-settle:done"),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: true, snooze: true },
        });
        yield* orchestrator.dispatch({
          type: "thread.mark-done",
          commandId: CommandId.make("recovery:settle:done"),
          threadId,
        });
        const error = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("recovery:arm:done"),
            threadId,
            limitRecovery: { runId: run.id, resetAt, autoResume: true },
          })
          .pipe(Effect.flip);
        assert(error._tag === "OrchestratorDispatchError");
        assert.equal(error.cause, "The thread is done. Reopen it to resume at the reset.");
        assert.deepInclude(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery,
          {
            runId: run.id,
            autoResume: false,
            snooze: false,
          },
        );
        return;
      }
      const snooze = [
        "snooze-only",
        "manual-snooze-after-recovery",
        "snooze-resume",
        "wake",
        "cancel-resume-keep-snooze",
        "wake-preserve-resume",
      ].includes(scenario);
      const autoResume = scenario !== "snooze-only" && scenario !== "wake";
      const arm = limitRecoveryCommand(shell, autoResume, DateTime.toEpochMillis(now), snooze);
      assert(arm?.type === "thread.metadata.update" && arm.limitRecovery != null);
      const automaticArm = {
        commandId: arm.commandId,
        threadId,
        limitRecovery: arm.limitRecovery,
      };
      if (scenario === "workflow-step") {
        const current = (yield* orchestrator.getThreadProjection(threadId)).thread;
        yield* events.write({
          events: [
            {
              id: EventId.make("recovery:lineage:workflow-step"),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: { ...current, lineage: { ...current.lineage, workflowStep: true } },
            },
          ],
        });
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        assert.isTrue(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery == null,
        );
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sweep = (at: DateTime.Utc) =>
          Effect.gen(function* () {
            const [candidate] = yield* projections.getLimitRecoveryCandidates({
              threadId,
              now: at,
              autoResume: true,
              snooze: true,
            });
            const command =
              candidate && limitRecoveryCommand(candidate, true, DateTime.toEpochMillis(at), true);
            if (command?.type === "thread.metadata.update" && command.limitRecovery) {
              yield* orchestrator.autoArmLimitRecovery({
                ...command,
                limitRecovery: command.limitRecovery,
              });
            }
            return command?.type;
          });
        // An older server armed the step by itself; clients must stop promising that resume.
        yield* events.write({
          events: [
            {
              id: EventId.make("recovery:legacy-arm:workflow-step"),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: {
                ...(yield* orchestrator.getThreadProjection(threadId)).thread,
                limitRecovery: {
                  runId: run.id,
                  resetAt,
                  autoResume: true,
                  snooze: false,
                  requestId: arm.commandId,
                },
              },
            },
          ],
        });
        assert.equal(yield* sweep(now), "thread.metadata.update");
        const retired = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.isFalse(retired.limitRecovery?.autoResume);
        assert.isUndefined(yield* sweep(now));
        // Snooze until limits reset still applies, and the reset starts nothing.
        yield* events.write({
          events: [
            {
              id: EventId.make("recovery:clear-arm:workflow-step"),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: now,
              payload: { ...retired, limitRecovery: null },
            },
          ],
        });
        assert.equal(yield* sweep(now), "thread.metadata.update");
        const snoozed = (yield* orchestrator.getThreadProjection(threadId)).thread;
        assert.equal(snoozed.snoozedUntil && DateTime.formatIso(snoozed.snoozedUntil), resetAt);
        assert.isFalse(snoozed.limitRecovery?.autoResume);
        assert.isUndefined(yield* sweep(DateTime.add(now, { minutes: 2 })));
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:explicit:workflow-step"),
          threadId,
          limitRecovery: automaticArm.limitRecovery,
        });
        assert.equal(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.explicitResume,
          true,
        );
        return;
      }
      const stopBeforeArm =
        scenario === "stop-before-arm" || scenario === "stop-before-arm-mismatched-recovery";
      if (stopBeforeArm) {
        if (scenario === "stop-before-arm-mismatched-recovery") {
          const current = yield* orchestrator.getThreadProjection(threadId);
          yield* events.write({
            events: [
              {
                id: EventId.make(`recovery:older-window:${scenario}`),
                type: "thread.metadata-updated",
                threadId,
                occurredAt: now,
                payload: {
                  ...current.thread,
                  limitRecovery: {
                    runId: run.id,
                    resetAt: DateTime.formatIso(DateTime.add(now, { minutes: 2 })),
                    autoResume: true,
                    snooze: false,
                  },
                },
              },
            ],
          });
        }
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(`recovery:stop:${scenario}`),
          threadId,
        });
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        assert.isUndefined(
          (yield* projections.getLimitRecoveryCandidates({
            now,
            autoResume: true,
            snooze: false,
          })).find((row) => row.id === threadId),
        );
        const stoppedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        assert.isNull(limitRecoveryCommand(stoppedShell, true, DateTime.toEpochMillis(now)));
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        assert.deepEqual((yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery, {
          runId: run.id,
          resetAt,
          autoResume: false,
          snooze: false,
          requestId: CommandId.make(`recovery:stop:${scenario}`),
        });
      }
      const armCommand = stopBeforeArm
        ? { ...arm, commandId: CommandId.make(`recovery:explicit-rearm:${scenario}`) }
        : arm;
      if (stopBeforeArm) yield* orchestrator.dispatch(armCommand);
      else yield* orchestrator.autoArmLimitRecovery(automaticArm);
      if (changeParent) {
        if (scenario === "parent-done") yield* writeLegacyRecovery(threadId);
        if (explicitResume) {
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make(`recovery:explicit:${scenario}`),
            threadId,
            limitRecovery: { runId: run.id, resetAt, autoResume: true },
          });
        }
        if (scenario === "parent-archived") {
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make(`recovery:snooze:${scenario}`),
            threadId,
            limitRecovery: { runId: run.id, resetAt, snooze: true },
          });
        }
        yield* orchestrator.dispatch({
          type: scenario === "parent-archived" ? "thread.archive" : "thread.mark-done",
          commandId: CommandId.make(`recovery:end-parent:${scenario}`),
          threadId: parentThreadId,
        });
        if (scenario === "parent-reopened") {
          yield* orchestrator.dispatch({
            type: "thread.reopen",
            commandId: CommandId.make(`recovery:reopen-parent:${scenario}`),
            threadId: parentThreadId,
            reason: "user",
          });
        }
      }
      let armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      )!;
      if (!changeParent) {
        assert.deepEqual(armedShell.limitRecovery, {
          runId: run.id,
          resetAt,
          autoResume,
          explicitResume: stopBeforeArm,
          snooze,
          requestId: armCommand.commandId,
        });
      }
      if (checkAutoMarkDone) {
        assert.equal(DateTime.toEpochMillis(armedShell.updatedAt), DateTime.toEpochMillis(now));
        const error = yield* orchestrator
          .dispatch({
            type: "thread.auto-mark-done",
            commandId: CommandId.make(`recovery:settle-after-arm:${scenario}`),
            threadId,
            snapshotAt: now,
          })
          .pipe(Effect.flip);
        assert(error._tag === "OrchestratorDispatchError");
        assert.equal(error.cause, "The delegated thread is waiting for usage-limit recovery.");
        assert.isTrue(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.autoResume,
        );
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:clear:${scenario}`),
          threadId,
          limitRecovery: null,
        });
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        const restored = (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery;
        assert.deepInclude(restored, { runId: run.id, autoResume: true });
        assert.notEqual(restored?.requestId, arm.commandId);
        yield* orchestrator.autoArmLimitRecovery(automaticArm);
        assert.equal(
          (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.requestId,
          restored?.requestId,
        );
        armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
      }
      if (snooze)
        assert.equal(DateTime.toEpochMillis(armedShell.snoozedUntil!), Date.parse(resetAt));
      if (scenario === "cancel-resume-keep-snooze" || scenario === "wake-preserve-resume") {
        yield* TestClock.adjust("10 seconds");
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:independent-choice:${scenario}`),
          threadId,
          limitRecovery: {
            runId: run.id,
            resetAt,
            autoResume: scenario === "wake-preserve-resume",
            snooze: scenario === "cancel-resume-keep-snooze",
          },
        });
        armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        if (scenario === "cancel-resume-keep-snooze") {
          assert.equal(DateTime.toEpochMillis(armedShell.snoozedUntil!), Date.parse(resetAt));
          assert.equal(
            DateTime.toEpochMillis(armedShell.snoozedAt!),
            DateTime.toEpochMillis(armedShell.updatedAt),
          );
          assert.isFalse(armedShell.limitRecovery!.autoResume);
        } else {
          assert.isNull(armedShell.snoozedUntil);
          assert.isNull(armedShell.snoozedAt);
          assert.isTrue(armedShell.limitRecovery!.autoResume);
        }
      }
      if (scenario === "independent-patches") {
        yield* TestClock.adjust("10 seconds");
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:patch-snooze"),
          threadId,
          limitRecovery: { runId: run.id, resetAt, snooze: true },
        });
        let current = yield* orchestrator.getThreadProjection(threadId);
        assert.isTrue(current.thread.limitRecovery!.autoResume);
        assert.isTrue(current.thread.limitRecovery!.snooze);
        yield* TestClock.adjust("10 seconds");
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:patch-cancel-resume"),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: false },
        });
        current = yield* orchestrator.getThreadProjection(threadId);
        assert.isFalse(current.thread.limitRecovery!.autoResume);
        assert.isTrue(current.thread.limitRecovery!.snooze);
        assert.equal(DateTime.toEpochMillis(current.thread.snoozedUntil!), Date.parse(resetAt));
        assert.equal(
          DateTime.toEpochMillis(current.thread.snoozedAt!),
          DateTime.toEpochMillis(current.thread.updatedAt),
        );
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:patch-resume"),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: true },
        });
        armedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        assert.isTrue(armedShell.limitRecovery!.autoResume);
        assert.isTrue(armedShell.limitRecovery!.snooze);
      }
      if (scenario === "manual-snooze" || scenario === "manual-snooze-after-recovery") {
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make(`recovery:manual-snooze:${scenario}`),
          threadId,
          snoozedUntil: resetAt,
        });
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:manual-cancel:${scenario}`),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: false, snooze: false },
        });
        assert.equal(
          DateTime.toEpochMillis(
            (yield* orchestrator.getThreadProjection(threadId)).thread.snoozedUntil!,
          ),
          Date.parse(resetAt),
        );
        yield* orchestrator.dispatch({
          type: "thread.unsnooze",
          commandId: CommandId.make(`recovery:manual-wake:${scenario}`),
          threadId,
          reason: "user",
        });
        assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.snoozedUntil);
      }
      if (scenario === "wake") {
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:wake:${scenario}`),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: false, snooze: false },
        });
        assert.isNull((yield* orchestrator.getThreadProjection(threadId)).thread.snoozedUntil);
      }
      assert.isNull(limitRecoveryCommand(armedShell, true, DateTime.toEpochMillis(now)));
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`recovery:early:${scenario}`),
        messageId: MessageId.make(`recovery:early:${scenario}`),
        threadId,
        usageLimitContinuationOfRunId: run.id,
        text: "Continue where you left off.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "server",
      });
      assert.lengthOf(
        (yield* orchestrator.getThreadProjection(threadId)).runs,
        scenario === "queued-resume" ? 2 : 1,
      );
      yield* TestClock.adjust("1 minute");
      const resume = limitRecoveryCommand(
        armedShell,
        true,
        DateTime.toEpochMillis(yield* DateTime.now),
      );
      if (autoResume && scenario !== "cancel-resume-keep-snooze") assert.isNotNull(resume);
      else assert.isNull(resume);
      if (scenario === "snooze-race") {
        const wakeAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes: 1 }));
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make("recovery:raced-snooze"),
          threadId,
          snoozedUntil: wakeAt,
        });
        yield* orchestrator.dispatch(resume!);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
        yield* TestClock.adjust("1 minute");
        const current = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        const freshResume = limitRecoveryCommand(
          current,
          true,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        assert.isNotNull(freshResume);
        assert.notEqual(freshResume!.commandId, resume!.commandId);
        yield* orchestrator.dispatch(freshResume!);
        yield* orchestrator.dispatch(freshResume!);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 2);
      }
      if (scenario === "expired-snooze") {
        const staleSnooze = yield* orchestrator
          .dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("recovery:expired-snooze"),
            threadId,
            limitRecovery: { runId: run.id, resetAt, snooze: true },
          })
          .pipe(Effect.exit);
        assert.equal(staleSnooze._tag, "Failure");
        const current = yield* orchestrator.getThreadProjection(threadId);
        assert.isNull(current.thread.snoozedUntil);
        assert.isFalse(current.thread.limitRecovery!.snooze);
        assert.isTrue(current.thread.limitRecovery!.autoResume);
      }

      if (scenario === "cancel" || scenario === "rearm")
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:cancel:${scenario}`),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: false },
        });
      if (scenario === "archive")
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`recovery:archive:${scenario}`),
          threadId,
        });
      if (scenario === "new-message")
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`recovery:new-message:${scenario}`),
          threadId,
          messageId: MessageId.make(`recovery:new-message:${scenario}`),
          text: "I will continue manually.",
          attachments: [],
          dispatchMode: { type: "defer_start" },
          createdBy: "user",
          creationSource: "web",
        });
      if (scenario === "mark-done")
        yield* orchestrator.dispatch({
          type: "thread.mark-done",
          commandId: CommandId.make(`recovery:settle:${scenario}`),
          threadId,
        });
      if (scenario === "stop") {
        yield* orchestrator.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(`recovery:stop:${scenario}`),
          threadId,
        });
        const stoppedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        assert.deepInclude(stoppedShell.limitRecovery, { runId: run.id, autoResume: false });
      }
      if (scenario === "replacement") {
        const current = yield* orchestrator.getThreadProjection(threadId);
        const error = current.turnItems.find((item) => item.type === "error")!;
        if (error.type !== "error") throw new Error("Expected provider error");
        yield* events.write({
          commandId: CommandId.make(`recovery:replacement:${scenario}`),
          events: [
            {
              id: EventId.make(`recovery:replacement:${scenario}`),
              type: "turn-item.updated",
              threadId,
              occurredAt: yield* DateTime.now,
              payload: {
                ...error,
                failure: {
                  ...error.failure,
                  class: "provider_error",
                  message: "A replacement failure.",
                },
              },
            },
          ],
        });
      }
      if (scenario === "rearm") {
        yield* orchestrator.dispatch(resume!);
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`recovery:rearm:${scenario}`),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: true },
        });
        yield* orchestrator.dispatch(resume!);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
        const rearmedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        const freshResume = limitRecoveryCommand(
          rearmedShell,
          true,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        assert.isNotNull(freshResume);
        assert.notEqual(freshResume!.commandId, resume!.commandId);
        yield* orchestrator.dispatch(freshResume!);
        yield* orchestrator.dispatch(freshResume!);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 2);
      }
      if (scenario === "failed-read") {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE projection_projects SET scripts_json = '{}' WHERE project_id = ${projectId}`;
        yield* orchestrator.dispatch(resume!).pipe(Effect.flip);
        yield* sql`UPDATE projection_projects SET scripts_json = '[]' WHERE project_id = ${projectId}`;
      }
      const before = yield* orchestrator.getThreadProjection(threadId);
      if (resume !== null) {
        yield* orchestrator.dispatch(resume);
        yield* orchestrator.dispatch(resume);
      }
      const after = yield* orchestrator.getThreadProjection(threadId);
      if (
        scenario === "resume" ||
        scenario === "resume-started" ||
        scenario === "resume-untagged"
      ) {
        assert.deepInclude(after.messages.at(-1), {
          text: "Continue where you left off.",
          createdBy: "agent",
          creationSource: "server",
        });
        const continuation = after.runs.at(-1)!;
        assert.equal(continuation.status, "starting");
        if (scenario === "resume-started") {
          const startedAt = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make("recovery:continuation-started:resume-started"),
                type: "run.updated",
                threadId,
                runId: continuation.id,
                occurredAt: startedAt,
                payload: { ...continuation, status: "running", startedAt },
              },
              {
                id: EventId.make("recovery:continuation-accepted:resume-started"),
                type: "provider-turn.updated",
                threadId,
                runId: continuation.id,
                occurredAt: startedAt,
                payload: {
                  id: ProviderTurnId.make("recovery:continuation-turn:resume-started"),
                  providerThreadId: continuation.providerThreadId!,
                  nodeId: continuation.rootNodeId!,
                  runAttemptId: continuation.activeAttemptId,
                  nativeTurnRef: null,
                  ordinal: 1,
                  status: "running",
                  startedAt,
                  completedAt: null,
                },
              },
            ],
          });
        }
        if (scenario === "resume-untagged") {
          // A server older than the run tag stored the resume run without it.
          const { usageLimitContinuationOfRunId: _, ...untagged } = continuation;
          yield* events.write({
            events: [
              {
                id: EventId.make("recovery:continuation-untagged"),
                type: "run.updated",
                threadId,
                runId: continuation.id,
                occurredAt: yield* DateTime.now,
                payload: untagged,
              },
            ],
          });
        }
        yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).reconcile(
          "startup",
        );
        const restartedShell = (yield* orchestrator.getShellSnapshot()).threads.find(
          (thread) => thread.id === threadId,
        )!;
        const retry = limitRecoveryCommand(
          restartedShell,
          true,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        if (scenario === "resume-started") assert.isNull(retry);
        else assert(retry?.type === "message.dispatch");
        if (scenario === "resume") {
          assert.notEqual(retry!.commandId, resume!.commandId);
        } else {
          assert.equal(
            restartedShell.limitRecovery?.requestId,
            after.thread.limitRecovery?.requestId,
          );
        }
        if (retry !== null) {
          yield* orchestrator.dispatch(retry);
          yield* orchestrator.dispatch(retry);
        }
        const resumed = yield* orchestrator.getThreadProjection(threadId);
        const visible = createOrchestrationV2TurnItemVisibility({
          runs: resumed.runs,
          attempts: resumed.attempts,
          items: resumed.turnItems,
        });
        assert.deepEqual(
          resumed.turnItems.flatMap((item) =>
            item.type === "user_message" && visible(item) ? [item.runId] : [],
          ),
          [run.id, resumed.runs.at(-1)!.id],
        );
        assert.deepEqual(
          resumed.turnItems.flatMap((item) =>
            item.type === "system_notice" && item.title === "Server restarted" ? [item.runId] : [],
          ),
          scenario === "resume" ? [] : [continuation.id],
        );
        assert.deepEqual(
          resumed.runs.map((row) => row.status),
          scenario === "resume" ? ["failed", "cancelled", "starting"] : ["failed", "cancelled"],
        );
      }
      assert.lengthOf(
        after.runs,
        before.runs.length +
          (scenario === "resume" ||
          scenario === "failed-read" ||
          scenario === "resume-started" ||
          scenario === "resume-untagged" ||
          scenario === "auto-mark-done" ||
          scenario === "parent-reopened" ||
          explicitResume ||
          stopBeforeArm ||
          scenario === "queued-resume" ||
          scenario === "snooze-resume" ||
          scenario === "wake-preserve-resume" ||
          scenario === "independent-patches" ||
          scenario === "expired-snooze"
            ? 1
            : 0),
      );
      assert.lengthOf(
        after.messages,
        before.messages.length +
          (scenario === "resume" ||
          scenario === "failed-read" ||
          scenario === "resume-started" ||
          scenario === "resume-untagged" ||
          scenario === "auto-mark-done" ||
          scenario === "parent-reopened" ||
          explicitResume ||
          stopBeforeArm ||
          scenario === "queued-resume" ||
          scenario === "snooze-resume" ||
          scenario === "wake-preserve-resume" ||
          scenario === "independent-patches" ||
          scenario === "expired-snooze"
            ? 1
            : 0),
      );
      if (changeParent && scenario !== "parent-reopened" && !explicitResume) {
        assert.isFalse(after.thread.limitRecovery?.autoResume);
      }
      if (scenario === "stop") {
        assert.deepInclude(after.thread.limitRecovery, { runId: run.id, autoResume: false });
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sweep = { now: yield* DateTime.now, autoResume: true, snooze: false };
        assert.isUndefined(
          (yield* projections.getLimitRecoveryCandidates(sweep)).find((row) => row.id === threadId),
        );
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("recovery:rearm-after-stop"),
          threadId,
          limitRecovery: { runId: run.id, resetAt, autoResume: true },
        });
        const rearmed = (yield* projections.getLimitRecoveryCandidates(sweep)).find(
          (row) => row.id === threadId,
        )!;
        assert.isDefined(rearmed);
        const freshResume = limitRecoveryCommand(rearmed, true, DateTime.toEpochMillis(sweep.now));
        assert.isNotNull(freshResume);
        yield* orchestrator.dispatch(freshResume!);
        assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 2);
      }
      if (scenario === "queued-resume") {
        const held = after.runs[1]!;
        assert.equal(held.status, "queued");
        assert.isTrue(held.queueHeld);
        const continuation = after.runs[2]!;
        const completedAt = yield* DateTime.now;
        yield* events.write({
          events: [
            {
              id: EventId.make("recovery:continuation-completed:queued-resume"),
              type: "run.updated",
              threadId,
              runId: continuation.id,
              occurredAt: completedAt,
              payload: { ...continuation, status: "completed", completedAt },
            },
          ],
        });
        yield* orchestrator.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("recovery:resume-held-after-limit:queued-resume"),
          threadId,
        });
        const resumed = yield* orchestrator.getThreadProjection(threadId);

        assert.deepEqual(
          resumed.runs.map((run) => run.id),
          [run.id, continuation.id, held.id],
        );
        assert.equal(resumed.runs[2]?.status, "starting");
        assert.isFalse(resumed.runs[2]?.queueHeld);
      }
      if (explicitResume) {
        // The choice covers one limit: with the defaults off, a new reset waits for the user.
        yield* orchestrator.dispatch({
          type: "thread.reopen",
          commandId: CommandId.make(`recovery:reopen-parent:${scenario}`),
          threadId: parentThreadId,
          reason: "user",
        });
        const limitedAt = yield* DateTime.now;
        const nextReset = DateTime.formatIso(DateTime.add(limitedAt, { hours: 5 }));
        yield* failRun(after.runs.at(-1)!, nextReset);
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        assert.isEmpty(
          yield* projections.getLimitRecoveryCandidates({
            threadId,
            now: limitedAt,
            autoResume: false,
            snooze: false,
          }),
        );
      }
    }),
  );

  it.effect.each([
    { name: "no-reset", key: "none", reset: "none", autoResume: true, manualSnooze: false },
    {
      name: "expired-reset",
      key: "expired",
      reset: "expired",
      autoResume: true,
      manualSnooze: false,
    },
    // Global auto-resume off: the per-thread resume of the first limit carries over.
    {
      name: "no-reset under a per-thread resume",
      key: "thread",
      reset: "none",
      autoResume: false,
      manualSnooze: false,
    },
    {
      name: "no-reset under an explicit workflow step resume",
      key: "workflow",
      reset: "none",
      autoResume: false,
      manualSnooze: false,
    },
    // An older server armed these by itself, so the parent and the workflow decide.
    {
      name: "no-reset under an older automatic delegate resume",
      key: "automatic-delegate",
      reset: "none",
      autoResume: true,
      manualSnooze: false,
    },
    {
      name: "no-reset under an older automatic workflow resume",
      key: "automatic-workflow",
      reset: "none",
      autoResume: true,
      manualSnooze: false,
    },
    // Snooze-on-limit on, and the user snoozes longer after the sweep picked the thread.
    {
      name: "expired-reset past a later manual snooze",
      key: "snoozed",
      reset: "expired",
      autoResume: true,
      manualSnooze: true,
    },
  ] as const)("retries a usage-limit continuation the provider refuses with $name", (row) =>
    Effect.gen(function* () {
      const scenario = row.key;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = ThreadId.make(`refused-resume:${scenario}`);
      const projectId = ProjectId.make(`refused-resume:project:${scenario}`);
      yield* seedProject({
        projectId,
        title: "Refused resume project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: modelSelection,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`refused-resume:create:${scenario}`),
        threadId,
        projectId,
        title: "Limited thread",
        modelSelection,
        runtimeMode: "full-access",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`refused-resume:message:${scenario}`),
        threadId,
        messageId: MessageId.make(`refused-resume:message:${scenario}`),
        text: "Work on this.",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      const candidate = (autoResume: boolean) =>
        Effect.gen(function* () {
          return (yield* projections.getLimitRecoveryCandidates({
            now: yield* DateTime.now,
            autoResume,
            snooze: row.manualSnooze,
          })).find((thread) => thread.id === threadId);
        });
      // One recovery worker sweep at the current test time; `beforeAct` commits after selection.
      const sweep = (
        beforeAct: Effect.Effect<void, Orchestrator.OrchestratorV2Error> = Effect.void,
      ) =>
        Effect.gen(function* () {
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          const thread = yield* candidate(row.autoResume);
          const command =
            thread === undefined
              ? null
              : limitRecoveryCommand(thread, row.autoResume, now, row.manualSnooze);
          yield* beforeAct;
          if (command?.type === "thread.metadata.update" && command.limitRecovery != null) {
            yield* orchestrator.autoArmLimitRecovery({
              commandId: command.commandId,
              threadId,
              limitRecovery: command.limitRecovery,
            });
          } else if (command !== null) {
            yield* orchestrator.dispatch(command);
          }
        });
      const continuationOf = (runId: RunId) =>
        orchestrator
          .getThreadProjection(threadId)
          .pipe(
            Effect.map((projection) =>
              projection.runs.find((run) => run.usageLimitContinuationOfRunId === runId),
            ),
          );
      const advanceTo = (atMs: number) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(`${atMs - DateTime.toEpochMillis(yield* DateTime.now)} millis`);
        });
      // Nothing continues `runId` one tick before `atMs`; a sweep at `atMs` does.
      const continuesAt = (runId: RunId, atMs: number) =>
        Effect.gen(function* () {
          yield* advanceTo(atMs - 1);
          yield* sweep();
          assert.isUndefined(yield* continuationOf(runId), "retried before its deadline");
          yield* advanceTo(atMs);
          yield* sweep();
          const continuation = yield* continuationOf(runId);
          assert.isDefined(continuation, "not retried at its deadline");
          return continuation!;
        });

      const projection = yield* orchestrator.getThreadProjection(threadId);
      if (scenario === "workflow") {
        const events = yield* EventSink.EventSinkV2;
        yield* events.write({
          events: [
            {
              id: EventId.make("refused-resume:workflow-lineage"),
              type: "thread.metadata-updated",
              threadId,
              occurredAt: yield* DateTime.now,
              payload: {
                ...projection.thread,
                lineage: { ...projection.thread.lineage, workflowStep: true },
              },
            },
          ],
        });
      }
      const source = projection.runs[0]!;
      const resetAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes: 1 }));
      yield* failRun(source, resetAt);
      if (!row.autoResume) {
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`refused-resume:resume-at-reset:${scenario}`),
          threadId,
          limitRecovery: { runId: source.id, resetAt, autoResume: true },
        });
      }
      yield* sweep();
      let refused = yield* continuesAt(source.id, Date.parse(resetAt));

      // Three refusals in a row retry after 2, 5 and 15 minutes; the fourth gives up.
      for (const minutes of [2, 5, 15, null]) {
        yield* TestClock.adjust("6 seconds");
        // Codex reports no reset; a probe can report the window that just expired.
        yield* failRun(refused, row.reset === "none" ? null : resetAt);
        let retryAt = DateTime.toEpochMillis(yield* DateTime.now) + (minutes ?? 0) * 60_000;
        if (row.manualSnooze && minutes === 2) {
          const snoozedUntil = retryAt + 60 * 60_000;
          yield* sweep(
            orchestrator
              .dispatch({
                type: "thread.snooze",
                commandId: CommandId.make(`refused-resume:manual-snooze:${scenario}`),
                threadId,
                snoozedUntil: DateTime.formatIso(DateTime.makeUnsafe(snoozedUntil)),
              })
              .pipe(Effect.asVoid),
          );
          const { thread } = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(thread.limitRecovery?.runId, refused.id);
          assert.equal(DateTime.toEpochMillis(thread.snoozedUntil!), snoozedUntil);
          yield* advanceTo(retryAt);
          yield* sweep();
          assert.isUndefined(yield* continuationOf(refused.id), "retried during a manual snooze");
          retryAt = snoozedUntil;
        } else {
          yield* sweep();
        }
        if (minutes === null) {
          assert.notStrictEqual(
            (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery?.runId,
            refused.id,
          );
          yield* TestClock.adjust("20 minutes");
          assert.isUndefined(yield* candidate(true), "a gave-up thread stays a candidate");
          assert.isUndefined(yield* candidate(false), "a gave-up thread stays a candidate");
          yield* sweep();
          assert.isUndefined(yield* continuationOf(refused.id));
        } else {
          const recovery = (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery;
          assert.equal(recovery?.explicitResume, !row.autoResume);
          if (scenario === "workflow" && minutes === 2) {
            yield* writeLegacyRecovery(threadId);
            assert.equal(yield* projections.getLimitRecoveryWakeAt(yield* DateTime.now), retryAt);
          }
          const automaticDelegate = scenario === "automatic-delegate";
          const legacy =
            automaticDelegate || (scenario !== "workflow" && !row.autoResume && minutes === 2);
          if (scenario === "automatic-workflow") {
            const { lineage } = (yield* orchestrator.getThreadProjection(threadId)).thread;
            yield* writeLegacyRecovery(threadId, { ...lineage, workflowStep: true });
            yield* sweep();
          }
          const parentThreadId = ThreadId.make(`refused-resume:parent:${scenario}`);
          if (legacy) {
            yield* orchestrator.dispatch({
              type: "thread.create",
              commandId: CommandId.make(`refused-resume:create-parent:${scenario}`),
              threadId: parentThreadId,
              projectId,
              title: "Delegating parent",
              modelSelection,
              runtimeMode: "full-access",
              branch: null,
              worktreePath: null,
              createdBy: "user",
              creationSource: "web",
            });
            yield* writeLegacyRecovery(threadId, {
              parentThreadId,
              rootThreadId: parentThreadId,
              relationshipToParent: "subagent",
            });
            yield* orchestrator.dispatch({
              type: "thread.mark-done",
              commandId: CommandId.make(`refused-resume:settle-parent:${scenario}`),
              threadId: parentThreadId,
            });
          }
          if (automaticDelegate || scenario === "automatic-workflow") {
            yield* advanceTo(retryAt);
            yield* sweep();
            const after = yield* orchestrator.getThreadProjection(threadId);
            assert.isFalse(after.thread.limitRecovery?.autoResume);
            assert.isUndefined(yield* continuationOf(refused.id));
            return;
          }
          refused = yield* continuesAt(refused.id, retryAt);
          if (scenario === "workflow" && minutes === 2) {
            // The legacy explicit retry is still unsent when the server restarts.
            const runtime = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
            yield* runtime.reconcile("startup");
            yield* sweep();
            const after = yield* orchestrator.getThreadProjection(threadId);
            assert.equal(
              after.runs.at(-1)?.usageLimitContinuationOfRunId,
              refused.usageLimitContinuationOfRunId,
            );
            assert.notEqual(after.runs.at(-1)?.id, refused.id);
            refused = after.runs.at(-1)!;
          }
          if (legacy) {
            yield* orchestrator.dispatch({
              type: "thread.reopen",
              commandId: CommandId.make(`refused-resume:reopen-parent:${scenario}`),
              threadId: parentThreadId,
              reason: "user",
            });
          }
        }
      }
    }),
  );
});

const queueResumeDisabledInstanceProjectId = ProjectId.make(
  "project:queue-resume-disabled-instance",
);

const layerQueueResumeDisabledInstanceTest = Layer.mergeAll(
  RuntimeLayer.layer,
  RuntimeLayer.layerEventSink,
  ProjectStore.layer,
  ProjectionStore.layer,
  EffectOutbox.layer,
  ThreadCommandExecutor.layer,
).pipe(
  Layer.provide(layerGitWorkflowTest),
  Layer.provide(layerProjectServiceTest),
  Layer.provide(McpSessionRegistryTestkit.layer),
  Layer.provide(McpProviderSessions.layer),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(layerCheckpointStoreTest),
  Layer.provide(layerServerConfig),
  Layer.provide(
    ServerSettings.layerTest({
      providerInstances: {
        [alternateInstanceId]: { driver: "codex", enabled: true },
      },
      projectSettingsOverrides: {
        [queueResumeDisabledInstanceProjectId]: {
          providerInstances: { [alternateInstanceId]: { enabled: false } },
        },
      },
    }),
  ),
  Layer.provide(layerTestProviderInstanceRegistry),
  Layer.provide(layerPlatformTest),
);

it.layer(layerQueueResumeDisabledInstanceTest)(
  "queue.resume on a project-disabled instance",
  (it) => {
    it.effect(
      "holds a queued run instead of starting it on an instance the project turned off",
      () =>
        Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const events = yield* EventSink.EventSinkV2;
          const threadId = ThreadId.make("queue-resume-disabled-instance-thread");
          const queuedModelSelection = {
            instanceId: alternateInstanceId,
            model: "gpt-5.5",
          } satisfies ModelSelection;

          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:create`),
            threadId,
            projectId: queueResumeDisabledInstanceProjectId,
            title: "Queue resume disabled instance",
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:message:active`),
            threadId,
            messageId: MessageId.make(`${threadId}:message:active`),
            text: "Active",
            attachments: [],
            dispatchMode: { type: "defer_start" },
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${threadId}:message:queued`),
            threadId,
            messageId: MessageId.make(`${threadId}:message:queued`),
            text: "Queued",
            attachments: [],
            modelSelection: queuedModelSelection,
            dispatchMode: { type: "queue_after_active" },
          });

          const before = yield* orchestrator.getThreadProjection(threadId);
          const activeRun = before.runs.find((run) => run.status !== "queued")!;
          const queuedRun = before.runs.find((run) => run.status === "queued")!;
          const now = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make(`${threadId}:active-completed`),
                type: "run.updated",
                threadId,
                runId: activeRun.id,
                occurredAt: now,
                payload: { ...activeRun, status: "completed", completedAt: now },
              },
            ],
          });

          yield* orchestrator.dispatch({
            type: "queue.resume",
            commandId: CommandId.make(`${threadId}:resume`),
            threadId,
          });

          const resumed = yield* orchestrator.getThreadProjection(threadId);
          const resumedQueuedRun = resumed.runs.find((run) => run.id === queuedRun.id);
          assert.equal(
            resumedQueuedRun?.status,
            "queued",
            "a disabled instance must not start the queued run",
          );
          assert.isTrue(
            resumedQueuedRun?.queueHeld,
            "a refused resume re-holds the queue instead of leaving it looking resumable",
          );
        }),
    );

    it.effect("rejects Send now on a queued run whose instance the project turned off", () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const events = yield* EventSink.EventSinkV2;
        const threadId = ThreadId.make("queued-run-start-disabled-instance-thread");

        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: queueResumeDisabledInstanceProjectId,
          title: "Send now disabled instance",
          modelSelection,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message:active`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:active`),
          text: "Active",
          attachments: [],
          dispatchMode: { type: "defer_start" },
        });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:message:queued`),
          threadId,
          messageId: MessageId.make(`${threadId}:message:queued`),
          text: "Queued",
          attachments: [],
          modelSelection: { instanceId: alternateInstanceId, model: "gpt-5.5" },
          dispatchMode: { type: "queue_after_active" },
        });

        const before = yield* orchestrator.getThreadProjection(threadId);
        const activeRun = before.runs.find((run) => run.status !== "queued")!;
        const queuedRun = before.runs.find((run) => run.status === "queued")!;
        const now = yield* DateTime.now;
        yield* events.write({
          events: [
            {
              id: EventId.make(`${threadId}:active-interrupted`),
              type: "run.updated",
              threadId,
              runId: activeRun.id,
              occurredAt: now,
              payload: { ...activeRun, status: "interrupted", completedAt: now },
            },
          ],
        });

        const rejected = yield* orchestrator
          .dispatch({
            type: "queued-run.start",
            commandId: CommandId.make(`${threadId}:send-now`),
            threadId,
            runId: queuedRun.id,
          })
          .pipe(Effect.flip);
        assert.include(String(rejected.cause), alternateInstanceId);

        const after = yield* orchestrator.getThreadProjection(threadId);
        assert.equal(after.runs.find((run) => run.id === queuedRun.id)?.status, "queued");
      }),
    );
  },
);

const layerThreadLaunchBase = ThreadLaunchService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectSetupScriptRunnerNoScript,
      ManagedProjectFolders.layer,
      CommandReceiptStore.layer,
      RuntimeLayer.layerEventSink,
      IdAllocator.layer,
    ),
  ),
);
const layerServerEnvironmentTest = Layer.succeed(ServerEnvironment.ServerEnvironment, {
  getEnvironmentId: Effect.succeed(EnvironmentId.make("runtime-layer-test")),
  getDescriptor: Effect.die("unused ServerEnvironment.getDescriptor"),
});
const layerWorkflowAgentThreadsDependencies = Layer.mergeAll(
  layerThreadLaunchBase,
  ThreadIssueService.layer,
  PeerMcpClient.layer.pipe(
    Layer.provideMerge(PeerLinks.layer),
    Layer.provide(RelayCompanion.layer.pipe(Layer.provide(IrohHelper.layer))),
  ),
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ProviderRegistry.layerEmpty,
      layerTerminalManagerTest,
      TextGeneration.layer.pipe(Layer.provide(ProviderInstallationGate.layer)),
      ServerSecretStore.layer,
      layerServerEnvironmentTest,
      layerCheckpointStoreTest,
      layerGitWorkflowTest,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      ServerSettings.layerTest(),
      layerTestProviderInstanceRegistry,
      layerPlatformTest,
    ),
  ),
  Layer.provideMerge(ManagedPolicy.layerTest()),
  Layer.provide(Layer.mergeAll(NodeCrypto.layer, NodeServices.layer, layerServerConfig)),
);
const layerWorkflowAgentThreads = WorkflowAgentThreads.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerWorkflowAgentThreadsDependencies,
      Layer.succeed(WorkflowForge, unavailableForge),
    ),
  ),
);
it.layer(layerSharedApplicationDataPlaneTest)("workflow agent steps", (it) => {
  it.effect.each([
    { name: "hidden", savedDefault: "hidden" },
    { name: "missing", savedDefault: undefined },
  ])("starts a step without a model on a visible one when the default is $name", (scenario) =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make(`workflow-${scenario.name}-default`);
      yield* projects.create({
        commandId: CommandId.make(`${projectId}:project`),
        projectId,
        title: `Workflow ${scenario.name} default`,
        workspaceRoot: `/tmp/${projectId}`,
      });
      const { instanceId } = modelSelection;
      const provider: ServerProvider = {
        instanceId,
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: ["hidden", "shown"].map((slug) => ({
          slug,
          name: slug,
          isCustom: false,
          capabilities: null,
        })),
        slashCommands: [],
        skills: [],
      };
      const turn = yield* Effect.gen(function* () {
        const agents = yield* WorkflowAgents;
        return yield* agents.start({
          key: `workflow-${scenario.name}-default/step/0`,
          origin: { runId: `workflow-${scenario.name}-default`, workflow: "hidden", step: "step" },
          title: "Step",
          prompt: "Do the step.",
          outputSchema: undefined,
          model: undefined,
          project: projectId,
          environment: undefined,
          thread: undefined,
        });
      }).pipe(
        Effect.provide(
          WorkflowAgentThreads.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                layerWorkflowAgentThreadsDependencies,
                Layer.succeed(WorkflowForge, unavailableForge),
                Layer.effect(
                  ProviderRegistry.ProviderRegistry,
                  Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
                    ...registry,
                    getProviders: Effect.succeed([provider]),
                  })),
                ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
                ServerSettings.layerTest({
                  ...(scenario.savedDefault === undefined
                    ? {}
                    : { defaultModelSelection: { instanceId, model: scenario.savedDefault } }),
                  providerModelPreferences: {
                    [instanceId]: { hiddenModels: ["hidden"], modelOrder: [] },
                  },
                }),
              ),
            ),
          ),
        ),
      );
      const { thread } = yield* orchestrator.getThreadProjection(ThreadId.make(turn.threadId));
      assert.deepEqual(thread.modelSelection, { instanceId, model: "shown" });
    }),
  );

  it.effect("starts a step that names the default model with the options saved for it", () =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projectId = ProjectId.make("workflow-named-default");
      yield* projects.create({
        commandId: CommandId.make(`${projectId}:project`),
        projectId,
        title: "Workflow named default",
        workspaceRoot: `/tmp/${projectId}`,
      });
      const { instanceId } = modelSelection;
      const high = [{ id: "reasoningEffort", value: "high" }];
      const low = [{ id: "reasoningEffort", value: "low" }];
      const provider: ServerProvider = {
        instanceId,
        driver: ProviderDriverKind.make("codex"),
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: [
          {
            slug: "default",
            name: "default",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  id: "reasoningEffort",
                  label: "Reasoning",
                  type: "select",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "medium", label: "Medium", isDefault: true },
                    { id: "high", label: "High" },
                  ],
                },
              ],
            },
          },
        ],
        slashCommands: [],
        skills: [],
      };
      const turns = yield* Effect.gen(function* () {
        const agents = yield* WorkflowAgents;
        return yield* Effect.forEach([undefined, low, []], (options, index) =>
          agents.start({
            key: `workflow-named-default/step/${index}`,
            origin: { runId: "workflow-named-default", workflow: "named", step: `step-${index}` },
            title: "Step",
            prompt: "Do the step.",
            outputSchema: undefined,
            model: { instanceId, model: "default", ...(options === undefined ? {} : { options }) },
            project: projectId,
            environment: undefined,
            thread: undefined,
          }),
        );
      }).pipe(
        Effect.provide(
          WorkflowAgentThreads.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                layerWorkflowAgentThreadsDependencies,
                Layer.succeed(WorkflowForge, unavailableForge),
                Layer.effect(
                  ProviderRegistry.ProviderRegistry,
                  Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
                    ...registry,
                    getProviders: Effect.succeed([provider]),
                  })),
                ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
                ServerSettings.layerTest({
                  defaultModelSelection: { instanceId, model: "default", options: high },
                }),
              ),
            ),
          ),
        ),
      );
      const options = yield* Effect.forEach(turns, (turn) =>
        orchestrator
          .getThreadProjection(ThreadId.make(turn.threadId))
          .pipe(Effect.map(({ thread }) => thread.modelSelection.options ?? [])),
      );
      assert.deepEqual(options, [high, low, []]);
    }),
  );

  it.effect.each([
    { name: "new", outcome: "starting", cancelled: false, recorded: true },
    { name: "continued", outcome: "starting", cancelled: false, recorded: true },
    { name: "unrecorded", outcome: "starting", cancelled: false, recorded: false },
    { name: "cancelled", outcome: "cancelled", cancelled: true, recorded: true },
    { name: "cancelled-unrecorded", outcome: "cancelled", cancelled: true, recorded: false },
    { name: "preparing", outcome: "preparing", cancelled: false, recorded: true },
    { name: "queued", outcome: "cancelled", cancelled: false, recorded: true },
  ] as const)(
    "leaves a workflow step's unstarted prompt $outcome after a restart: $name",
    ({ name: kind, outcome, cancelled, recorded }) =>
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const agents = yield* WorkflowAgents;
        const store = yield* WorkflowStore.WorkflowStore;
        const runId = `workflow-resend-${kind}`;
        const projectId = ProjectId.make(`workflow-resend-${kind}`);
        const continuedThreadId = ThreadId.make(`workflow-resend-${kind}`);
        yield* projects.create({
          commandId: CommandId.make(`${projectId}:project`),
          projectId,
          title: "Workflow resend",
          workspaceRoot: `/tmp/${projectId}`,
        });
        const launched = kind === "new" || kind === "preparing";
        if (!launched) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(`${continuedThreadId}:thread`),
            threadId: continuedThreadId,
            projectId,
            title: "Workflow resend",
            modelSelection,
            runtimeMode: "full-access",
            branch: null,
            worktreePath: null,
          });
        }
        const step = {
          key: `${runId}/step/0`,
          origin: { runId, workflow: "resend", step: "step" },
          title: "Step",
          prompt: "Do the step.",
          outputSchema: undefined,
          model: modelSelection,
          project: launched ? projectId : undefined,
          environment: undefined,
          thread: launched ? undefined : continuedThreadId,
        };
        yield* store.runStarted({
          runId,
          workflow: "resend",
          version: 1,
          engineTag: "resend@1",
          idempotencyKey: kind,
          input: {},
        });
        yield* store.stepStarted(runId, "step", "agent", agentMessageId(step.key));
        const turn = yield* agents.start(step);
        if (recorded) yield* store.stepThread(runId, "step", turn.threadId, null, turn.turnId);
        if (cancelled) yield* store.runEnded(runId, "cancelled", null, null);
        const threadId = ThreadId.make(turn.threadId);
        yield* eventSink.stream({ threadId, afterSequence: 0 }).pipe(
          Stream.filter(
            ({ event }) =>
              (event.type === "run.created" || event.type === "run.updated") &&
              event.payload.id === turn.turnId &&
              event.payload.status === "starting",
          ),
          Stream.runHead,
        );

        const stepRun = Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) =>
          runs.find((run) => run.id === turn.turnId)!,
        );
        if (kind === "preparing" || kind === "queued") {
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`${threadId}:${kind}`),
                type: "run.updated",
                threadId,
                runId: RunId.make(turn.turnId),
                occurredAt: yield* DateTime.now,
                payload: { ...(yield* stepRun), status: kind },
              },
            ],
          });
        }

        yield* recovery.recover;

        assert.equal((yield* stepRun).status, outcome);
        const resends = yield* outbox.listByCommandId(
          CommandId.make(`command:restart-resend:${turn.turnId}`),
        );
        assert.deepEqual(
          resends.map((effect) => [effect.status, effect.request]),
          outcome === "cancelled"
            ? []
            : [["pending", { type: "provider-turn.start", runId: RunId.make(turn.turnId) }]],
        );
        if (!cancelled) {
          assert.deepEqual(yield* store.runningThreads(runId), [
            { name: "step", turn: { threadId, turnId: turn.turnId } },
          ]);
        }
        if (kind === "preparing") {
          const afterSequence = yield* orchestrator.getThreadEventSequence(threadId);
          yield* Effect.forkScoped(agents.result(turn));
          yield* eventSink.stream({ threadId, afterSequence }).pipe(
            Stream.filter(
              ({ event }) => event.type === "run.updated" && event.payload.status === "starting",
            ),
            Stream.runHead,
          );
        }
        if (kind === "new") {
          // A steering restart keeps the run and puts the steering message in its place.
          yield* eventSink.write({
            events: [
              {
                id: EventId.make(`${threadId}:steering-restart`),
                type: "run.updated",
                threadId,
                runId: RunId.make(turn.turnId),
                occurredAt: yield* DateTime.now,
                payload: { ...(yield* stepRun), userMessageId: MessageId.make("message:steering") },
              },
            ],
          });
        }
        assert.deepEqual(yield* agents.start(step), turn);
      }).pipe(
        Effect.provide(
          Layer.merge(
            layerWorkflowAgentThreads,
            WorkflowStore.layer.pipe(Layer.provide(MilestoneHub.layer)),
          ),
        ),
      ),
  );
});
