import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  pastedSecretReference,
  pastedSecretReferenceFiles,
} from "@supaterm/client-runtime/secret-request";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { AuthFilesystemReadScope } from "@supaterm/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useLayoutEffect } from "react";
import { Alert } from "react-native";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../state/atom-registry";
import type { QueuedThreadMessage } from "../../state/thread-outbox";
import type { ComposerDraft } from "../../state/use-composer-drafts";
import {
  editingQueuedMessageIdsAtom,
  holdDeletingQueuedMessage,
  holdEditingQueuedMessage,
  releaseDeletingQueuedMessage,
} from "../../state/use-thread-outbox";
import { buildPendingQueuedTasks } from "../../state/pending-new-tasks-model";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import {
  NewTaskFlowProvider,
  ServedNewTaskRouteProvider,
  useNewTaskFlow,
} from "./new-task-flow-provider";
import { draftFlowRoute, pruneNewTaskFlowStates } from "./new-task-flow-state";

const transport = vi.hoisted(() => ({
  restoreModelOptions: vi.fn((value: unknown) => value),
  openScratch: vi.fn(),
  prepareTriage: vi.fn(),
  navigate: vi.fn(),
  dispatch: vi.fn(),
  goBack: vi.fn(),
  navigationState: vi.fn(),
  openScratchCommand: Symbol(),
  editorWrite: vi.fn(),
  removePendingTask: vi.fn(),
  gitStatus: vi.fn((_query: { input: { cwd: string } }) => null),
  listFoldersQuery: Symbol(),
  listedFolders: vi.fn((): { readonly folders: ReadonlyArray<never> } | null => null),
  refreshFolders: vi.fn(),
  appActive: new Set<() => void>(),
}));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../voice-input/VoiceInputProvider", () => ({
  voiceInputAtom: Atom.make({ session: { cancel: vi.fn() } }),
}));
vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("@react-navigation/native", () => ({
  CommonActions: { navigate: (name: string) => ({ type: "NAVIGATE", payload: { name } }) },
  useNavigation: () => ({
    navigate: transport.navigate,
    dispatch: transport.dispatch,
    getState: transport.navigationState,
    goBack: transport.goBack,
    canGoBack: () => true,
  }),
}));
vi.mock("../../state/shell", () => ({
  environmentShell: {},
  useEnvironmentShellReadiness: () => ({ status: "live", hasError: false, cacheRead: true }),
}));
vi.mock("../../state/workspace", () => ({
  useConnectionsReady: () => true,
  useWorkspaceEnvironments: () => [],
}));
vi.mock("../../state/project-has-threads", () => ({ useProjectHasThreads: () => false }));
vi.mock("../../state/entities", () => ({
  useProjects: () => useAtomValue(projectsAtom),
  useEnvironmentServerConfig: (id: EnvironmentId | null) => configs.get(id!) ?? null,
  useServerConfigs: () => configs,
}));
vi.mock("../../state/peerLinks", () => ({ useLinkedEnvironments: () => new Map() }));
vi.mock("../../state/filesystem", () => ({
  filesystemEnvironment: { listFolders: () => transport.listFoldersQuery },
}));
vi.mock("../../lib/appState", () => ({
  subscribeAppActive: (onActive: () => void) => {
    transport.appActive.add(onActive);
    return () => transport.appActive.delete(onActive);
  },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellsAtom: Atom.make([]) },
}));
vi.mock("../../state/projects", () => ({
  environmentProjects: {
    get projectsAtom() {
      return projectsAtom;
    },
  },
  projectEnvironment: { openScratch: transport.openScratchCommand, readFile: () => null },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => transport.openScratch,
}));
vi.mock("../triage/usePrepareTriage", () => ({ usePrepareTriage: () => transport.prepareTriage }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentConnection: () => ({
    isReady: true,
    connection: { phase: "connected", error: null },
  }),
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: () => sessionAtom },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) =>
    atom === transport.listFoldersQuery
      ? {
          data: transport.listedFolders(),
          error: null,
          isPending: false,
          refresh: transport.refreshFolders,
        }
      : {
          data:
            atom === sessionAtom
              ? { authenticated: true, scopes: [AuthFilesystemReadScope] }
              : null,
          error: null,
          isPending: false,
        },
}));
vi.mock("../../state/vcs", () => ({ vcsEnvironment: { status: transport.gitStatus } }));
vi.mock("../../state/queries", () => ({
  useBranches: () => ({ data: null }),
  useDebouncedValue: (value: string) => value,
  usePaginatedBranches: () => ({
    refs: [],
    data: null,
    isPending: false,
    isFetchingNextPage: false,
    refresh: () => {},
    loadNext: () => {},
  }),
}));
vi.mock("../../state/project-grouping", () => ({
  useMobileProjectGroupingSettings: () => ({ sidebarProjectGroupingMode: "separate" }),
}));

vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnections: () => ({
    savedConnectionsById: Object.fromEntries(
      environmentIds.map((id) => [id, { environmentLabel: id }]),
    ),
  }),
  useRemoteConnectionStatus: () => ({
    connectedEnvironments: environmentIds.map((id) => ({
      environmentId: id,
      environmentLabel: id,
      connectionState: "connected",
    })),
  }),
  setPendingConnectionError: () => {},
}));
vi.mock("../../state/use-model-option-memory", () => ({
  rememberModelOptions: () => {},
  withRememberedModelOptions: transport.restoreModelOptions,
}));
vi.mock("../../state/pending-task-editor-writes", () => ({
  capturePendingTaskEditorWriteBaseline: () => Promise.resolve(0),
  flushPendingTaskEditorWrite: transport.editorWrite,
}));
vi.mock("../../state/thread-outbox-removal", () => ({
  removeThreadOutboxMessage: transport.removePendingTask,
  removePendingThreadCreation: transport.removePendingTask,
}));
vi.mock("../../state/thread-outbox", async () => ({
  get threadOutboxManager() {
    return { queuedMessagesByThreadKeyAtom: queueAtom };
  },
  flattenQueuedThreadMessages: (messages: Record<string, ReadonlyArray<QueuedThreadMessage>>) =>
    Object.values(messages).flat(),
  hasQueuedFollowUps: (await import("../../state/thread-outbox-model")).hasQueuedFollowUps,
}));
vi.mock("../../state/use-thread-outbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/use-thread-outbox")>()),
  useThreadOutboxMessages: () => useAtomValue(queueAtom),
}));
// The provider uses the real atom registry with an in-memory draft store; native
// persistence and attachment cleanup are outside environment-switch behavior.
vi.mock("../../state/use-composer-drafts", async (importOriginal) => ({
  get composerDraftsAtom() {
    return draftsAtom;
  },
  get composerDraftsLoadedAtom() {
    return draftsLoadedAtom;
  },
  useComposerDraft: (key: string | null) => useAtomValue(draftsAtom)[key ?? ""] ?? emptyDraft,
  getComposerDraftSnapshot: (key: string) => readDraft(key),
  createNewTaskDraft: (project: { environmentId: EnvironmentId; projectId: ProjectId }) =>
    createDraft(project),
  retargetNewTaskDraft: (
    key: string,
    project: { environmentId: EnvironmentId; projectId: ProjectId },
  ) => {
    updateDraft(key, { project: { ...project, createdAt: timestamp } });
    return true;
  },
  isDraftTiedToMachine: (key: string) => pastedSecretReferenceFiles(readDraft(key).text).length > 0,
  newWorktreeBase: () => null,
  isNewTaskDraftKey: (key: string) => key.startsWith("new-task:"),
  isComposerDraftEmpty: (await importOriginal<typeof import("../../state/use-composer-drafts")>())
    .isComposerDraftEmpty,
  setComposerDraftText: (key: string, text: string) => updateDraft(key, { text }),
  setComposerDraftContext: (key: string, context: ComposerDraft["context"]) =>
    updateDraft(key, { context }),
  replaceComposerDraftAttachments: (key: string, attachments: ComposerDraft["attachments"]) =>
    updateDraft(key, { attachments }),
  updateComposerDraftSettings: (key: string, settings: Partial<ComposerDraft>) =>
    updateDraft(key, settings),
  useStickyComposerModelSelection: () => null,
  setStickyComposerModelSelection: () => {},
  setStickyNewTaskProject: () => {},
  scheduleUnusedComposerAttachmentCleanup: () => {},
  clearComposerDraft: (key: string) => {
    const drafts = { ...appAtomRegistry.get(draftsAtom) };
    delete drafts[key];
    appAtomRegistry.set(draftsAtom, drafts);
  },
}));

import { scopedProjectKey } from "../../lib/scopedEntities";
const timestamp = "2026-10-04T00:00:00.000Z";
const environmentIds = ["first", "second", "third"].map((id) => EnvironmentId.make(id));
const [firstEnvironment, secondEnvironment, thirdEnvironment] = environmentIds;
const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: timestamp,
  models: [{ slug: "gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
};
const configs = new Map(
  environmentIds.map((id) => [
    id,
    {
      providers: [provider],
      settings: { ...DEFAULT_SERVER_SETTINGS, defaultThreadEnvMode: "local" },
      scratchWorkspaceRoot: `/scratch/${id}`,
    },
  ]),
);
function project(environmentId: EnvironmentId, scratch = true): EnvironmentProject {
  return {
    id: ProjectId.make(`${environmentId}-${scratch ? "scratch" : "repo"}`),
    environmentId,
    title: scratch ? "Scratch" : "Repository",
    workspaceRoot: scratch ? `/scratch/${environmentId}` : `/repo/${environmentId}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
const firstProject = project(firstEnvironment!);
const secondProject = project(secondEnvironment!);
const thirdProject = project(thirdEnvironment!);
const repositoryProject = project(firstEnvironment!, false);
const sessionAtom = Atom.make(AsyncResult.initial());
const projectsAtom = Atom.make<ReadonlyArray<EnvironmentProject>>([]).pipe(Atom.keepAlive);
const draftsAtom = Atom.make<Record<string, ComposerDraft>>({}).pipe(Atom.keepAlive);
const draftsLoadedAtom = Atom.make(true).pipe(Atom.keepAlive);
const queueAtom = Atom.make<Record<string, ReadonlyArray<QueuedThreadMessage>>>({}).pipe(
  Atom.keepAlive,
);
const emptyDraft: ComposerDraft = { text: "", attachments: [] };
let nextDraft = 0;
function readDraft(key: string) {
  return appAtomRegistry.get(draftsAtom)[key] ?? emptyDraft;
}
function updateDraft(key: string, patch: Partial<ComposerDraft>) {
  appAtomRegistry.set(draftsAtom, {
    ...appAtomRegistry.get(draftsAtom),
    [key]: { ...readDraft(key), ...patch },
  });
}
function createDraft(projectRef: { environmentId: EnvironmentId; projectId: ProjectId }) {
  const key = `new-task:${++nextDraft}`;
  updateDraft(key, { project: { ...projectRef, createdAt: timestamp } });
  return key;
}
const metadata = {
  threadId: "new-thread",
  commandId: "send",
  messageId: "new-message",
  createdAt: timestamp,
};
const pendingTask: QueuedThreadMessage = {
  environmentId: firstEnvironment!,
  threadId: ThreadId.make("queued-thread"),
  messageId: MessageId.make("queued-message"),
  commandId: CommandId.make("queued-command"),
  text: "Queued task",
  attachments: [],
  modelSelection: { instanceId: provider.instanceId, model: "gpt-5.4" },
  createdAt: timestamp,
  creation: {
    projectId: repositoryProject.id,
    workspaceMode: "local",
    branch: null,
    worktreePath: null,
  },
};
const NOTHING_SENDING = {
  connectedEnvironmentIds: new Set<EnvironmentId>(),
  operableEnvironmentIds: new Set<EnvironmentId>(),
  shellStatuses: new Map(),
  retryingMessageIds: {},
  heldMessageIds: {},
};

type NewTaskFlow = ReturnType<typeof useNewTaskFlow>;
interface TestDraftRoute {
  readonly key: string;
  readonly pickOnMount?: EnvironmentProject;
  readonly draft: {
    readonly requestId: string;
    readonly draftId?: string;
    readonly pendingTaskId?: string;
  };
}

let renderer: ReactTestRenderer | null = null;
let stack: ReadonlyArray<TestDraftRoute> = [];
const routeFlows = new Map<string, NewTaskFlow>();
/** The topmost draft route's flow. */
let flow: NewTaskFlow;
let pendingActions: ReturnType<typeof usePendingTaskListActions>;
const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) =>
  transport.navigate("Thread", params);
function Probe(props: {
  readonly routeKey: string;
  readonly top: boolean;
  readonly pickOnMount?: EnvironmentProject;
}) {
  const current = useNewTaskFlow();
  const actions = usePendingTaskListActions(selectThreadRoute);
  useLayoutEffect(() => {
    routeFlows.set(props.routeKey, current);
    if (props.top) {
      flow = current;
      pendingActions = actions;
    }
  }, [actions, current, props.routeKey, props.top]);
  // Mirrors the draft screen applying its route project on mount, before the provider's effects run.
  useEffect(() => {
    if (props.pickOnMount) current.setProject(props.pickOnMount);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- picks once on mount; setProject changes every render
  }, []);
  return null;
}
// Draft routes stay mounted under the ones pushed above them, as on the native stack.
function draftStack(routes: ReadonlyArray<TestDraftRoute>) {
  stack = routes;
  const top = routes.at(-1);
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <ServedNewTaskRouteProvider
        route={top && { key: top.key, params: { draft: top.draft } }}
        active
      >
        {routes.map((route) => (
          <NewTaskFlowProvider key={route.key} route={draftFlowRoute(route.key, route.draft)}>
            <Probe routeKey={route.key} top={route === top} pickOnMount={route.pickOnMount} />
          </NewTaskFlowProvider>
        ))}
      </ServedNewTaskRouteProvider>
    </RegistryContext.Provider>
  );
}
let routeCount = 0;
function draftRoute(draft?: { readonly draftId?: string; readonly pendingTaskId?: string }) {
  const key = `route-${++routeCount}`;
  return { key, draft: { requestId: key, ...draft } };
}
function pushDraftRoute(draft?: Parameters<typeof draftRoute>[0]) {
  renderer!.update(draftStack([...stack, draftRoute(draft)]));
}
function popDraftRoute() {
  renderer!.update(draftStack(stack.slice(0, -1)));
}
function coveredFlow(index = stack.length - 2): NewTaskFlow {
  return routeFlows.get(stack[index]!.key)!;
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  pruneNewTaskFlowStates({ routes: [] });
  transport.openScratch.mockReset();
  transport.prepareTriage.mockReset();
  transport.navigate.mockReset();
  transport.dispatch.mockReset();
  transport.goBack.mockReset();
  transport.navigationState.mockReset();
  transport.editorWrite.mockReset().mockResolvedValue(true);
  transport.listedFolders.mockReset().mockReturnValue(null);
  transport.refreshFolders.mockReset();
  transport.appActive.clear();
  transport.removePendingTask.mockReset().mockImplementation(async () => {
    appAtomRegistry.set(queueAtom, {});
    appAtomRegistry.set(draftsAtom, {});
    return true;
  });
  vi.mocked(Alert.alert).mockClear();
  nextDraft = 0;
  appAtomRegistry.set(projectsAtom, [firstProject, secondProject, thirdProject, repositoryProject]);
  appAtomRegistry.set(draftsAtom, {});
  appAtomRegistry.set(queueAtom, {});
  appAtomRegistry.set(editingQueuedMessageIdsAtom, {});
  await act(() => {
    renderer = create(draftStack([draftRoute()]));
  });
  await act(() => flow.setPrompt("Work in the selected environment"));
});
afterEach(async () => {
  await act(() => {
    if (renderer) {
      flow.finishEditingPendingTask();
      renderer.unmount();
    }
  });
  renderer = null;
  vi.unstubAllGlobals();
});

function beginSwitch(environmentId = secondEnvironment!) {
  const completion = Promise.withResolvers<AsyncResult.Success<EnvironmentProject>>();
  transport.openScratch.mockImplementationOnce(() => completion.promise);
  const switched = flow.switchEnvironment(environmentId);
  return {
    switched,
    complete: (destination = secondProject) => completion.resolve(AsyncResult.success(destination)),
  };
}

async function showPendingTaskDeletion() {
  const shown = Promise.withResolvers<void>();
  vi.mocked(Alert.alert).mockImplementationOnce(() => shown.resolve());
  const task = buildPendingQueuedTasks([pendingTask], NOTHING_SENDING)[0]!;
  pendingActions.confirmDeletePendingTask(task);
  await shown.promise;
}

async function deletePendingTask() {
  await showPendingTaskDeletion();
  const confirmation = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2];
  const deleteAction = confirmation?.find((action) => action.text === "Delete");
  if (!deleteAction?.onPress) throw new Error("Missing pending task deletion confirmation");
  deleteAction.onPress();
}

describe("pending task editor dismissal", () => {
  beforeEach(async () => {
    appAtomRegistry.set(queueAtom, { queued: [pendingTask] });
    await act(() => pushDraftRoute({ pendingTaskId: pendingTask.messageId }));
    expect(flow.editingPendingTask?.messageId).toBe(pendingTask.messageId);
  });

  it("opens a queued creation's reserved thread from the list", () => {
    const task = buildPendingQueuedTasks([pendingTask], NOTHING_SENDING)[0]!;
    pendingActions.openPendingTask(task);
    expect(transport.navigate).toHaveBeenCalledWith("Thread", {
      environmentId: pendingTask.environmentId,
      threadId: pendingTask.threadId,
    });
  });

  it("leaves the local thread after cancelling its pending creation", async () => {
    await act(() => pushDraftRoute());
    transport.navigationState.mockReturnValue({
      routes: [
        {
          name: "Thread",
          params: { environmentId: pendingTask.environmentId, threadId: pendingTask.threadId },
        },
      ],
    });
    await act(async () => deletePendingTask());
    expect(transport.goBack).toHaveBeenCalledOnce();
  });

  it("deletes a closed editor's unsendable draft without delivering the old prompt", async () => {
    const draftKey = flow.draftKey!;
    await act(() => flow.setPrompt(""));
    await act(() => pushDraftRoute());

    expect(coveredFlow().editingPendingTask).toBeNull();
    expect(readDraft(draftKey).text).toBe("");
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe("paused");
    expect(appAtomRegistry.get(queueAtom).queued).toEqual([pendingTask]);
    expect(transport.editorWrite).not.toHaveBeenCalled();

    await act(async () => deletePendingTask());
    expect(transport.removePendingTask).toHaveBeenCalledOnce();
    expect(appAtomRegistry.get(queueAtom)).toEqual({});
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBeUndefined();
    expect(vi.mocked(Alert.alert).mock.calls.map(([title]) => title)).toEqual([
      "Delete pending task?",
    ]);
  });

  it("holds a closed editor's task while its delete confirmation is open", async () => {
    await act(() => flow.setPrompt(""));
    await act(() => pushDraftRoute());
    await showPendingTaskDeletion();
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe(
      "deleting",
    );

    const cancel = vi
      .mocked(Alert.alert)
      .mock.calls.at(-1)?.[2]
      ?.find((action) => action.style === "cancel");
    cancel?.onPress?.();
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe("paused");
    expect(transport.removePendingTask).not.toHaveBeenCalled();
  });

  it("keeps deletion blocked while the task is actually open", () => {
    const task = buildPendingQueuedTasks([pendingTask], NOTHING_SENDING)[0]!;
    pendingActions.confirmDeletePendingTask(task);
    expect(transport.removePendingTask).not.toHaveBeenCalled();
    expect(vi.mocked(Alert.alert).mock.calls.map(([title]) => title)).toEqual([
      "Pending task is open",
    ]);
    expect(flow.prompt).toBe(pendingTask.text);
  });

  it("saves an edited pending task when another draft route covers it", async () => {
    await act(() => flow.setPrompt("Changed prompt"));
    await act(() => pushDraftRoute());

    expect(coveredFlow().editingPendingTask).toBeNull();
    expect(transport.editorWrite).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.objectContaining({ text: "Changed prompt" }) }),
    );
  });

  it("keeps a cleared pending task held when another draft route covers it", async () => {
    await act(() => flow.setPrompt(""));
    await act(() => pushDraftRoute());

    expect(coveredFlow().editingPendingTask).toBeNull();
    expect(transport.editorWrite).not.toHaveBeenCalled();
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe("paused");
  });

  it("reopens retained edits after a failed save", async () => {
    transport.editorWrite.mockResolvedValueOnce(false);
    await act(() => flow.setPrompt("Changed prompt"));
    await act(() => pushDraftRoute());
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe("paused");

    await act(() => popDraftRoute());
    expect(flow.editingPendingTask?.messageId).toBe(pendingTask.messageId);
    expect(flow.prompt).toBe("Changed prompt");
    expect(holdDeletingQueuedMessage(pendingTask.messageId)).toBe(false);
    await act(() => pushDraftRoute());
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBeUndefined();
  });

  it("does not let a dismissed editor's save release a deletion in progress", async () => {
    const save = Promise.withResolvers<boolean>();
    transport.editorWrite.mockReturnValueOnce(save.promise);
    await act(() => pushDraftRoute());
    expect(holdDeletingQueuedMessage(pendingTask.messageId)).toBe(true);
    await act(() => popDraftRoute());
    expect(flow.editingPendingTask).toBeNull();
    expect(transport.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { name: "NewTaskProject" } }),
    );
    await act(() => save.resolve(true));
    expect(holdEditingQueuedMessage(pendingTask.messageId)).toBe(false);

    releaseDeletingQueuedMessage(pendingTask.messageId, false);
    expect(holdEditingQueuedMessage(pendingTask.messageId)).toBe(true);
  });

  it("restores the stale-send hold when deleting retained edits fails", async () => {
    transport.removePendingTask.mockRejectedValueOnce(new Error("Outbox storage unavailable"));
    await act(() => flow.setPrompt(""));
    await act(() => pushDraftRoute());
    await act(async () => deletePendingTask());
    expect(appAtomRegistry.get(editingQueuedMessageIdsAtom)[pendingTask.messageId]).toBe("paused");
    expect(appAtomRegistry.get(queueAtom).queued).toEqual([pendingTask]);
    expect(vi.mocked(Alert.alert).mock.calls.at(-1)?.[0]).toBe("Could not delete pending task");
    await act(() => popDraftRoute());
    expect(flow.editingPendingTask?.messageId).toBe(pendingTask.messageId);
    expect(flow.prompt).toBe("");
  });
});

it("keeps a queued worktree task's repositories through an edit", async () => {
  const repositories = ["/repo/first/api", "/repo/first/web"];
  const worktreeTask: QueuedThreadMessage = {
    ...pendingTask,
    creation: { ...pendingTask.creation!, workspaceMode: "worktree", repositories },
  };
  appAtomRegistry.set(projectsAtom, [
    { ...repositoryProject, trackedFolders: [{ path: "/repo/first", name: "first" }] },
  ]);
  appAtomRegistry.set(queueAtom, { queued: [worktreeTask] });
  await act(() => pushDraftRoute({ pendingTaskId: worktreeTask.messageId }));
  await act(() => flow.setPrompt("Changed prompt"));
  await act(() => pushDraftRoute());

  expect(transport.editorWrite).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.objectContaining({
        text: "Changed prompt",
        creation: expect.objectContaining({ workspaceMode: "worktree", repositories }),
      }),
    }),
  );
});

it("keeps the draft on a project the screen picks as it mounts", async () => {
  await act(() => {
    renderer!.update(draftStack([...stack, { ...draftRoute(), pickOnMount: thirdProject }]));
  });
  expect(flow.selectedProject).toEqual(thirdProject);
  expect(readDraft(flow.draftKey!).project).toMatchObject({
    environmentId: thirdProject.environmentId,
    projectId: thirdProject.id,
  });
});

it.each(["new", "saved"])("blocks a %s draft after its project is removed", async (source) => {
  const route =
    source === "saved"
      ? draftRoute({
          draftId: createDraft({
            environmentId: firstProject.environmentId,
            projectId: firstProject.id,
          }),
        })
      : { ...draftRoute(), pickOnMount: firstProject };
  await act(() => {
    renderer!.update(draftStack([...stack, route]));
  });
  const draftId = flow.draftKey!;
  const text = "Update the billing logic in this repository";
  await act(() => updateDraft(draftId, { text }));
  expect(flow.selectedProject).toEqual(firstProject);
  await act(() => void flow.setProject(repositoryProject));
  expect(flow.selectedProject).toEqual(repositoryProject);
  expect(flow.buildPendingTaskMessage(metadata)?.creation?.projectId).toBe(repositoryProject.id);

  await act(() => appAtomRegistry.set(projectsAtom, [firstProject, secondProject, thirdProject]));

  expect(readDraft(draftId).project).toMatchObject({
    environmentId: repositoryProject.environmentId,
    projectId: repositoryProject.id,
  });
  expect(flow.buildPendingTaskMessage(metadata)).toBeNull();
  expect(flow.selectedProject).toBeNull();
  expect(flow.unopenableRouteDraft).toEqual({
    flowKey: flow.flowKey,
    kind: "pickProject",
    draftId,
  });
  expect(flow.prompt).toBe(text);

  await act(async () => {
    await flow.switchEnvironment(secondEnvironment!);
  });
  expect(flow.selectedProject).toBeNull();
  await act(() => void flow.setProject(firstProject));
  expect(flow.draftKey).toBe(draftId);
  expect(flow.unopenableRouteDraft).toBeNull();
  expect(flow.buildPendingTaskMessage(metadata)).toMatchObject({
    text,
    creation: { projectId: firstProject.id },
  });
});

it("selects the checkout an open draft moved to when its own was removed", async () => {
  const draftId = createDraft({
    environmentId: firstProject.environmentId,
    projectId: firstProject.id,
  });
  await act(() => pushDraftRoute({ draftId }));
  await act(() => {
    updateDraft(draftId, {
      project: {
        environmentId: secondProject.environmentId,
        projectId: secondProject.id,
        createdAt: timestamp,
      },
    });
    appAtomRegistry.set(projectsAtom, [secondProject, thirdProject]);
  });
  expect(flow.selectedProject).toEqual(secondProject);
  expect(flow.selectedProjectKey).toBe(
    scopedProjectKey(secondProject.environmentId, secondProject.id),
  );
});

it("keeps the first line's indentation in a multiline first message", async () => {
  const draftId = createDraft({
    environmentId: firstProject.environmentId,
    projectId: firstProject.id,
  });
  updateDraft(draftId, { text: '\n    if ready:\n        print("go")\n' });
  await act(() => pushDraftRoute({ draftId }));
  expect(flow.buildPendingTaskMessage(metadata)?.text).toBe('    if ready:\n        print("go")');
});

it("keeps a covered draft route on its own draft, project, and submission", async () => {
  await act(() => void flow.setProject(repositoryProject));
  const coveredDraft = flow.draftKey;
  const statusRequests = () => transport.gitStatus.mock.calls.map(([query]) => query.input.cwd);
  transport.gitStatus.mockClear();
  await act(() => pushDraftRoute());
  await act(() => {
    flow.setProject(secondProject);
    flow.setSubmitting(true);
  });
  expect(statusRequests()).not.toContain(repositoryProject.workspaceRoot);
  expect(flow.draftKey).not.toBe(coveredDraft);
  expect(coveredFlow()).toMatchObject({
    served: false,
    draftKey: coveredDraft,
    selectedProject: repositoryProject,
    submitting: false,
    prompt: "Work in the selected environment",
  });

  await act(() => popDraftRoute());
  expect(flow).toMatchObject({
    served: true,
    draftKey: coveredDraft,
    selectedProject: repositoryProject,
  });
  expect(statusRequests()).toContain(repositoryProject.workspaceRoot);
});

describe("new-task environment switching", () => {
  it("keeps the feedback description separate while changing the machine's playbook", async () => {
    const draftId = flow.draftKey!;
    await act(() => updateDraft(draftId, { triagePrompt: "Read the first playbook.", text: "" }));
    expect(flow.buildPendingTaskMessage(metadata)).toBeNull();
    transport.prepareTriage.mockResolvedValueOnce(
      AsyncResult.success({ prompt: "Read the second playbook." }),
    );
    await act(async () => {
      const pending = beginSwitch();
      updateDraft(draftId, { text: "The app froze" });
      pending.complete();
      expect(await pending.switched).toBe(true);
    });
    expect(flow.buildPendingTaskMessage(metadata)).toMatchObject({
      text: "The app froze",
      triagePrompt: "Read the second playbook.",
      environmentId: secondEnvironment,
    });
  });

  it("blocks an immediate submission before the pending switch rerenders", async () => {
    let pending!: ReturnType<typeof beginSwitch>;
    await act(() => {
      pending = beginSwitch();
      expect(flow.buildPendingTaskMessage(metadata)).toBeNull();
    });
    expect(flow.switchingToEnvironmentId).toBe(secondEnvironment);
    await act(async () => {
      pending.complete();
      expect(await pending.switched).toBe(true);
    });
    expect(flow.buildPendingTaskMessage(metadata)?.environmentId).toBe(secondEnvironment);
    expect(readDraft(flow.draftKey!).text).toBe("Work in the selected environment");
  });

  it.each(["next route", "project", "route draft", "pending-task", "submission"] as const)(
    "does not retarget after %s replaces the pending switch",
    async (action) => {
      const originalDraft = flow.draftKey!;
      let pending!: ReturnType<typeof beginSwitch>;
      await act(() => {
        pending = beginSwitch();
      });
      await act(() => {
        switch (action) {
          case "next route":
            pushDraftRoute();
            break;
          case "project":
            flow.setProject(repositoryProject);
            break;
          case "route draft": {
            const other = createDraft({
              environmentId: firstEnvironment!,
              projectId: repositoryProject.id,
            });
            updateDraft(other, { text: "Other draft" });
            pushDraftRoute({ draftId: other });
            break;
          }
          case "pending-task":
            appAtomRegistry.set(queueAtom, { queued: [pendingTask] });
            pushDraftRoute({ pendingTaskId: pendingTask.messageId });
            break;
          case "submission":
            flow.setSubmitting(true);
            break;
        }
      });
      const selectedProject = flow.selectedProject;
      const selectedDraft = flow.draftKey;
      await act(async () => {
        pending.complete();
        expect(await pending.switched).toBe(false);
      });
      expect(flow.selectedProject).toBe(selectedProject);
      expect(flow.draftKey).toBe(selectedDraft);
      expect(readDraft(originalDraft).project?.environmentId).toBe(firstEnvironment);
      expect(flow.switchingToEnvironmentId).toBeNull();
    },
  );

  it.each(["new draft", "edited pending task"])(
    "keeps a secret saved during a switch with the machine of a %s",
    async (kind) => {
      if (kind === "edited pending task") {
        appAtomRegistry.set(queueAtom, { queued: [pendingTask] });
        await act(() => pushDraftRoute({ pendingTaskId: pendingTask.messageId }));
        await act(() => void flow.setProject(firstProject));
      }
      const secret = pastedSecretReference("API_KEY", `/state/secrets/files/${"a".repeat(32)}`);
      await act(async () => {
        const pending = beginSwitch();
        flow.setPrompt(`use ${secret}`);
        pending.complete();
        expect(await pending.switched).toBe(false);
      });
      expect(flow.machineLocked).toBe(true);
      expect(flow.selectedEnvironmentId).toBe(firstEnvironment);
      expect(flow.setProject(thirdProject)).toBe(false);
      expect(await flow.switchEnvironment(thirdEnvironment!)).toBe(false);
      expect(flow.selectedEnvironmentId).toBe(firstEnvironment);
    },
  );

  it("does not retarget an unmounted flow's saved draft", async () => {
    const originalDraft = flow.draftKey!;
    let pending!: ReturnType<typeof beginSwitch>;
    await act(() => {
      pending = beginSwitch();
    });
    await act(() => {
      renderer?.unmount();
      renderer = null;
    });
    pending.complete();
    expect(await pending.switched).toBe(false);
    expect(readDraft(originalDraft).project?.environmentId).toBe(firstEnvironment);
  });

  it("keeps the latest cycle when Scratch lookups finish out of order", async () => {
    let second!: ReturnType<typeof beginSwitch>;
    let third!: ReturnType<typeof beginSwitch>;
    await act(() => {
      second = beginSwitch();
    });
    await act(() => {
      third = beginSwitch(thirdEnvironment!);
    });
    expect(flow.switchingToEnvironmentId).toBe(thirdEnvironment);
    await act(async () => {
      third.complete(thirdProject);
      expect(await third.switched).toBe(true);
    });
    await act(async () => {
      second.complete();
      expect(await second.switched).toBe(false);
    });
    expect(flow.buildPendingTaskMessage(metadata)?.environmentId).toBe(thirdEnvironment);
    expect(readDraft(flow.draftKey!).project?.projectId).toBe(thirdProject.id);
  });

  it("keeps submission blocked when an older lookup finishes first", async () => {
    let second!: ReturnType<typeof beginSwitch>;
    let third!: ReturnType<typeof beginSwitch>;
    await act(() => {
      second = beginSwitch();
    });
    await act(() => {
      third = beginSwitch(thirdEnvironment!);
    });
    await act(async () => {
      second.complete();
      expect(await second.switched).toBe(false);
    });
    expect(flow.switchingToEnvironmentId).toBe(thirdEnvironment);
    expect(flow.buildPendingTaskMessage(metadata)).toBeNull();
    await act(async () => {
      third.complete(thirdProject);
      expect(await third.switched).toBe(true);
    });
    expect(flow.buildPendingTaskMessage(metadata)?.environmentId).toBe(thirdEnvironment);
  });

  it("rejects environment switching while submitting", async () => {
    await act(async () => {
      flow.setSubmitting(true);
      expect(await flow.switchEnvironment(secondEnvironment!)).toBe(false);
    });
    expect(flow.selectedProject).toBe(firstProject);
    expect(transport.openScratch).not.toHaveBeenCalled();
  });

  it("invalidates a switch when the selected project disappears", async () => {
    const originalDraft = flow.draftKey!;
    let pending!: ReturnType<typeof beginSwitch>;
    await act(() => {
      pending = beginSwitch();
    });
    await act(() =>
      appAtomRegistry.set(projectsAtom, [repositoryProject, secondProject, thirdProject]),
    );
    expect(flow.selectedProject).toBeNull();
    await act(async () => {
      pending.complete();
      expect(await pending.switched).toBe(false);
    });
    expect(flow.selectedProject).toBeNull();
    expect(readDraft(originalDraft).project?.environmentId).toBe(firstEnvironment);
  });
});

it("saves the effort chosen in the picker over the previously remembered effort", async () => {
  const options = [{ id: "reasoningEffort", value: "high" }];
  const selection = { instanceId: provider.instanceId, model: "gpt-5.4" };
  transport.restoreModelOptions.mockReturnValueOnce({
    ...selection,
    options: [{ id: "reasoningEffort", value: "low" }],
  });
  await act(() => flow.setSelectedModelKey(`${provider.instanceId}:gpt-5.4`, options));
  expect(readDraft(flow.draftKey!).modelSelection).toEqual({ ...selection, options });
});
