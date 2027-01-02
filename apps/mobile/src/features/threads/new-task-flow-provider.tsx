import { ActiveNewTaskContext } from "../../state/active-new-task";
import { orderPinnedEnvironmentsFirst } from "@supaterm/client-runtime/state/presentation";
import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import { resolveNewThreadModelSelection } from "@supaterm/shared/usageLimits";
import { normalizeSelectionOptions } from "@supaterm/shared/model";
import { trimMessageText } from "@supaterm/shared/messageText";
import { subscribeAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import * as Dialog from "../../components/ui/Dialog";
import { CommonActions, useNavigation } from "@react-navigation/native";
import React, { useEffect, useEffectEvent, useLayoutEffect } from "react";

import {
  type EnvironmentId,
  CommandId,
  MessageId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { repositoryGroupingKeyOf } from "@supaterm/contracts/environment";
import type { ProviderOptionSelection } from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { type RuntimeMode, DEFAULT_RUNTIME_MODE } from "@supaterm/contracts/providerPolicy";
import { threadContextsOutsideEnvironment } from "@supaterm/shared/composerContextReferences";
import { isTriageDraft, retargetTriageDraft } from "@supaterm/client-runtime/state/triage-target";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";

import { useProjects, useServerConfigs } from "../../state/entities";
import { useLinkedEnvironments } from "../../state/peerLinks";
import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import {
  buildModelOptions,
  groupByProvider,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  resolveSelectableModelSelection,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useAtomValue } from "@effect/atom-react";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  type ComposerDraftWorkspaceSelection,
  clearComposerDraft,
  composerDraftsLoadedAtom,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  isComposerDraftEmpty,
  isNewTaskDraftKey,
  removeComposerDraftAttachment,
  replaceComposerDraftAttachments,
  newWorktreeBase,
  isDraftTiedToMachine,
  retargetNewTaskDraft,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  setComposerDraftContext,
  setStickyComposerModelSelection,
  setStickyNewTaskProject,
  updateComposerDraftSettings,
  useComposerDraft,
  useStickyComposerModelSelection,
} from "../../state/use-composer-drafts";
import {
  capturePendingTaskEditorWriteBaseline,
  flushPendingTaskEditorWrite,
} from "../../state/pending-task-editor-writes";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { useBranches, usePaginatedBranches } from "../../state/queries";
import { vcsEnvironment } from "../../state/vcs";
import {
  flattenQueuedThreadMessages,
  hasQueuedFollowUps,
  threadOutboxManager,
  type QueuedThreadMessage,
} from "../../state/thread-outbox";
import {
  holdEditingQueuedMessage,
  pauseEditingQueuedMessage,
  releaseEditingQueuedMessage,
  useThreadOutboxMessages,
} from "../../state/use-thread-outbox";
import {
  setPendingConnectionError,
  useRemoteConnectionStatus,
  useSavedRemoteConnections,
} from "../../state/use-remote-environment-registry";
import { availableScratchWorkspaceRoot } from "@supaterm/client-runtime/operations/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { readRefExists, type VcsRef } from "@supaterm/client-runtime/state/vcs";
import { buildHomeProjectScopes, type HomeProjectScope } from "../home/homeThreadList";
import { useProjectsInSidebarOrder } from "../home/projects-in-sidebar-order";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import {
  resolveNewTaskBranchWorktreePath,
  resolveNewTaskDraftWorkspace,
  resolveNewTaskLocalWorkspaceSelection,
} from "./new-task-context-presentation";
import {
  isSameRepository,
  resolveEnvironmentProjectMatch,
  workspaceFolderName,
} from "./new-task-project-selection";
import { useNewTaskProjectDefaults } from "./use-new-task-project-defaults";
import { resolveNewThreadRuntimeMode } from "./thread-settings-options";
import {
  INACTIVE_FLOW_KEY,
  type NewTaskEnvironmentSwitch,
  type NewTaskFlowRoute,
  type NewTaskFlowState,
  newTaskFlowRoute,
  newTaskFlowStateAtom,
  newTaskPendingKey,
  readNewTaskFlowState,
  resolveRouteDraft,
  type RouteDraftResolution,
  updateNewTaskFlowState,
} from "./new-task-flow-state";
import { useLaunchFresh } from "../../state/launch-fresh";
import { usePrepareTriage } from "../triage/usePrepareTriage";
import { useEnvironmentProjectsLoading } from "./use-environment-projects-loading";
import { useWorktreeRepositoryChoices } from "../../state/use-worktree-repository-choices";
import {
  resolveWorktreeRepositorySelection,
  type WorktreeRepositoryChoice,
  type WorktreeRepositorySelection,
} from "@supaterm/client-runtime/state/thread-repositories";
import { resolveDefaultWorktreeBaseBranch } from "../../lib/worktree-base-branch";
import { resolveProjectThreadCreationBranch } from "./projectThreadCreationValidation";
import { msg, useGT, useMessages, type M } from "gt-react-native";

type WorkspaceMode = "local" | "worktree";

function pendingTaskDraftKey(messageId: string): string {
  return `pending-task:${messageId}`;
}

// The message id owned by the currently active editing session, tracked
// across provider instances. An in-flight flush from a dismissed session
// consults it so it never drops the draft or releases the drain lock out from
// under a newer session editing the same task.
let activeEditingMessageId: string | null = null;

function findQueuedPendingTask(messageId: string): QueuedThreadMessage | null {
  const message = flattenQueuedThreadMessages(
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
  ).find((candidate) => candidate.messageId === messageId);
  return message?.creation !== undefined ? message : null;
}

function canMoveEditedPendingTask(
  editing: QueuedThreadMessage | null,
  environmentId: EnvironmentId,
  m: M,
): boolean {
  if (
    editing === null ||
    editing.environmentId === environmentId ||
    !hasQueuedFollowUps(
      appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
      editing,
    )
  ) {
    return true;
  }
  Dialog.alert(
    m(msg("Messages are queued behind this task")),
    m(msg("They wait on this machine, so the task stays here until they send.")),
  );
  return false;
}

type NewTaskFlowContextValue = {
  readonly projectScopes: ReadonlyArray<HomeProjectScope>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly workspaceMode: WorkspaceMode;
  readonly isGitRepo: boolean;
  readonly isGitRepoKnown: boolean;
  /** The project tracks a Git folder, so a worktree is possible without a Git project folder. */
  readonly tracksGitRepositories: boolean;
  /** The project's tracked Git folders; null while they load. */
  readonly worktreeRepositoryChoices: ReadonlyArray<WorktreeRepositoryChoice> | null;
  readonly refreshWorktreeRepositoryChoices: () => void;
  readonly worktreeRepositorySelection: WorktreeRepositorySelection;
  readonly setWorktreeRepositories: (repositoryPaths: ReadonlyArray<string>) => void;
  readonly canChooseWorkspace: boolean;
  readonly selectedBranchName: string | null;
  readonly defaultBaseBranchName: string | null;
  readonly selectedWorktreePath: string | null;
  /** Where the draft's agent will run: the selected worktree, else the project root. */
  readonly workspaceCwd: string | null;
  readonly startFromOrigin: boolean;
  readonly pullRequestReference: string | undefined;
  readonly draftKey: string | null;
  readonly editingPendingTask: QueuedThreadMessage | null;
  readonly prompt: string;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly submitting: boolean;
  readonly branchesLoading: boolean;
  readonly availableBranches: ReadonlyArray<VcsRef>;
  readonly currentCheckoutBranchName: string | null;
  readonly runtimeMode: RuntimeMode;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly isPinned: boolean;
  }>;
  readonly selectedProject: EnvironmentProject | null;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly isScratchDraft: boolean;
  readonly selectedModel: ModelSelection | null;
  readonly selectedModelOption: ModelOption | null;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly flowKey: string;
  /** Whether the stack serves this flow's route: it is the topmost draft route. */
  readonly served: boolean;
  /**
   * `group` is the group a new draft's thread joins; an existing draft keeps its own. Returns false
   * if the project needs a draft of its own, because a secret ties this one to its machine.
   */
  readonly setProject: (project: EnvironmentProject, group?: ThreadGroup) => boolean;
  /** The flow's project, read when a continuation resumes after an await. */
  readonly getSelectedProjectKey: () => string | null;
  /**
   * The route's draft cannot open: it is gone (`missing`) or only its project is (`pickProject`).
   * A newly created draft has no id in its route, so match the flow key.
   */
  readonly unopenableRouteDraft: {
    readonly flowKey: string;
    readonly draftId: string;
    readonly kind: "missing" | "pickProject";
  } | null;
  readonly switchEnvironment: (environmentId: EnvironmentId) => Promise<boolean>;
  readonly switchingToEnvironmentId: EnvironmentId | null;
  /** An edited pending task with follow-ups queued behind it stays on its machine. */
  readonly environmentPinned: boolean;
  /** The draft holds a saved secret, whose file only its current machine has. */
  readonly machineLocked: boolean;
  readonly setSelectedModelKey: (
    key: string | null,
    options?: ReadonlyArray<ProviderOptionSelection>,
  ) => void;
  readonly setWorkspaceMode: (mode: WorkspaceMode) => void;
  readonly selectBranch: (branch: VcsRef) => void;
  readonly setStartFromOrigin: (value: boolean) => void;
  readonly finishEditingPendingTask: () => void;
  readonly buildPendingTaskMessage: (
    metadata: TurnCommandMetadata,
    options?: {
      readonly currentCheckoutBranch?: string | null;
      readonly useDefaultBranch?: boolean;
      readonly withRecording?: boolean;
    },
  ) => QueuedThreadMessage | null;
  readonly setPrompt: (value: string) => void;
  readonly removeAttachment: (imageId: string) => void;
  readonly setSubmitting: (value: boolean) => void;
  readonly loadBranches: () => void;
  readonly setRuntimeMode: (value: RuntimeMode) => void;
  readonly setSelectedModelOptions: (
    value: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
};

const NewTaskFlowContext = React.createContext<NewTaskFlowContextValue | null>(null);

interface ServedNewTaskRoute {
  readonly route: NewTaskFlowRoute;
  /** No live Thread covers the route. */
  readonly active: boolean;
}

const ServedNewTaskRouteContext = React.createContext<ServedNewTaskRoute | null>(null);

/**
 * Names the topmost draft route on the stack. Its flow backs the pickers and
 * overlays above it, and the thread list highlights it while it is active.
 */
export function ServedNewTaskRouteProvider(
  props: React.PropsWithChildren<{
    readonly route: { readonly key: string; readonly params?: object } | undefined;
    readonly active: boolean;
  }>,
) {
  const route = props.route === undefined ? undefined : newTaskFlowRoute(props.route);
  const flow = useAtomValue(newTaskFlowStateAtom(route?.flowKey ?? INACTIVE_FLOW_KEY));
  const served = route === undefined ? null : { route, active: props.active };
  const activeNewTask =
    route !== undefined && props.active ? { pendingKey: newTaskPendingKey(route, flow) } : null;
  return (
    <ServedNewTaskRouteContext value={served}>
      <ActiveNewTaskContext value={activeNewTask}>{props.children}</ActiveNewTaskContext>
    </ServedNewTaskRouteContext>
  );
}

/** The flow of one draft Thread route, which owns its draft and pending-task edit. */
export function NewTaskFlowProvider(
  props: React.PropsWithChildren<{ readonly route: NewTaskFlowRoute }>,
) {
  const servedRoute = React.use(ServedNewTaskRouteContext);
  const served = servedRoute?.route.flowKey === props.route.flowKey;
  const value = useNewTaskFlowValue(props.route, {
    owner: true,
    served,
    active: served && servedRoute?.active === true,
  });
  return <NewTaskFlowContext value={value}>{props.children}</NewTaskFlowContext>;
}

/** The draft route's own flow. */
export function useNewTaskFlow() {
  const value = React.use(NewTaskFlowContext);
  if (value === null) {
    throw new Error("useNewTaskFlow must be used within NewTaskFlowProvider.");
  }
  return value;
}

/** The served draft route's flow, for the pickers and overlays stacked above it. */
export function useServedNewTaskFlow() {
  const servedRoute = React.use(ServedNewTaskRouteContext);
  return useNewTaskFlowValue(servedRoute?.route, {
    owner: false,
    served: servedRoute !== null,
    active: servedRoute?.active === true,
  });
}

/**
 * Derives a flow from its stored state. Only the route's own provider owns the
 * flow: it creates the draft and holds the pending-task edit while served.
 */
function useNewTaskFlowValue(
  route: NewTaskFlowRoute | undefined,
  instance: { readonly owner: boolean; readonly served: boolean; readonly active: boolean },
): NewTaskFlowContextValue {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const sidebarOrderedProjects = useProjectsInSidebarOrder(projects);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const groupingSettings = useMobileProjectGroupingSettings();

  const projectScopes = buildHomeProjectScopes(
    {
      projects: sidebarOrderedProjects,
      environmentId: null,
      projectGroupingMode: groupingSettings.sidebarProjectGroupingMode,
    },
    messages,
  );

  const flowKey = route?.flowKey ?? INACTIVE_FLOW_KEY;
  const routePendingTaskId = route?.pendingTaskId;
  // A route editing a queued task never binds a draft by id.
  const routeDraftId = routePendingTaskId === undefined ? route?.draftId : undefined;
  const ownsSession = instance.owner && instance.served;
  const createsDraft = instance.owner && instance.active;
  const storedFlowState = useAtomValue(newTaskFlowStateAtom(flowKey));
  const draftsLoaded = useAtomValue(composerDraftsLoadedAtom);
  // New drafts get their id when the user picks a project. Only reopened drafts
  // have it on the route. Both must keep checking their stamped project.
  const draftId = storedFlowState.draftKey ?? routeDraftId;
  const routeDraft = useComposerDraft(draftId ?? null);
  // Readiness of the environment the route's draft is stamped to; another
  // environment's projects loading first says nothing about it.
  const stampedEnvironmentId = routeDraft.project?.environmentId ?? null;
  const stampedEnvironmentLoading = useEnvironmentProjectsLoading(stampedEnvironmentId);
  const resolveRoute = (
    flow: NewTaskFlowState,
    loaded: boolean,
    stamp: Parameters<typeof resolveRouteDraft>[0]["stamp"],
  ): RouteDraftResolution =>
    resolveRouteDraft({
      flow,
      routeDraftId: draftId,
      draftsLoaded: loaded,
      stamp,
      projects,
      stampedEnvironmentLoading,
    });
  const routeDraftResolution = resolveRoute(storedFlowState, draftsLoaded, routeDraft.project);
  const flowState =
    routeDraftResolution.kind === "open" ? routeDraftResolution.flow : storedFlowState;
  const {
    environmentId: selectedEnvironmentIdOverride,
    draftKey: activeDraftKey,
    submitting,
  } = flowState;
  const editingPendingTask = flowState.editingPendingTask?.message ?? null;
  const switchingToEnvironmentId = flowState.environmentSwitch?.environmentId ?? null;
  // Continuations read the flow at use time, with the route's draft applied.
  const readFlow = (): NewTaskFlowState => {
    const stored = readNewTaskFlowState(flowKey);
    if (stored.draftKey !== null || routeDraftId === undefined) return stored;
    const resolution = resolveRoute(
      stored,
      appAtomRegistry.get(composerDraftsLoadedAtom),
      getComposerDraftSnapshot(routeDraftId).project,
    );
    return resolution.kind === "open" ? resolution.flow : stored;
  };
  // Every flow write stores the route's draft binding along with it, so the
  // binding outlives the draft's project stamp (submit clears it).
  const updateFlow = (patch: Partial<NewTaskFlowState>) =>
    updateNewTaskFlowState(flowKey, { ...readFlow(), ...patch });
  const readEditingPendingTask = () => readFlow().editingPendingTask?.message ?? null;
  // A draft's project stamp is the selection: picking a project writes it, and uploads and
  // the send read it, so the screen cannot show one project while the draft holds another.
  const draftStamp = routeDraft.project;
  const stampedProject =
    draftStamp === undefined
      ? undefined
      : projects.find(
          (project) =>
            project.environmentId === draftStamp.environmentId &&
            project.id === draftStamp.projectId,
        );
  const selectedProjectKey = stampedProject
    ? scopedProjectKey(stampedProject.environmentId, stampedProject.id)
    : flowState.projectKey;
  const selectedEnvironmentId =
    stampedProject?.environmentId ??
    (selectedEnvironmentIdOverride !== null &&
    projects.some((project) => project.environmentId === selectedEnvironmentIdOverride)
      ? selectedEnvironmentIdOverride
      : (projects[0]?.environmentId ?? null));

  const cancelEnvironmentSwitch = () => updateFlow({ environmentSwitch: null });
  const setSubmitting = (value: boolean) =>
    updateFlow({ submitting: value, ...(value ? { environmentSwitch: null } : {}) });

  const projectsForEnvironment = Function.pipe(
    projects,
    Arr.filter((project) => project.environmentId === selectedEnvironmentId),
  );

  const editingPendingProject = ((): EnvironmentProject | null => {
    const creation = editingPendingTask?.creation;
    if (!editingPendingTask || !creation) {
      return null;
    }
    return {
      environmentId: editingPendingTask.environmentId,
      id: creation.projectId,
      title: creation.projectTitle ?? gt`Unknown project`,
      workspaceRoot: creation.projectCwd ?? "",
      repositoryIdentity: null,
      defaultModelSelection: editingPendingTask.modelSelection ?? null,
      scripts: [],
      createdAt: editingPendingTask.createdAt,
      updatedAt: editingPendingTask.createdAt,
    };
  })();

  // A route draft still waiting for its environment, or for a project to replace
  // its removed one, has no project: the fallback could send it somewhere else.
  const routeDraftAwaitsProject =
    routeDraftResolution.kind === "pending" || routeDraftResolution.kind === "pickProject";
  const selectedProject = routeDraftAwaitsProject
    ? null
    : (stampedProject ??
      projectsForEnvironment.find(
        (project) => scopedProjectKey(project.environmentId, project.id) === selectedProjectKey,
      ) ??
      // While editing a queued task whose project shell is absent, keep the task
      // pinned to its own project — falling through to an arbitrary first
      // project would silently retarget it (and its reused turn identifiers).
      (editingPendingProject !== null &&
      selectedProjectKey ===
        scopedProjectKey(editingPendingProject.environmentId, editingPendingProject.id)
        ? editingPendingProject
        : (projectsForEnvironment[0] ?? null)));

  const linkedEnvironments = useLinkedEnvironments(selectedProject?.environmentId ?? null);
  const storedStickyModelSelection = useStickyComposerModelSelection();
  const modelSelectionNow = useNowMinuteMs();
  const projectDefaults = useNewTaskProjectDefaults(selectedProject);
  const retryFailedProjectFile = useEffectEvent(projectDefaults.retryFailedProjectFile);
  const openFlowProject =
    instance.active && selectedProject !== null
      ? `${flowKey}:${scopedProjectKey(selectedProject.environmentId, selectedProject.id)}`
      : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- this provider keeps the supaterm.json query mounted between drafts, so a failed read is retried when navigation opens a draft or its project changes
  useEffect(() => {
    if (openFlowProject !== null) retryFailedProjectFile();
  }, [openFlowProject]);
  const isScratchDraft = projectDefaults.isScratch;
  const serverConfigs = useServerConfigs();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  // A bound draft keeps its content while it waits for its project to be picked again.
  const selectedProjectDraftKey = editingPendingTask
    ? pendingTaskDraftKey(editingPendingTask.messageId)
    : selectedProject || routeDraftAwaitsProject
      ? activeDraftKey
      : null;
  const draftProjectKey = selectedProject
    ? scopedProjectKey(selectedProject.environmentId, selectedProject.id)
    : null;
  // A request belongs to the draft/project that started it, including when
  // catalog changes or unmounting replace that owner without a user action.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- abandons the in-flight environment switch when its owning draft or project changes, or the route stops being served or unmounts
  useLayoutEffect(() => {
    if (!ownsSession) return;
    return () => {
      const request = readNewTaskFlowState(flowKey).environmentSwitch;
      if (request?.draftKey === selectedProjectDraftKey && request.projectKey === draftProjectKey) {
        updateNewTaskFlowState(flowKey, { environmentSwitch: null });
      }
    };
  }, [flowKey, ownsSession, selectedProjectDraftKey, draftProjectKey]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- creates the persistent draft in the new-task flow store once a project is selected
  useEffect(() => {
    // A route that names a draft binds that draft, or returns to the picker.
    if (
      !createsDraft ||
      routeDraftId !== undefined ||
      activeDraftKey !== null ||
      editingPendingTask !== null ||
      selectedProject === null ||
      // The screen may have picked a project, and created its draft, earlier in this commit.
      readNewTaskFlowState(flowKey).draftKey !== null
    ) {
      return;
    }
    updateNewTaskFlowState(flowKey, {
      draftKey: createNewTaskDraft({
        environmentId: selectedProject.environmentId,
        projectId: selectedProject.id,
      }),
    });
  }, [activeDraftKey, createsDraft, editingPendingTask, flowKey, selectedProject, routeDraftId]);
  const selectedProjectDraft = useComposerDraft(selectedProjectDraftKey);
  const prompt = selectedProjectDraft.text;
  const machineLocked = pastedSecretReferenceFiles(prompt).length > 0;
  const attachments = selectedProjectDraft.attachments;
  const projectGitStatus = useEnvironmentQuery(
    instance.served && selectedProject !== null && selectedProject.workspaceRoot !== ""
      ? vcsEnvironment.status({
          environmentId: selectedProject.environmentId,
          input: { cwd: selectedProject.workspaceRoot },
        })
      : null,
  );
  const currentCheckoutBranchName = projectGitStatus.data?.refName ?? null;
  // The unfiltered ref list also provides repository capability while offline.
  const projectBranches = useBranches({
    environmentId: selectedProject?.environmentId ?? null,
    cwd: selectedProject?.workspaceRoot || null,
  });
  const knownIsGitRepo = projectGitStatus.data?.isRepo ?? projectBranches.data?.isRepo ?? null;
  const isGitRepo = knownIsGitRepo ?? true;
  const {
    choices: worktreeRepositoryChoices,
    tracksGitRepositories,
    refresh: refreshWorktreeRepositoryChoices,
  } = useWorktreeRepositoryChoices(selectedProject, instance.served);
  const projectSettings = projectDefaults.projectSettings;
  const canChooseWorkspace = !isScratchDraft;
  const defaultWorkspaceMode: WorkspaceMode = projectDefaults.defaultWorkspaceMode;
  const branchState = usePaginatedBranches({
    environmentId: selectedProject?.environmentId ?? null,
    cwd: selectedProject?.workspaceRoot || null,
  });
  const branchesLoading = branchState.isPending && branchState.data === null;
  const allBranchRefs = branchState.refs;
  const defaultBaseBranchName = resolveDefaultWorktreeBaseBranch(allBranchRefs);
  const availableBranches = Function.pipe(
    allBranchRefs,
    Arr.filter((branch) => !branch.isRemote),
  );

  const resolveWorkspaceSelection = (selection: ComposerDraftWorkspaceSelection | undefined) =>
    resolveNewTaskDraftWorkspace({
      selection,
      canChooseWorkspace,
      defaultMode: defaultWorkspaceMode,
      defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
      isGitRepo,
      tracksGitRepositories,
      branches: allBranchRefs,
      projectCwd: selectedProject?.workspaceRoot ?? null,
    });
  const workspaceSelection = resolveWorkspaceSelection(selectedProjectDraft.workspaceSelection);
  const workspaceMode = workspaceSelection.mode;
  const selectedBranchName = workspaceSelection.branch;
  const selectedWorktreePath = workspaceSelection.worktreePath;
  // A new worktree does not exist yet, so the project root stands in for it.
  const workspaceCwd =
    (workspaceMode === "worktree"
      ? selectedProject?.workspaceRoot
      : (selectedWorktreePath ?? selectedProject?.workspaceRoot)) || null;
  const selectedEnvironmentServerConfig = serverConfigForCwd(
    projectDefaults.serverConfig,
    workspaceCwd,
  );
  // Keep the user's explicit choice separate from the resolved display value:
  // only the explicit flag is ever written back to the draft, so the resolved
  // value keeps tracking the server setting when the config loads late.
  const draftStartFromOrigin = selectedProjectDraft.workspaceSelection?.startFromOrigin;
  const draftRepositories = workspaceSelection.repositories;
  const worktreeRepositorySelection = resolveWorktreeRepositorySelection(
    { choices: worktreeRepositoryChoices, chosen: draftRepositories },
    messages,
  );
  const startFromOrigin =
    isGitRepo && (draftStartFromOrigin ?? projectSettings.settings.newWorktreesStartFromOrigin);
  const defaultRuntimeMode = editingPendingTask
    ? (editingPendingTask.runtimeMode ?? DEFAULT_RUNTIME_MODE)
    : projectSettings.settings.defaultRuntimeMode;
  const runtimeMode = resolveNewThreadRuntimeMode(
    selectedProjectDraft.runtimeMode,
    defaultRuntimeMode,
    projectDefaults.serverConfig?.managedPolicy,
  );

  // Antigravity keeps unavailable selections so sign-out or a catalog change
  // cannot switch the user's model.
  const draftModelSelection = resolveSelectableModelSelection(
    selectedEnvironmentServerConfig,
    selectedProjectDraft.modelSelection ?? null,
    selectedProject?.id ?? null,
  );
  const projectDefaultModelSelection = resolveDefaultableModelSelection(
    selectedEnvironmentServerConfig,
    projectSettings.settings.defaultModelSelection,
    selectedProject?.id ?? null,
  );
  const stickyModelSelection = resolveDefaultableModelSelection(
    selectedEnvironmentServerConfig,
    storedStickyModelSelection,
    selectedProject?.id ?? null,
  );
  const modelOptions = buildModelOptions(
    selectedEnvironmentServerConfig,
    draftModelSelection ?? projectDefaultModelSelection ?? stickyModelSelection,
    undefined,
    selectedProject?.id ?? null,
  );

  const selectedDefaultModel = resolveNewTaskModelSelection({
    draftSelection: draftModelSelection,
    projectDefaultSelection: projectDefaultModelSelection,
    stickySelection: stickyModelSelection,
    modelOptions,
  });
  const selectedModel = resolveNewThreadModelSelection({
    defaultSelection: selectedDefaultModel,
    explicitSelection:
      draftModelSelection ?? (projectDefaultModelSelection ? null : stickyModelSelection),
    fallbackSelection: selectedEnvironmentServerConfig?.settings.fallbackModelSelection ?? null,
    providers: selectedEnvironmentServerConfig?.providers ?? [],
    ...(selectedEnvironmentServerConfig
      ? { settings: selectedEnvironmentServerConfig.settings }
      : {}),
    projectId: selectedProject?.id ?? null,
    now: modelSelectionNow,
  }).selection;

  const selectedModelOption =
    modelOptions.find(
      (option) =>
        selectedModel &&
        option.selection.instanceId === selectedModel.instanceId &&
        option.selection.model === selectedModel.model,
    ) ?? null;
  const setSelectedModelKey = (
    key: string | null,
    options?: ReadonlyArray<ProviderOptionSelection>,
  ) => {
    if (!key || !selectedProjectDraftKey) {
      return;
    }
    const option = modelOptions.find((candidate) => candidate.key === key);
    if (!option) {
      return;
    }
    const selection = normalizeSelectionOptions(
      options ? { ...option.selection, options } : withRememberedModelOptions(option.selection),
      option.providerDriver,
      option.capabilities,
      selectedModel,
    );
    rememberModelOptions(selection);
    updateComposerDraftSettings(selectedProjectDraftKey, { modelSelection: selection });
    setStickyComposerModelSelection(selection);
  };
  const setSelectedModelOptions = (options: ReadonlyArray<ProviderOptionSelection> | undefined) => {
    if (!selectedModel || !selectedProjectDraftKey) {
      return;
    }
    const nextSelection: ModelSelection = options
      ? { ...selectedModel, options }
      : {
          instanceId: selectedModel.instanceId,
          model: selectedModel.model,
        };
    rememberModelOptions(nextSelection);
    updateComposerDraftSettings(selectedProjectDraftKey, {
      modelSelection: nextSelection,
    });
    setStickyComposerModelSelection(nextSelection);
  };

  const providerGroups = groupByProvider(modelOptions);
  const setPrompt = (value: string) => {
    if (!selectedProjectDraftKey) {
      return;
    }
    setComposerDraftText(selectedProjectDraftKey, value);
  };
  const removeAttachment = (imageId: string) => {
    if (!selectedProjectDraftKey) {
      return;
    }
    removeComposerDraftAttachment(selectedProjectDraftKey, imageId);
  };

  const isTiedToAnotherMachine = (environmentId: EnvironmentId): boolean => {
    const flow = readFlow();
    const editing = flow.editingPendingTask?.message;
    const draftKey = editing ? pendingTaskDraftKey(editing.messageId) : flow.draftKey;
    if (draftKey === null) return false;
    const current = editing
      ? flow.environmentId
      : getComposerDraftSnapshot(draftKey).project?.environmentId;
    return current != null && current !== environmentId && isDraftTiedToMachine(draftKey);
  };

  // An edited pending task keeps its own draft; anything else gets a new-task draft.
  const carryDraftContentTo = (
    project: EnvironmentProject,
    options?: Parameters<typeof retargetNewTaskDraft>[2],
    group?: ThreadGroup,
  ): string | null => {
    const target = { environmentId: project.environmentId, projectId: project.id };
    const flow = readFlow();
    if (flow.draftKey !== null && isNewTaskDraftKey(flow.draftKey)) {
      retargetNewTaskDraft(flow.draftKey, target, options);
      return flow.draftKey;
    }
    return flow.editingPendingTask ? flow.draftKey : createNewTaskDraft(target, group);
  };

  const setProject = (project: EnvironmentProject, group?: ThreadGroup): boolean => {
    if (!canMoveEditedPendingTask(readEditingPendingTask(), project.environmentId, messages))
      return true;
    if (isTiedToAnotherMachine(project.environmentId)) return false;
    setStickyNewTaskProject({ environmentId: project.environmentId, projectId: project.id });
    updateFlow({
      draftKey: carryDraftContentTo(project, undefined, group),
      environmentId: project.environmentId,
      projectKey: scopedProjectKey(project.environmentId, project.id),
      environmentSwitch: null,
    });
    return true;
  };

  const selectEnvironment = (environmentId: EnvironmentId) => {
    const match = resolveEnvironmentProjectMatch(
      projects.filter((project) => project.environmentId === environmentId),
      selectedProject,
    );
    if (match) {
      setStickyNewTaskProject({
        environmentId: match.environmentId,
        projectId: match.id,
      });
    }
    const draftKey = match
      ? carryDraftContentTo(match, {
          // A name or title match may be another repository, which must not receive the PR checkout.
          keepPullRequestWorkspace: isSameRepository(match, selectedProject),
          keepWorktreeBase: true,
        })
      : readFlow().draftKey;
    updateFlow({
      draftKey,
      environmentId,
      projectKey: match ? scopedProjectKey(match.environmentId, match.id) : null,
      environmentSwitch: null,
    });
    const base =
      match && draftKey !== null
        ? newWorktreeBase(getComposerDraftSnapshot(draftKey).workspaceSelection)
        : null;
    if (!match || draftKey === null || base === null || match.workspaceRoot === "") return;
    // A base the destination lacks falls back to its default branch.
    void readRefExists(appAtomRegistry, vcsEnvironment.readRefs, {
      environmentId: match.environmentId,
      cwd: match.workspaceRoot,
      name: base,
    }).then((exists) => {
      const { project, workspaceSelection } = getComposerDraftSnapshot(draftKey);
      if (
        exists !== false ||
        workspaceSelection === undefined ||
        project?.environmentId !== match.environmentId ||
        project.projectId !== match.id ||
        newWorktreeBase(workspaceSelection) !== base
      )
        return;
      updateComposerDraftSettings(draftKey, {
        workspaceSelection: { ...workspaceSelection, branch: null },
      });
    });
  };

  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const prepareTriage = usePrepareTriage();
  const switchEnvironment = async (environmentId: EnvironmentId): Promise<boolean> => {
    if (readFlow().submitting) return false;
    if (!canMoveEditedPendingTask(readEditingPendingTask(), environmentId, messages)) return false;
    if (routeDraftAwaitsProject || environmentId === selectedEnvironmentId) {
      cancelEnvironmentSwitch();
      return true;
    }
    if (isTiedToAnotherMachine(environmentId)) return false;
    if (!isScratchDraft) {
      selectEnvironment(environmentId);
      return true;
    }
    const request: NewTaskEnvironmentSwitch = {
      environmentId,
      draftKey: selectedProjectDraftKey,
      projectKey: draftProjectKey,
    };
    updateFlow({ environmentSwitch: request });
    // A triage draft takes its session along: the playbook and context files
    // exist only on the machine that prepared them.
    const { draftKey } = request;
    const draft = draftKey === null ? null : getComposerDraftSnapshot(draftKey);
    const triage =
      draft && isTriageDraft(draft.text, draft.triagePrompt)
        ? await prepareTriage(environmentId)
        : null;
    const result =
      triage?._tag === "Failure" ? triage : await openScratch({ environmentId, input: {} });
    if (readFlow().environmentSwitch !== request) return false;
    cancelEnvironmentSwitch();
    if (result._tag === "Success") {
      // A secret saved, or still saving, since this started keeps the draft where it is.
      if (!setProject(result.value)) return false;
      if (triage?._tag === "Success" && draftKey !== null) {
        const current = getComposerDraftSnapshot(draftKey);
        const update = retargetTriageDraft(current.text, current.triagePrompt, triage.value.prompt);
        if (update?.triagePrompt)
          updateComposerDraftSettings(draftKey, { triagePrompt: update.triagePrompt });
        if (update?.text !== undefined) setComposerDraftText(draftKey, update.text);
      }
      return true;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        messages(msg("Could not switch machine")),
        error instanceof Error
          ? error.message
          : triage?._tag === "Failure"
            ? messages(msg("The server could not prepare triage."))
            : messages(msg("The folder for threads without a project could not be created.")),
      );
    }
    return false;
  };

  const setWorkspaceMode = (mode: WorkspaceMode) => {
    if (!selectedProjectDraftKey) {
      return;
    }
    if (!selectedProject) {
      return;
    }
    const localSelection = resolveNewTaskLocalWorkspaceSelection({
      branches: availableBranches,
    });
    updateComposerDraftSettings(selectedProjectDraftKey, {
      workspaceSelection: {
        mode,
        branch: mode === "local" ? localSelection.branch : selectedBranchName,
        worktreePath: mode === "local" ? localSelection.worktreePath : selectedWorktreePath,
        ...(draftStartFromOrigin !== undefined ? { startFromOrigin: draftStartFromOrigin } : {}),
        ...(draftRepositories !== undefined ? { repositories: draftRepositories } : {}),
        // Refs have not named the current branch yet; the selection follows it.
        ...(mode === "local" && localSelection.awaitsCurrentBranch
          ? { followsCurrentCheckout: true }
          : {}),
      },
    });
  };

  const selectBranch = (branch: VcsRef) => {
    if (!selectedProject || !selectedProjectDraftKey) {
      return;
    }
    updateComposerDraftSettings(selectedProjectDraftKey, {
      workspaceSelection: {
        mode: workspaceMode,
        branch: branch.name,
        worktreePath: resolveNewTaskBranchWorktreePath({
          workspaceMode,
          projectCwd: selectedProject.workspaceRoot,
          branchWorktreePath: branch.worktreePath,
        }),
        ...(draftStartFromOrigin !== undefined ? { startFromOrigin: draftStartFromOrigin } : {}),
        ...(draftRepositories !== undefined ? { repositories: draftRepositories } : {}),
      },
    });
  };

  const setStartFromOrigin = (value: boolean) => {
    if (!selectedProjectDraftKey) {
      return;
    }
    updateComposerDraftSettings(selectedProjectDraftKey, {
      workspaceSelection: {
        mode: workspaceMode,
        branch: selectedBranchName,
        worktreePath: selectedWorktreePath,
        startFromOrigin: value,
        ...(draftRepositories !== undefined ? { repositories: draftRepositories } : {}),
        ...(selectedBranchName === null && workspaceSelection.followsCurrentCheckout
          ? { followsCurrentCheckout: true }
          : {}),
      },
    });
  };

  const setWorktreeRepositories = (repositoryPaths: ReadonlyArray<string>) => {
    if (!selectedProjectDraftKey) {
      return;
    }
    // The stored selection, not the resolved one: a derived base branch stays derived.
    const stored = canChooseWorkspace ? selectedProjectDraft.workspaceSelection : undefined;
    updateComposerDraftSettings(selectedProjectDraftKey, {
      workspaceSelection: {
        ...(stored ?? { mode: workspaceMode, branch: null, worktreePath: null }),
        repositories: repositoryPaths,
      },
    });
  };

  const refreshBranches = branchState.refresh;
  const loadBranches = () => {
    if (!selectedProject) {
      return;
    }
    setPendingConnectionError(null);
    refreshBranches();
  };

  const setRuntimeMode = (value: RuntimeMode) => {
    if (selectedProjectDraftKey) {
      updateComposerDraftSettings(selectedProjectDraftKey, { runtimeMode: value });
    }
  };
  const beginEditingPendingTask = (messageId: string): boolean => {
    const message = findQueuedPendingTask(messageId);
    if (!message?.creation || message.unconfirmed || !holdEditingQueuedMessage(message.messageId)) {
      return false;
    }
    const draftKey = pendingTaskDraftKey(message.messageId);
    if (isComposerDraftEmpty(getComposerDraftSnapshot(draftKey))) {
      setComposerDraftText(draftKey, message.text);
      setComposerDraftContext(draftKey, message.context);
      replaceComposerDraftAttachments(draftKey, message.attachments);
      updateComposerDraftSettings(draftKey, {
        triagePrompt: message.triagePrompt,
        modelSelection: message.modelSelection,
        runtimeMode: message.runtimeMode,
        workspaceSelection: {
          mode: message.creation.workspaceMode,
          branch: message.creation.branch,
          worktreePath: message.creation.worktreePath,
          startFromOrigin: message.creation.startFromOrigin ?? false,
          pullRequestReference: message.creation.pullRequestReference,
          ...(message.creation.repositories !== undefined
            ? { repositories: message.creation.repositories }
            : {}),
        },
      });
    }
    activeEditingMessageId = message.messageId;
    updateFlow({
      environmentId: message.environmentId,
      projectKey: scopedProjectKey(message.environmentId, message.creation.projectId),
      editingPendingTask: {
        message,
        baseline: capturePendingTaskEditorWriteBaseline(message.messageId),
      },
      environmentSwitch: null,
    });
    return true;
  };

  const worktreeCreation = (chosen: ReadonlyArray<string> | undefined) => {
    const repositories = resolveWorktreeRepositorySelection(
      {
        choices: worktreeRepositoryChoices,
        chosen,
      },
      messages,
    ).strategyRepositories;
    return {
      ...(repositories === undefined
        ? {}
        : { repositories: repositories.map((repository) => repository.path) }),
      ...(isGitRepo ? {} : { startsFromRepositoryDefaults: true }),
    };
  };

  const buildPendingTaskMessage = (
    metadata: TurnCommandMetadata,
    options?: {
      readonly currentCheckoutBranch?: string | null;
      readonly useDefaultBranch?: boolean;
      readonly withRecording?: boolean;
    },
  ): QueuedThreadMessage | null => {
    // Read the request synchronously: a keyboard send can arrive before
    // React has rendered the pending switch's disabled composer controls.
    if (readFlow().environmentSwitch !== null) return null;
    if (!selectedProject || !selectedProjectDraftKey) {
      return null;
    }
    const draft = getComposerDraftSnapshot(selectedProjectDraftKey);
    const text = trimMessageText(draft.text);
    const draftModelSelection =
      resolveSelectableModelSelection(
        selectedEnvironmentServerConfig,
        draft.modelSelection ?? null,
        selectedProject.id,
      ) ?? selectedModel;
    if (
      (text.length === 0 && draft.attachments.length === 0 && !options?.withRecording) ||
      !draftModelSelection
    ) {
      return null;
    }
    if (
      threadContextsOutsideEnvironment({
        text: draft.text,
        records: draft.context?.records ?? [],
        environmentId: selectedProject.environmentId,
        linkedEnvironments,
      }).length > 0
    ) {
      return null;
    }
    const workspaceSelection = resolveWorkspaceSelection(draft.workspaceSelection);
    const mode = workspaceSelection.mode;
    const branch = resolveProjectThreadCreationBranch({
      workspaceMode: mode,
      selectedBranch:
        workspaceSelection.branch ?? (mode === "worktree" ? defaultBaseBranchName : null),
      currentCheckoutBranch: options?.currentCheckoutBranch ?? null,
    });
    // When the selection is the stand-in built from the queued snapshot,
    // persist the original (possibly absent) snapshot values — the
    // stand-in's placeholder title/workspaceRoot must never be written back
    // as if they were real project metadata.
    const usingPendingSnapshot = selectedProject === editingPendingProject;
    const projectTitle = usingPendingSnapshot
      ? editingPendingTask?.creation?.projectTitle
      : selectedProject.title;
    const projectCwd = usingPendingSnapshot
      ? editingPendingTask?.creation?.projectCwd
      : selectedProject.workspaceRoot;
    return {
      environmentId: selectedProject.environmentId,
      threadId: ThreadId.make(metadata.threadId),
      messageId: MessageId.make(metadata.messageId),
      commandId: CommandId.make(metadata.commandId),
      text,
      triagePrompt: draft.triagePrompt,
      attachments: draft.attachments,
      context: draft.context,
      modelSelection: draftModelSelection,
      runtimeMode: resolveNewThreadRuntimeMode(
        draft.runtimeMode,
        defaultRuntimeMode,
        projectDefaults.serverConfig?.managedPolicy,
      ),
      creation: {
        projectId: selectedProject.id,
        ...(projectTitle !== undefined ? { projectTitle } : {}),
        ...(projectCwd !== undefined ? { projectCwd } : {}),
        workspaceMode: mode,
        ...(mode === "worktree" && workspaceSelection.pullRequestReference
          ? { pullRequestReference: workspaceSelection.pullRequestReference }
          : {}),
        branch,
        ...(mode === "worktree" &&
        !branch &&
        (options?.useDefaultBranch || editingPendingTask?.creation?.useDefaultBranch)
          ? { useDefaultBranch: true as const }
          : {}),
        worktreePath: mode === "worktree" ? null : workspaceSelection.worktreePath,
        ...((workspaceSelection.startFromOrigin ?? startFromOrigin)
          ? { startFromOrigin: true }
          : {}),
        ...(mode === "worktree" ? worktreeCreation(workspaceSelection.repositories) : {}),
        ...(draft.captain && selectedEnvironmentServerConfig?.settings.captainsEnabled
          ? { captain: true }
          : {}),
        ...(draft.group ? { group: draft.group } : {}),
      },
      ...(isNewTaskDraftKey(selectedProjectDraftKey)
        ? { sourceDraftKey: selectedProjectDraftKey }
        : {}),
      createdAt: metadata.createdAt,
    };
  };

  const finishEditingPendingTask = () => {
    const editing = readEditingPendingTask();
    updateFlow({ editingPendingTask: null, environmentSwitch: null });
    if (editing) {
      if (activeEditingMessageId === editing.messageId) {
        activeEditingMessageId = null;
      }
      clearComposerDraft(pendingTaskDraftKey(editing.messageId));
      releaseEditingQueuedMessage(editing.messageId);
      scheduleUnusedComposerAttachmentCleanup(editing.attachments);
    }
  };

  // If the queued task disappears mid-edit (deleted from the list, or
  // delivered), end the editing session immediately without saving — a later
  // flush must not resurrect it, and the composer should fall back to the
  // regular per-project draft.
  const queuedMessagesByThreadKey = useThreadOutboxMessages();
  const environmentPinned =
    editingPendingTask !== null &&
    hasQueuedFollowUps(queuedMessagesByThreadKey, editingPendingTask);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ends the pending task edit once the thread outbox no longer holds the queued message
  useEffect(() => {
    if (!ownsSession || !editingPendingTask) {
      return;
    }
    const stillQueued = flattenQueuedThreadMessages(queuedMessagesByThreadKey).some(
      (candidate) => candidate.messageId === editingPendingTask.messageId,
    );
    if (!stillQueued) {
      finishEditingPendingTask();
    }
  }, [editingPendingTask, finishEditingPendingTask, ownsSession, queuedMessagesByThreadKey]);

  const navigation = useNavigation();
  const openEditingSession = useEffectEvent((messageId: string) => {
    if (!beginEditingPendingTask(messageId)) {
      navigation.dispatch(CommonActions.navigate("NewTaskProject"));
    }
  });
  const saveEditingSession = useEffectEvent(() => {
    const session = readFlow().editingPendingTask;
    if (!session) {
      return;
    }
    const editing = session.message;
    updateFlow({ editingPendingTask: null });
    if (activeEditingMessageId === editing.messageId) {
      activeEditingMessageId = null;
    }
    pauseEditingQueuedMessage(editing.messageId);

    const message = buildPendingTaskMessage({
      threadId: editing.threadId,
      commandId: editing.commandId,
      messageId: editing.messageId,
      createdAt: editing.createdAt,
    });

    if (!message) {
      // The edits are currently unsendable (e.g. the prompt was cleared).
      // Keep both the draft and the drain lock: the stale queued payload
      // must not auto-send content the user just removed, and reopening the
      // task resumes from the saved draft.
      return;
    }

    // The write handoff lets a reopened editor follow this editor's pending
    // save. Its CAS still rejects unrelated queue edits, deletes, and
    // deliveries, so the flush cannot resurrect or overwrite them.
    void flushPendingTaskEditorWrite({
      message,
      baseline: session.baseline,
      draftKey: pendingTaskDraftKey(editing.messageId),
    })
      .then((savedDraftStillCurrent) => {
        if (activeEditingMessageId === editing.messageId) {
          return;
        }
        if (!savedDraftStillCurrent) {
          return;
        }
        clearComposerDraft(pendingTaskDraftKey(editing.messageId));
        releaseEditingQueuedMessage(editing.messageId);
        scheduleUnusedComposerAttachmentCleanup(editing.attachments);
      })
      .catch((error) => {
        // Keep the drain lock and the draft: delivering the stale payload
        // would silently drop the newer edits. Reopening the task retries.
        console.warn("[new-task] failed to save edited pending task", error);
      });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- edits the route's queued task while the stack serves the route, saving it when another draft route covers this one or it leaves, and resuming when it is served again
  useEffect(() => {
    if (!ownsSession || !routePendingTaskId) return;
    openEditingSession(routePendingTaskId);
    return () => saveEditingSession();
  }, [ownsSession, routePendingTaskId]);

  const scratchEnvironments = connectedEnvironments.filter(
    (environment) =>
      availableScratchWorkspaceRoot({
        environmentId: environment.environmentId,
        connectionPhase: environment.connectionState,
        serverConfig: serverConfigs.get(environment.environmentId),
        projects,
      }) !== null,
  );

  const selectedRepositoryKey = selectedProject?.repositoryIdentity
    ? repositoryGroupingKeyOf(selectedProject.repositoryIdentity)
    : null;
  const selectedWorkspaceBasename = selectedProject
    ? workspaceFolderName(selectedProject.workspaceRoot)
    : null;
  const selectedProjectTitle = selectedProject?.title ?? null;
  const environments = (() => {
    if (isScratchDraft) {
      return scratchEnvironments.map((environment) => ({
        environmentId: environment.environmentId,
        environmentLabel: environment.environmentLabel,
        isPinned: environment.isPinned,
      }));
    }
    const pinnedById = new Map(
      connectedEnvironments.map((environment) => [environment.environmentId, environment.isPinned]),
    );
    const seen = new Set<EnvironmentId>();
    const result: Array<{
      readonly environmentId: EnvironmentId;
      readonly environmentLabel: string;
      readonly isPinned: boolean;
    }> = [];
    const hostsSelectedRepository = (project: EnvironmentProject) => {
      if (selectedRepositoryKey === null && selectedWorkspaceBasename === null) {
        return true;
      }
      const projectKey = project.repositoryIdentity
        ? repositoryGroupingKeyOf(project.repositoryIdentity)
        : null;
      if (selectedRepositoryKey !== null && projectKey !== null) {
        return projectKey === selectedRepositoryKey;
      }
      return (
        (selectedWorkspaceBasename !== null &&
          workspaceFolderName(project.workspaceRoot) === selectedWorkspaceBasename) ||
        (selectedProjectTitle !== null && project.title === selectedProjectTitle)
      );
    };
    for (const project of projects) {
      if (!hostsSelectedRepository(project)) {
        continue;
      }
      if (seen.has(project.environmentId)) {
        continue;
      }
      const environment = savedConnectionsById[project.environmentId];
      if (!environment) {
        continue;
      }
      seen.add(project.environmentId);
      result.push({
        environmentId: project.environmentId,
        environmentLabel: environment.environmentLabel,
        isPinned: pinnedById.get(project.environmentId) === true,
      });
    }
    return orderPinnedEnvironmentsFirst(result, (environment) => environment.isPinned);
  })();

  // Also while the first read is in flight: its answer may predate the repository.
  const awaitsRepositoryChoice =
    canChooseWorkspace &&
    (selectedProject?.trackedFolders?.length ?? 0) > 0 &&
    (worktreeRepositoryChoices === null || worktreeRepositoryChoices.length === 0);
  const offersNoRepositoryChoice =
    workspaceMode === "worktree" && worktreeRepositoryChoices?.length === 0;
  const refreshRepositoryChoices = useEffectEvent(refreshWorktreeRepositoryChoices);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a hidden repository picker has nothing to press; re-read the folders when it is offered, as a repository may have had its first commit since
  useEffect(() => {
    if (offersNoRepositoryChoice) refreshRepositoryChoices();
  }, [offersNoRepositoryChoice]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to the app's return to re-read folders changed outside the app, whatever workspace mode the draft holds
  useEffect(() => {
    if (!awaitsRepositoryChoice) return;
    return subscribeAppActive(() => refreshRepositoryChoices());
  }, [awaitsRepositoryChoice]);

  return {
    projectScopes,
    selectedEnvironmentId,
    selectedProjectKey,
    workspaceMode,
    isGitRepo,
    isGitRepoKnown: knownIsGitRepo !== null,
    tracksGitRepositories,
    worktreeRepositoryChoices,
    refreshWorktreeRepositoryChoices,
    worktreeRepositorySelection,
    setWorktreeRepositories,
    canChooseWorkspace,
    selectedBranchName,
    defaultBaseBranchName,
    selectedWorktreePath,
    workspaceCwd,
    startFromOrigin,
    draftKey: selectedProjectDraftKey,
    pullRequestReference: selectedProjectDraft.workspaceSelection?.pullRequestReference,
    editingPendingTask,
    prompt,
    attachments,
    submitting,
    branchesLoading,
    availableBranches,
    currentCheckoutBranchName,
    runtimeMode,
    environments,
    selectedProject,
    linkedEnvironments,
    isScratchDraft,
    selectedModel,
    selectedModelOption,
    providerGroups,
    flowKey,
    served: instance.served,
    setProject,
    getSelectedProjectKey: () => {
      const { draftKey, projectKey } = readFlow();
      const stamp = draftKey === null ? undefined : getComposerDraftSnapshot(draftKey).project;
      return stamp ? scopedProjectKey(stamp.environmentId, stamp.projectId) : projectKey;
    },
    unopenableRouteDraft:
      draftId !== undefined &&
      (routeDraftResolution.kind === "missing" || routeDraftResolution.kind === "pickProject")
        ? { flowKey, draftId, kind: routeDraftResolution.kind }
        : null,
    switchEnvironment,
    switchingToEnvironmentId,
    environmentPinned,
    machineLocked,
    setSelectedModelKey,
    setWorkspaceMode,
    selectBranch,
    setStartFromOrigin,
    finishEditingPendingTask,
    buildPendingTaskMessage,
    setPrompt,
    removeAttachment,
    setSubmitting,
    loadBranches,
    setRuntimeMode,
    setSelectedModelOptions,
  };
}
