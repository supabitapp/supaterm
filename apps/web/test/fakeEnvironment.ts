// An in-process environment for app render scenarios: a fetch stub for its HTTP API and a
// session that answers the shell, thread and config subscriptions from fixtures. Other RPCs
// stay pending so nothing retries on timers. Everything above the wire is the app's own.
import { AuthStandardClientScopes } from "@supaterm/contracts/auth";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts/environment";
import type { VcsStatusStreamEvent } from "@supaterm/contracts/git";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { OrchestrationProjectShell } from "@supaterm/contracts/orchestrationProject";
import {
  OrchestrationV2DispatchCommandError,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadBoundedSnapshot,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { WS_METHODS, WsRpcGroup } from "@supaterm/contracts/rpc";
import { ServerConfig, type ServerConfigStreamEvent } from "@supaterm/contracts/server";
import type { ServerSettingsPatch } from "@supaterm/contracts/settings";
import type { TerminalMetadataStreamEvent } from "@supaterm/contracts/terminal";
import type {
  ConnectionAttemptError,
  ConnectionCatalogEntry,
  EnvironmentConnectionLease,
} from "@supaterm/client-runtime/connection";
import type { WsRpcProtocolClient } from "@supaterm/client-runtime/rpc";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@supaterm/shared/keybindings";
import { APP_VERSION } from "~/branding";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcSchema from "effect/rpc/RpcSchema";

export const ENVIRONMENT_ID = EnvironmentId.make("environment-render");
export const PROJECT_ID = ProjectId.make("project-render");
const CODEX = ProviderInstanceId.make("codex");
const MODEL = { instanceId: CODEX, model: "gpt-5.4" };
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");

const descriptor = {
  environmentId: ENVIRONMENT_ID,
  label: "Render scenarios",
  platform: { os: "linux", arch: "x64" },
  // A matching version, since a mismatch adds an update banner a typical user never sees.
  serverVersion: APP_VERSION,
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {
    repositoryIdentity: true,
    sideChats: true,
    freshContext: true,
    deferredSteering: true,
    queuedRunModelEdit: true,
    worktreeLaunchWithoutBaseRef: true,
    fileAttachments: { maxUploadBytes: 10_000_000 },
    threadStop: true,
    threadGroups: true,
    captainClaims: true,
  },
};
const auth = {
  policy: "loopback-browser",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "supaterm_session",
};

const readyProvider = (
  instanceId: string,
  driver: string,
  models: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
) => ({
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-03-17T19:12:28.000Z",
  models: models.map((model) => ({ ...model, isCustom: false, capabilities: null })),
});
export const CODEX_PROVIDER = readyProvider(CODEX, "codex", [
  { slug: "gpt-5.4", name: "GPT-5.4" },
  { slug: "gpt-5.5", name: "GPT-5.5" },
]);
export const CLAUDE_PROVIDER = {
  ...readyProvider("claudeAgent", "claudeAgent", [
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
  ]),
  slashCommands: [{ name: "compact" }],
};

const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);
const makeServerConfig = (
  providers: ReadonlyArray<unknown>,
  supportsIssues = false,
  scratchWorkspaceRoot?: string,
  settings: ServerSettingsPatch = {},
): ServerConfig => ({
  ...decodeServerConfig({
    environment: {
      ...descriptor,
      capabilities: { ...descriptor.capabilities, issues: supportsIssues },
    },
    auth,
    cwd: "/workspace/render",
    ...(scratchWorkspaceRoot !== undefined ? { scratchWorkspaceRoot } : {}),
    keybindingsConfigPath: "/workspace/.supaterm/keybindings.json",
    keybindings: [],
    issues: [],
    providers,
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/workspace/.supaterm/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings,
    threadSnapshotPagination: true,
    threadResumeCompletionMarker: true,
    shellResumeCompletionMarker: true,
  }),
  keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
});
const DEFAULT_PROVIDERS: ReadonlyArray<unknown> = [CODEX_PROVIDER];
let configuredProviders = DEFAULT_PROVIDERS;
let configuredSettings: ServerSettingsPatch | undefined;
let baseServerConfig = makeServerConfig(configuredProviders);
// A server only leaves threads out of the shell when it serves their families.
const serverConfig = (): ServerConfig => ({
  ...baseServerConfig,
  keybindings,
  ...(threads.some((thread) => thread.olderDone) ? { shellThreadFamilies: true } : {}),
});

const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "render",
  workspaceRoot: "/workspace/render",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
};

const base = (threadId: ThreadId, runId: RunId, id: string, ordinal: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: AT,
  completedAt: AT,
  updatedAt: AT,
});

function userItem(threadId: ThreadId, runId: RunId, id: string, ordinal: number, text: string) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "user_message",
    messageId: MessageId.make(id),
    text,
    attachments: [],
    inputIntent: "turn_start",
    createdBy: "user",
    creationSource: "web",
  } satisfies OrchestrationV2TurnItem;
}

function assistantItem(
  threadId: ThreadId,
  runId: RunId,
  id: string,
  ordinal: number,
  text: string,
  streaming = false,
) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming,
    ...(streaming ? { status: "running" as const, completedAt: null } : {}),
  } satisfies OrchestrationV2TurnItem;
}

export function approvalRequestItem(
  threadId: ThreadId,
  runId: RunId,
  id: string,
  ordinal: number,
  requestId: RuntimeRequestId,
  prompt: string,
) {
  return {
    ...base(threadId, runId, id, ordinal),
    status: "waiting",
    completedAt: null,
    type: "approval_request",
    requestId,
    requestKind: "command",
    prompt,
  } satisfies OrchestrationV2TurnItem;
}

function run(
  threadId: ThreadId,
  id: RunId,
  ordinal: number,
  userMessageId: string,
  modelSelection: ModelSelection = MODEL,
) {
  return {
    id,
    threadId,
    ordinal,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(userMessageId),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: AT,
    startedAt: AT,
    completedAt: AT,
    checkpointId: null,
    contextHandoffId: null,
  } satisfies OrchestrationV2Run;
}

export interface FakeThread {
  /** Makes this a side chat of that thread. */
  readonly sideChatOf?: ThreadId;
  /** Makes this a subagent the provider started under that thread, which takes no messages. */
  readonly providerSubagentOf?: ThreadId;
  /** Makes this an older Done thread the shell leaves out; only its family read returns it. */
  readonly olderDone?: true;
  /** Makes this a thread deleted on the server: the shell leaves it out and its detail says so. */
  readonly deleted?: true;
  readonly id: ThreadId;
  readonly title: string;
  /** Defaults to `PROJECT_ID`. */
  readonly projectId?: ProjectId;
  /** Defaults to GPT-5.4 on Codex. */
  readonly modelSelection?: ModelSelection;
  /** The first is the thread's active provider thread. */
  readonly providerThreads?: ReadonlyArray<OrchestrationV2ProviderThread>;
  readonly issues?: OrchestrationV2ThreadShell["issues"];
  readonly pullRequests?: OrchestrationV2ThreadShell["pullRequests"];
  readonly pendingBackgroundTasks?: OrchestrationV2ThreadShell["pendingBackgroundTasks"];
  /** Makes this a thread a linked environment's agent started, delegated from that thread. */
  readonly linkOrigin?: OrchestrationV2ThreadShell["linkOrigin"];
  readonly delegatedFrom?: OrchestrationV2ThreadShell["delegatedFrom"];
  /** Anything else the shell says of the thread. */
  readonly shell?: Partial<OrchestrationV2ThreadShell>;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  /** An item of another thread shows as inherited, as in a fork of that thread. */
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly runtimeRequests?: OrchestrationV2ThreadProjection["runtimeRequests"];
}

/** A thread of `turns` user prompts, each answered in markdown with a list and inline code. */
export function threadWithHistory(
  name: string,
  turns: number,
  modelSelection: ModelSelection = MODEL,
): FakeThread {
  const id = ThreadId.make(name);
  const runs: OrchestrationV2Run[] = [];
  const items: OrchestrationV2TurnItem[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const runId = RunId.make(`${name}-run-${turn}`);
    runs.push(run(id, runId, turn + 1, `${name}-user-${turn}`, modelSelection));
    items.push(
      userItem(id, runId, `${name}-user-${turn}`, turn * 2, `${name}: question ${turn}`),
      assistantItem(
        id,
        runId,
        `${name}-assistant-${turn}`,
        turn * 2 + 1,
        `Answer ${turn} for ${name}.\n\n- checked \`Sidebar.tsx\`\n- ran the tests\n\n` +
          "The width is now `clamp(next, MIN_WIDTH, MAX_WIDTH)`, so the layout no longer jumps.",
      ),
    );
  }
  return { id, title: `Thread ${name}`, modelSelection, runs, items };
}

const parentOf = (thread: FakeThread) => thread.sideChatOf ?? thread.providerSubagentOf;

function shellOf(thread: FakeThread): OrchestrationV2ThreadShell {
  const latest = thread.runs.at(-1);
  const modelSelection = thread.modelSelection ?? MODEL;
  return {
    id: thread.id,
    projectId: thread.projectId ?? PROJECT_ID,
    title: thread.title,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "full-access",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: thread.providerThreads?.[0]?.id ?? null,
    ...(thread.issues === undefined ? {} : { issues: thread.issues }),
    ...(thread.pullRequests === undefined ? {} : { pullRequests: thread.pullRequests }),
    ...(thread.pendingBackgroundTasks === undefined
      ? {}
      : { pendingBackgroundTasks: thread.pendingBackgroundTasks }),
    ...(thread.linkOrigin === undefined ? {} : { linkOrigin: thread.linkOrigin }),
    ...(thread.delegatedFrom === undefined ? {} : { delegatedFrom: thread.delegatedFrom }),
    lineage: {
      rootThreadId: parentOf(thread) ?? thread.id,
      parentThreadId: parentOf(thread) ?? null,
      relationshipToParent: thread.providerSubagentOf ? "subagent" : null,
      ...(thread.sideChatOf ? { sideChat: true } : {}),
    },
    forkedFrom: null,
    createdBy: thread.providerSubagentOf ? "agent" : "user",
    creationSource: thread.providerSubagentOf ? "provider" : "web",
    latestRunId: latest?.id ?? null,
    activeRunId: null,
    // Idle reads as waiting on the user, which shows a per-second duration in the sidebar.
    status: latest ? "completed" : "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    doneOverride: thread.olderDone ? "done" : null,
    doneAt: thread.olderDone ? AT : null,
    lastVisitedAt: AT,
    deletedAt: null,
    ...thread.shell,
  };
}

function projectionOf(thread: FakeThread): OrchestrationV2ThreadProjection {
  const shell = shellOf(thread);
  const visibleTurnItems: OrchestrationV2ProjectedTurnItem[] = thread.items.map(
    (item, position) => ({
      position,
      visibility: item.threadId === thread.id ? "local" : "inherited",
      sourceThreadId: item.threadId,
      sourceItemId: item.id,
      item,
    }),
  );
  return {
    thread: {
      id: shell.id,
      projectId: shell.projectId,
      title: shell.title,
      providerInstanceId: shell.providerInstanceId,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
      activeProviderThreadId: shell.activeProviderThreadId,
      lineage: shell.lineage,
      forkedFrom: null,
      ...(shell.linkOrigin === undefined ? {} : { linkOrigin: shell.linkOrigin }),
      ...(shell.delegatedFrom === undefined ? {} : { delegatedFrom: shell.delegatedFrom }),
      createdBy: shell.createdBy,
      creationSource: shell.creationSource,
      createdAt: AT,
      updatedAt: AT,
      archivedAt: null,
      doneOverride: shell.doneOverride,
      doneAt: shell.doneAt,
      lastVisitedAt: AT,
      deletedAt: thread.deleted ? AT : null,
    },
    runs: [...thread.runs],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [...(thread.providerThreads ?? [])],
    providerTurns: [],
    runtimeRequests: [...(thread.runtimeRequests ?? [])],
    messages: [],
    plans: [],
    turnItems: [...thread.items],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt: AT,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Keyed by thread id: a live thread subscription's queue, for pushing events to it.
const threadSubscribers = new Map<string, Queue.Queue<OrchestrationV2ThreadStreamItem>>();
let terminalMetadataSubscriber: Queue.Queue<TerminalMetadataStreamEvent> | null = null;
let shellSubscriber: Queue.Queue<OrchestrationV2ShellStreamItem> | null = null;
let threads: ReadonlyArray<FakeThread> = [];
let dispatched: OrchestrationV2Command[] = [];
let acceptCommands = false;
let keybindings: ResolvedKeybindingsConfig = DEFAULT_RESOLVED_KEYBINDINGS;
let projects: ReadonlyArray<OrchestrationProjectShell> = [project];
let holdCommand: (command: OrchestrationV2Command) => boolean = () => false;
let pendingDispatches: Array<{
  readonly command: OrchestrationV2Command;
  readonly reply: Deferred.Deferred<never, OrchestrationV2DispatchCommandError>;
}> = [];
let sequence = 1;
let vcsStatusSubscriber: Queue.Queue<VcsStatusStreamEvent> | null = null;
const serverConfigSubscribers = new Set<Queue.Queue<ServerConfigStreamEvent>>();

const subscribe = <A>(first: ReadonlyArray<A>, register?: (queue: Queue.Queue<A>) => () => void) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<A>();
      yield* Queue.offerAll(queue, first);
      if (register) {
        const unregister = register(queue);
        yield* Effect.addFinalizer(() => Effect.sync(unregister));
      }
      return Stream.fromQueue(queue);
    }),
  );

// The app's config subscription outlives a test's render, so a later fake pushes its providers,
// keybindings and scratch workspace root.
const subscribeServerConfig = () =>
  subscribe<ServerConfigStreamEvent>(
    [{ version: 1, type: "snapshot", config: serverConfig() }],
    (queue) => {
      serverConfigSubscribers.add(queue);
      return () => serverConfigSubscribers.delete(queue);
    },
  );

function configure(input: {
  readonly providers: ReadonlyArray<unknown>;
  readonly supportsIssues: boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly scratchWorkspaceRoot?: string | undefined;
  readonly settings?: ServerSettingsPatch | undefined;
}): void {
  const events: ServerConfigStreamEvent[] = [];
  const providersChanged =
    input.providers.length !== configuredProviders.length ||
    input.providers.some((provider, index) => provider !== configuredProviders[index]);
  const scratchWorkspaceRootChanged =
    input.scratchWorkspaceRoot !== baseServerConfig.scratchWorkspaceRoot;
  baseServerConfig = makeServerConfig(
    input.providers,
    input.supportsIssues,
    input.scratchWorkspaceRoot,
    input.settings,
  );
  const settingsChanged = input.settings !== configuredSettings;
  configuredSettings = input.settings;
  configuredProviders = input.providers;
  if (providersChanged) {
    events.push({
      version: 1,
      type: "providerStatuses",
      payload: { providers: baseServerConfig.providers },
    });
  }
  if (input.keybindings !== keybindings) {
    keybindings = input.keybindings;
    events.push({
      version: 1,
      type: "keybindingsUpdated",
      payload: { keybindings: input.keybindings, issues: [] },
    });
  }
  if (scratchWorkspaceRootChanged || settingsChanged) {
    events.push({ version: 1, type: "snapshot", config: serverConfig() });
  }
  for (const queue of serverConfigSubscribers) Effect.runSync(Queue.offerAll(queue, events));
}

const shellSnapshot = (): OrchestrationV2ShellSnapshot => ({
  schemaVersion: 1,
  snapshotSequence: sequence,
  projects,
  threads: threads.filter((thread) => !thread.olderDone && !thread.deleted).map(shellOf),
  archivedThreads: [],
});
// The app's shell subscription outlives a test's render, so a later fake pushes its threads.
const publishShellSnapshot = () => {
  if (shellSubscriber === null) return;
  sequence += 1;
  Effect.runSync(
    Queue.offerAll(shellSubscriber, [
      { kind: "snapshot", snapshot: shellSnapshot() },
      { kind: "synchronized" },
    ]),
  );
};

type RpcHandler = (input: never, environmentId: EnvironmentId) => unknown;
const handlers: Record<string, RpcHandler> = {
  // Recorded, and accepted only when the scenario asks, since a pending command holds every
  // later command on its thread. Accepted commands' events never arrive.
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
    Effect.suspend(() => {
      dispatched.push(command);
      if (acceptCommands && !holdCommand(command)) {
        if (command.type !== "thread.fork" || !command.sideChat || shellSubscriber === null)
          return Effect.succeed({ sequence: sequence + 1 });
        const fork: FakeThread = {
          id: command.targetThreadId,
          title: command.title ?? "Side chat",
          sideChatOf: command.sourceThreadId,
          runs: [],
          items: [],
        };
        threads = [...threads, fork];
        sequence += 1;
        return Queue.offer(shellSubscriber, {
          kind: "thread.updated",
          sequence,
          location: "active",
          thread: shellOf(fork),
        }).pipe(Effect.as({ sequence }));
      }
      const reply = Deferred.makeUnsafe<never, OrchestrationV2DispatchCommandError>();
      pendingDispatches.push({ command, reply });
      return Deferred.await(reply);
    }),
  [WS_METHODS.subscribeTerminalMetadata]: (_input, environmentId) =>
    subscribe<TerminalMetadataStreamEvent>([{ type: "snapshot", terminals: [] }], (queue) => {
      if (environmentId !== ENVIRONMENT_ID) return () => {};
      terminalMetadataSubscriber = queue;
      return () => {
        if (terminalMetadataSubscriber === queue) terminalMetadataSubscriber = null;
      };
    }),
  [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (_input, environmentId) =>
    subscribe<OrchestrationV2ShellStreamItem>(
      [{ kind: "snapshot", snapshot: shellSnapshot() }, { kind: "synchronized" }],
      (queue) => {
        if (environmentId !== ENVIRONMENT_ID) return () => {};
        shellSubscriber = queue;
        return () => {
          if (shellSubscriber === queue) shellSubscriber = null;
        };
      },
    ),
  [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: { readonly threadId: ThreadId }) => {
    const thread = threads.find((candidate) => candidate.id === input.threadId);
    if (!thread) return Stream.never;
    return subscribe<OrchestrationV2ThreadStreamItem>(
      [
        { kind: "snapshot", snapshotSequence: sequence, projection: projectionOf(thread) },
        { kind: "synchronized" },
      ],
      (queue) => {
        threadSubscribers.set(thread.id, queue);

        // A replaced subscription closes after its successor registers.
        return () => {
          if (threadSubscribers.get(thread.id) === queue) threadSubscribers.delete(thread.id);
        };
      },
    );
  },
  [ORCHESTRATION_V2_WS_METHODS.getThreadFamily]: (input: { readonly threadId: ThreadId }) => {
    const rootOf = (thread: FakeThread) => parentOf(thread) ?? thread.id;
    const requested = threads.find((candidate) => candidate.id === input.threadId);
    return Effect.succeed({
      snapshotSequence: sequence,
      threads: requested
        ? threads.filter((thread) => rootOf(thread) === rootOf(requested)).map(shellOf)
        : [],
    });
  },
  [WS_METHODS.subscribeVcsStatus]: () =>
    subscribe<VcsStatusStreamEvent>([], (queue) => {
      vcsStatusSubscriber = queue;
      return () => {
        if (vcsStatusSubscriber === queue) vcsStatusSubscriber = null;
      };
    }),
  [WS_METHODS.subscribeServerConfig]: subscribeServerConfig,
};

// Unanswered calls stay pending, like a server that has not replied yet.
const clientOf = (environmentId: EnvironmentId) =>
  new Proxy(handlers, {
    get: (target, method: string) => (input: never) => {
      const handler = target[method];
      if (handler) return handler(input, environmentId);
      const rpc = WsRpcGroup.requests.get(method);
      return rpc && RpcSchema.isStreamSchema(rpc.successSchema) ? Stream.never : Effect.never;
    },
  }) as unknown as WsRpcProtocolClient;

const session: Omit<EnvironmentConnectionLease["session"], "client"> = {
  initialConfig: Effect.sync(serverConfig),
  configChanges: Stream.never,
  subscribeServerConfig,
  opened: Effect.void,
  ready: Effect.void,
  probe: Effect.void,
  inboundFrames: Effect.succeed(0),
  awaitingReply: Effect.succeed(false),
  closed: Effect.never,
};

/**
 * Stands in for client-runtime's ConnectionDriver: every connection opens the session above, so
 * a second registered machine starts with the same project and threads. Live updates reach only
 * the first machine.
 */
export const fakeDriver = {
  connect: (
    entry: ConnectionCatalogEntry,
  ): Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope> =>
    // Like the real driver, a connection is not up until its session is ready.
    session.ready.pipe(
      Effect.as({
        prepared: {
          environmentId: entry.target.environmentId,
          label: entry.target.label,
          httpBaseUrl: window.location.origin,
          socketUrl: window.location.origin.replace(/^http/, "ws"),
          httpAuthorization: null,
          target: entry.target,
        },
        session: { ...session, client: clientOf(entry.target.environmentId) },
        refusedRouteIds: [],
      }),
    ),
  checkRoute: () => Effect.succeed("answered" as const),
  preflight: () => Effect.succeedNone,
  checkHost: () => Effect.succeed("unchecked" as const),
};
export type FakeDriver = typeof fakeDriver;

const realFetch = globalThis.fetch;
// The app polls for its environment from import, before a test installs one. Hold that
// first discovery until then, so it neither asks the dev server nor waits for the next poll.
let releaseFirstDiscovery = () => {};
const firstInstall = new Promise<void>((resolve) => (releaseFirstDiscovery = resolve));
globalThis.fetch = (input, init) =>
  new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname ===
  "/.well-known/supaterm/environment"
    ? firstInstall.then(() => globalThis.fetch(input, init))
    : realFetch(input, init);
const encodedDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor)(
  Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor)(descriptor),
);
const encodeShellSnapshot = Schema.encodeSync(OrchestrationV2ShellSnapshot);
const encodeBoundedSnapshot = Schema.encodeSync(OrchestrationV2ThreadBoundedSnapshot);
const BOUNDED_SNAPSHOT_PATH = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/;

/** Serves the environment's HTTP API and these threads until disposed. */
export function installFakeEnvironment(
  fixtures: ReadonlyArray<FakeThread>,
  options?: {
    readonly acceptCommands?: boolean;
    readonly keybindings?: ResolvedKeybindingsConfig;
    readonly extraProjects?: ReadonlyArray<
      Pick<OrchestrationProjectShell, "id" | "title"> &
        Partial<Pick<OrchestrationProjectShell, "updatedAt">>
    >;
    /** Commands left unanswered even when accepting, until `rejectPendingCommand`. */
    readonly holdCommand?: (command: OrchestrationV2Command) => boolean;
    readonly providers?: ReadonlyArray<unknown>;
    readonly scratchWorkspaceRoot?: string;
    readonly settings?: ServerSettingsPatch;
    /** Groups the project with its copy on another machine. */
    readonly repositoryIdentity?: OrchestrationProjectShell["repositoryIdentity"];
  },
): Disposable {
  threads = fixtures;
  configure({
    providers: options?.providers ?? DEFAULT_PROVIDERS,
    supportsIssues: fixtures.some((thread) => (thread.issues?.length ?? 0) > 0),
    keybindings: options?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS,
    scratchWorkspaceRoot: options?.scratchWorkspaceRoot,
    settings: options?.settings,
  });
  dispatched = [];
  acceptCommands = options?.acceptCommands === true;
  projects = [
    { ...project, repositoryIdentity: options?.repositoryIdentity ?? null },
    ...(options?.extraProjects ?? []).map((extra) => ({
      ...project,
      ...extra,
      workspaceRoot: `/workspace/${extra.title}`,
    })),
  ];
  publishShellSnapshot();
  holdCommand = options?.holdCommand ?? (() => false);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin) return realFetch(input, init);
    if (url.pathname === "/.well-known/supaterm/environment") return json(encodedDescriptor);
    if (url.pathname === "/api/auth/session") {
      return json({
        authenticated: true,
        auth,
        scopes: AuthStandardClientScopes,
        sessionMethod: "browser-session-cookie",
        expiresAt: "2099-01-01T00:00:00.000Z",
      });
    }
    // The client loads the shell and opened threads over HTTP before subscribing.
    if (url.pathname === "/api/orchestration/shell")
      return json(encodeShellSnapshot(shellSnapshot()));
    const bounded = BOUNDED_SNAPSHOT_PATH.exec(url.pathname);
    const boundedThread = bounded
      ? threads.find((thread) => thread.id === decodeURIComponent(bounded[1]!))
      : undefined;
    if (boundedThread) {
      return json(
        encodeBoundedSnapshot({
          snapshotSequence: sequence,
          projection: projectionOf(boundedThread),
          historyCursor: null,
          hasMoreHistory: false,
          latestLocalTurnOrdinal: null,
        }),
      );
    }
    if (/^\/(api|oauth|\.well-known)\//.test(url.pathname)) return json({}, 404);
    return realFetch(input, init);
  };
  releaseFirstDiscovery();
  return {
    [Symbol.dispose]: () => {
      globalThis.fetch = realFetch;
      threads = [];
      configure({
        providers: DEFAULT_PROVIDERS,
        supportsIssues: false,
        keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
      });
      dispatched = [];
      acceptCommands = false;
      projects = [project];
      holdCommand = () => false;
      pendingDispatches = [];
      publishShellSnapshot();
    },
  };
}

/** Delivers a live event to the open thread's subscription, as the server streams one. */
export function pushThreadEvent(event: OrchestrationV2DomainEvent): void {
  const subscriber = threadSubscribers.get(event.threadId);
  if (subscriber === undefined) throw new Error(`No subscription to thread ${event.threadId}`);
  sequence += 1;
  Effect.runSync(Queue.offer(subscriber, { kind: "event", sequence, event }));
}

/** Commands the app dispatched to the environment, oldest first. */
export function dispatchedCommands(): ReadonlyArray<OrchestrationV2Command> {
  return dispatched;
}

type ThreadEvent = Extract<OrchestrationV2ThreadStreamItem, { readonly kind: "event" }>["event"];

/** Answers one RPC method with `handler` until disposed. */
export function answerRpc(method: string, handler: RpcHandler): Disposable {
  const previous = handlers[method];
  handlers[method] = handler;
  return {
    [Symbol.dispose]: () => {
      if (previous) handlers[method] = previous;
      else delete handlers[method];
    },
  };
}

/** Delivers one domain event, such as a run or turn-item update, to the thread's subscription. */
export async function emitThreadEvent(
  threadId: ThreadId,
  event: Pick<ThreadEvent, "type" | "payload">,
): Promise<void> {
  const queue = threadSubscribers.get(threadId);
  if (!queue) throw new Error(`No live subscription for ${threadId}`);
  sequence += 1;
  await Effect.runPromise(
    Queue.offer(queue, {
      kind: "event",
      sequence,
      event: { ...event, id: EventId.make(`event-${sequence}`), threadId, occurredAt: AT },
    } as OrchestrationV2ThreadStreamItem),
  );
}

export function runningRun(threadId: ThreadId, id: string, ordinal: number, userMessageId: string) {
  return {
    ...run(threadId, RunId.make(id), ordinal, userMessageId),
    status: "running" as const,
    completedAt: null,
  };
}
