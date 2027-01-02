import { createWorktreeWhileTyping } from "@supaterm/client-runtime/state/vcs";
import { DraftEnvironmentControl } from "./DraftEnvironmentControl";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { DraftThreadHeader } from "./DraftThreadHeader";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { submittedThreadParams } from "./thread-route-state";
import { ThreadScreenBinding, ThreadScreenFallback } from "./ThreadScreenHost";
import { draftThreadShell } from "./draft-thread-shell";
import { connectionTone } from "../connection/connectionTone";
import { runtimeConnectionErrorText } from "../connection/environmentStatusText";
import { AppBar } from "../../components/ui/AppBar";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { parseCaptainCommand } from "@supaterm/shared/composerTrigger";

import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { pickableProjectGroups } from "@supaterm/client-runtime/state/project-grouping";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import {
  CommonActions,
  StackActions,
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRoute,
} from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { KeyboardController, KeyboardStickyView } from "react-native-keyboard-controller";

import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { composerContextImportsAtom } from "../../state/use-composer-drafts";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  setComposerDraftText,
  setStickyNewTaskProject,
  stickyNewTaskProjectAtom,
  updateComposerDraftSettings,
  scheduleUnusedComposerAttachmentCleanup,
  flushComposerDrafts,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { abortComposerDraftOperations } from "../../state/composerDraftOperations";
import { composerContextSendBlockReason } from "../../lib/composerContext";
import { ComposerInlineControl } from "../../components/ComposerToolbar";

import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { threadContextsOutsideEnvironment } from "@supaterm/shared/composerContextReferences";

import { makeTurnCommandMetadata } from "../../lib/commandMetadata";

import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { shownConnectionPhaseAtom } from "../../state/threads";
import { readNewThreadProject } from "../../state/new-thread-project";
import { useProjectClone } from "../../state/projectClones";
import { projectEnvironment } from "../../state/projects";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProjectCloneBanner } from "./ProjectCloneBanner";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../lib/modelOptions";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { enqueueVoiceThreadOutboxMessage } from "../../state/thread-outbox-audio";
import type { VoiceMessageRecording } from "../voice-input/voiceInputSession";
import { holdNewTaskDraft } from "../../state/use-pending-new-tasks";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import {
  useRemoteConnections,
  useRemoteEnvironmentRuntime,
} from "../../state/use-remote-environment-registry";
import { useNewTaskFlow } from "./new-task-flow-provider";
import { useNewTaskProjectScopes } from "./use-new-task-project-scopes";
import {
  nextEnvironmentId,
  useHardwareKeyboardCommand,
} from "../keyboard/hardwareKeyboardCommands";
import { resolveProjectThreadCreationBranch } from "./projectThreadCreationValidation";
import { draftProjectScope, resolveDraftProjectSelection } from "./new-task-project-selection";
import {
  resolveNewTaskBranchLabel,
  resolveNewTaskWorkspaceLabel,
} from "./new-task-context-presentation";
import {
  handedShareIdAtom,
  incomingShareImports,
  useIncomingShare,
} from "../sharing/IncomingShareProvider";
import { idleShareFlagAtom, idleShareImportPhaseAtom } from "./incomingShareImport";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { vcsEnvironment } from "../../state/vcs";
import { mobilePreferencesAtom } from "../../state/preferences";

import {
  readEnvironmentScope,
  readEnvironmentScopeDenied,
  useEnvironmentScope,
} from "../../state/session";
import { T, useGT, useMessages, Var } from "gt-react-native";

const HEADING_PROJECT_SLOT = "\uE000";

// Below this (keyboard up on iPad, phone landscape) the hero cannot fit above the composer,
// so the project and environment pickers move into the composer controls instead.
const SHORT_DRAFT_VIEWPORT_HEIGHT = 380;
const NO_CONNECTION_PHASE_ATOM = Atom.make(undefined);

function NewTaskWorkspaceIcon(props: {
  readonly workspaceMode: "local" | "worktree";
  readonly worktreePath: string | null;
  readonly size: number;
}) {
  if (props.workspaceMode === "local" && props.worktreePath === null) {
    return (
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    );
  }

  const boxSize = (14 * props.size) / 16;
  return (
    <View
      className="size-4"
      style={Platform.OS === "android" ? { width: boxSize, height: boxSize } : undefined}
    >
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <View
        className="absolute -right-1 -bottom-1"
        style={
          Platform.OS === "android" ? { right: -boxSize / 4, bottom: -boxSize / 4 } : undefined
        }
      >
        <SymbolView
          name="arrow.triangle.branch"
          size={Math.round((9 * props.size) / 16)}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </View>
  );
}

/** Names the group a group draft's thread joins; a machine with Thread groups off joins none. */
function DraftGroupNote(props: {
  readonly draftKey: string | null;
  readonly sendsToGroup: boolean;
}) {
  const gt = useGT();
  const name = useComposerDraft(props.draftKey).group?.name;
  if (!props.sendsToGroup || name === undefined) return null;
  return (
    <View className="max-w-full flex-row items-center justify-center gap-1.5">
      <SymbolView
        name="list.bullet.indent"
        size={14}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <Text className="min-w-0 shrink text-sm text-foreground-muted" numberOfLines={1}>
        {gt`In group ${{ name }}`}
      </Text>
    </View>
  );
}

export function NewTaskDraftScreen(props: {
  readonly initialProjectRef?: {
    readonly environmentId?: string;
    readonly projectId?: string;
    readonly branch?: string | null;
    readonly worktreePath?: string | null;
    readonly cloning?: boolean;
  };
  readonly pendingTaskId?: string;
  readonly draftId?: string;
  readonly incomingShareId?: string;
  /** The group the new thread joins; stamped on the draft the route project creates. */
  readonly group?: ThreadGroup;
}) {
  const m = useMessages();
  const gt = useGT();
  const messages = useMessages();
  const [creationMetadata] = useState(makeTurnCommandMetadata);
  const projects = useProjects();
  const flow = useNewTaskFlow();
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const focused = useIsFocused();
  const { panes } = useWorkspacePaneState();
  const heldDraftKey = focused && panes.primarySidebarVisible ? flow.draftKey : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- holds the draft's pending-task row in the app atom registry while the sidebar shows it, released on cleanup
  useEffect(
    () => (heldDraftKey === null ? undefined : holdNewTaskDraft(heldDraftKey)),
    [heldDraftKey],
  );
  const currentRoute = useRoute();
  const { getShare, isLoading: isIncomingShareInboxLoading } = useIncomingShare();
  const { flowKey, selectedProject, selectedProjectKey, setProject } = flow;
  const projectScopes = useNewTaskProjectScopes();
  // selectedProject falls back to the environment's first project; only a chosen one counts.
  const hasExplicitProject =
    selectedProject !== null &&
    selectedProjectKey === scopedProjectKey(selectedProject.environmentId, selectedProject.id);
  const { onReconnectEnvironment } = useRemoteConnections();
  const environmentRuntime = useRemoteEnvironmentRuntime(selectedProject?.environmentId ?? null);
  const connectionState = environmentRuntime?.connectionState ?? "offline";
  const selectedEnvironmentServerConfig = useEnvironmentServerConfig(
    selectedProject?.environmentId ?? null,
  );
  const environmentConnected = connectionState === "connected";
  const showsOffline =
    useAtomValue(
      selectedProject === null
        ? NO_CONNECTION_PHASE_ATOM
        : shownConnectionPhaseAtom(selectedProject.environmentId),
    ) !== "connected";
  const canOperate = useEnvironmentScope(
    selectedProject?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const projectCloneState = useProjectClone(
    selectedProject
      ? { environmentId: selectedProject.environmentId, projectId: selectedProject.id }
      : null,
  );
  const projectClone = projectCloneState === "pending" ? null : projectCloneState;
  const awaitingKnownClone =
    projectCloneState === "pending" &&
    props.initialProjectRef?.cloning === true &&
    selectedProject !== null &&
    selectedProject.id === props.initialProjectRef.projectId &&
    selectedProject.environmentId === props.initialProjectRef.environmentId;
  const cloneBlocksStart =
    awaitingKnownClone || (projectClone !== null && projectClone.phase !== "done");
  const cancelProjectClone = useAtomCommand(sourceControlEnvironment.cancelProjectClone, {
    reportFailure: false,
  });
  const retryProjectClone = useAtomCommand(sourceControlEnvironment.retryProjectClone, {
    reportFailure: false,
  });
  const runCloneAction = async (
    title: string,
    action: () => Promise<AsyncResult.AsyncResult<unknown, unknown>>,
  ) => {
    const result = await action();
    if (AsyncResult.isFailure(result)) {
      const error = Cause.squash(result.cause);
      Dialog.alert(title, errorDisplayMessage(error, m) ?? gt`An error occurred.`);
    }
  };
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });
  const removeClonedProject = async () => {
    if (!selectedProject) return;
    const removed = selectedProject;
    const result = await deleteProject({
      environmentId: removed.environmentId,
      input: { projectId: removed.id },
    });
    if (AsyncResult.isFailure(result)) {
      const error = Cause.squash(result.cause);
      Dialog.alert(
        gt`Failed to remove project`,
        errorDisplayMessage(error, m) ?? gt`An error occurred.`,
      );
      return;
    }
    if (flow.getSelectedProjectKey() === scopedProjectKey(removed.environmentId, removed.id)) {
      navigation.dispatch(StackActions.replace("Home"));
    }
  };
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const attachmentBlockReason = selectedProject
    ? composerAttachmentUploadBlockReason(
        {
          environmentId: selectedProject.environmentId,
          attachments: flow.attachments,
          connected: environmentConnected,
          serverConfig: selectedEnvironmentServerConfig,
          states: uploadStates,
        },
        m,
      )
    : null;
  const attachmentsUploading =
    environmentConnected &&
    selectedProject !== null &&
    composerAttachmentsStillUploading({
      environmentId: selectedProject.environmentId,
      attachments: flow.attachments,
      serverConfig: selectedEnvironmentServerConfig,
      states: uploadStates,
    });
  const queuesInsteadOfStarting = !environmentConnected || attachmentsUploading;
  const promptInputRef = useRef<ComposerEditorHandle>(null);
  const loadedBranchesProjectKeyRef = useRef<string | null>(null);
  const [isReturningToProjectPicker, setIsReturningToProjectPicker] = useState(false);
  const incomingShare = props.incomingShareId ? getShare(props.incomingShareId) : null;
  const hasProject =
    hasExplicitProject ||
    Boolean(
      props.initialProjectRef?.environmentId &&
      props.initialProjectRef.projectId &&
      projects.some(
        (project) =>
          project.environmentId === props.initialProjectRef?.environmentId &&
          project.id === props.initialProjectRef?.projectId,
      ),
    );
  const shouldReturnToProjectPicker = Boolean(
    !props.pendingTaskId &&
    !props.draftId &&
    props.initialProjectRef?.environmentId &&
    props.initialProjectRef.projectId &&
    !hasProject &&
    (projects.length > 0 || Boolean(props.incomingShareId)),
  );
  if (shouldReturnToProjectPicker && !isReturningToProjectPicker) {
    setIsReturningToProjectPicker(true);
  } else if (isReturningToProjectPicker && hasProject) {
    setIsReturningToProjectPicker(false);
  }
  // A route naming a draft that is gone, or whose project is gone, also
  // returns to the picker; a draft that survives goes along with it.
  const unopenable =
    flow.unopenableRouteDraft?.flowKey === flowKey ? flow.unopenableRouteDraft : null;
  const pickerDraftId = unopenable?.kind === "pickProject" ? unopenable.draftId : undefined;
  const isProjectPickerReturnActive =
    (isReturningToProjectPicker && !hasProject) || unopenable !== null;
  const isIncomingShareAwaitingServerConfig = Boolean(
    incomingShare?.attachments.some((attachment) => attachment.type === "file") &&
    selectedEnvironmentServerConfig === null,
  );
  const routeImportedShare = useAtomValue(
    props.incomingShareId
      ? incomingShareImports.importedAtom(flowKey, props.incomingShareId)
      : idleShareFlagAtom,
  );
  const hasImportedIncomingShare = Boolean(
    props.incomingShareId &&
    (routeImportedShare ||
      (flow.draftKey &&
        getComposerDraftSnapshot(flow.draftKey).importedShareIds?.includes(props.incomingShareId))),
  );
  const isIncomingShareUnavailable = Boolean(
    props.incomingShareId &&
    !isIncomingShareInboxLoading &&
    !incomingShare &&
    !hasImportedIncomingShare,
  );
  // The route's share was prepared for the draft's initial project; a handed share joins whichever project is selected.
  const importTargetFor = (share: typeof incomingShare, requireInitialProject: boolean) => {
    if (!flow.draftKey || !selectedProject || !share) return null;
    if (
      share.attachments.some((attachment) => attachment.type === "file") &&
      selectedEnvironmentServerConfig === null
    ) {
      return null;
    }
    const initialEnvironmentId = props.initialProjectRef?.environmentId;
    const initialProjectId = props.initialProjectRef?.projectId;
    if (
      requireInitialProject &&
      initialEnvironmentId &&
      initialProjectId &&
      (selectedProject.environmentId !== initialEnvironmentId ||
        selectedProject.id !== initialProjectId)
    ) {
      return null;
    }
    // A handed share that another project reserved stays in the inbox and resumes there.
    if (
      !requireInitialProject &&
      share.destination &&
      (selectedProject.environmentId !== share.destination.environmentId ||
        selectedProject.id !== share.destination.projectId)
    ) {
      return null;
    }
    return {
      flowKey,
      routeKey: currentRoute.key,
      draftKey: flow.draftKey,
      destination: {
        environmentId: String(selectedProject.environmentId),
        projectId: String(selectedProject.id),
      },
      shareId: share.id,
    };
  };
  const shareImportTarget = props.incomingShareId ? importTargetFor(incomingShare, true) : null;
  const handedShareId = useAtomValue(handedShareIdAtom(flowKey));
  // A share handed to this open draft merges in once the route's own share has finished. Not while
  // submitting: the post-submit clear would drop content the queued message doesn't contain.
  const handedShareImportTarget =
    handedShareId && handedShareId !== props.incomingShareId && !incomingShare && !flow.submitting
      ? importTargetFor(getShare(handedShareId), false)
      : null;
  useAtomValue(
    handedShareImportTarget === null
      ? idleShareImportPhaseAtom
      : incomingShareImports.phaseAtom(handedShareImportTarget),
  );
  const shareImportPhase = useAtomValue(
    shareImportTarget === null
      ? idleShareImportPhaseAtom
      : incomingShareImports.phaseAtom(shareImportTarget),
  );
  // Locks on the route, not the target: the target turns null when server config
  // drops or the project stops matching, while the import keeps writing the draft.
  const isImportingShare = useAtomValue(incomingShareImports.inFlightAtom(flowKey));
  const isIncomingShareTransferPending = Boolean(
    incomingShare && shareImportPhase !== "cancelled" && !isIncomingShareAwaitingServerConfig,
  );
  // A failed import waits in a modal alert, and a cancel finishes its undo even
  // after the route leaves, so neither holds the route: the cancel can leave as
  // soon as it is done.
  const isIncomingShareHoldingRoute =
    isIncomingShareTransferPending &&
    shareImportPhase !== "failed" &&
    shareImportPhase !== "cancelling";
  const contextImports = useAtomValue(composerContextImportsAtom);
  const isImportingContext = flow.draftKey ? contextImports[flow.draftKey] === true : false;
  const isComposerBusy = isIncomingShareTransferPending || flow.submitting || isImportingContext;
  const isComposerInteractionLocked = isComposerBusy || flow.switchingToEnvironmentId !== null;
  const {
    environments,
    machineLocked,
    selectedEnvironmentId,
    switchEnvironment,
    switchingToEnvironmentId,
  } = flow;
  const cycleEnvironment = () => {
    if (isComposerBusy) return true;
    const next = nextEnvironmentId(environments, switchingToEnvironmentId ?? selectedEnvironmentId);
    if (next !== null) void switchEnvironment(next);
    return true;
  };
  // Covered draft routes stay mounted; only the served one takes the shortcut.
  const cycleEnvironmentCommands =
    flow.served && environments.length > 1 && !machineLocked ? (["cycleHost"] as const) : [];
  useHardwareKeyboardCommand(cycleEnvironmentCommands, cycleEnvironment);
  const preventRemove =
    (isIncomingShareHoldingRoute && !isProjectPickerReturnActive) || flow.submitting;
  usePreventRemove(preventRemove, () => undefined);
  const isIncomingShareReady =
    !props.incomingShareId ||
    (hasImportedIncomingShare && !incomingShare) ||
    isIncomingShareUnavailable;
  const appliedInitialProjectKeyRef = useRef<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ends the picker return once the project arrives, else replaces the route with the picker next frame
  useEffect(() => {
    if (!isProjectPickerReturnActive || !focused || flow.submitting) {
      return;
    }
    // Wait for usePreventRemove to disable before replacing, or the transfer guard swallows the fallback.
    const frame = requestAnimationFrame(() => {
      navigation.dispatch(
        StackActions.replace("NewTaskProject", {
          incomingShareId: props.incomingShareId,
          draftId: pickerDraftId,
        }),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [
    flow.submitting,
    focused,
    isProjectPickerReturnActive,
    navigation,
    pickerDraftId,
    props.incomingShareId,
  ]);
  const lastInitialProjectRefRef = useRef(props.initialProjectRef);
  const initialPickerRef = useRef<"open" | "dismissed" | null>(null);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- applies the route or catalog project to the draft once projects load, or opens the picker in the navigator
  useEffect(() => {
    // Reapplying the initial project would silently retarget a draft waiting for a choice.
    if (props.pendingTaskId || props.draftId || (flow.draftKey !== null && !selectedProject)) {
      return;
    }
    if (lastInitialProjectRefRef.current !== props.initialProjectRef) {
      lastInitialProjectRefRef.current = props.initialProjectRef;
      appliedInitialProjectKeyRef.current = null;
    }
    const initialEnvironmentId = props.initialProjectRef?.environmentId;
    const initialProjectId = props.initialProjectRef?.projectId;
    if (initialEnvironmentId && initialProjectId) {
      const directProject =
        projects.find(
          (project) =>
            project.environmentId === initialEnvironmentId && project.id === initialProjectId,
        ) ?? null;

      if (directProject) {
        // Apply the route project once or picker changes would immediately revert.
        const directProjectKey = `${directProject.environmentId}:${directProject.id}`;
        if (appliedInitialProjectKeyRef.current === directProjectKey) {
          return;
        }
        if (props.initialProjectRef?.branch) {
          if (
            selectedProject?.environmentId !== directProject.environmentId ||
            selectedProject.id !== directProject.id
          ) {
            setProject(directProject, props.group);
            return;
          }
          if (!flow.draftKey) return;
          // Checkout completed before mount; local mode reuses it while worktree mode would create another.
          updateComposerDraftSettings(flow.draftKey, {
            workspaceSelection: {
              mode: "local",
              branch: props.initialProjectRef.branch,
              worktreePath: props.initialProjectRef.worktreePath ?? null,
              startFromOrigin: false,
            },
          });
        }
        appliedInitialProjectKeyRef.current = directProjectKey;
        // Recorded here too: when the route's project is already the
        // provider's fallback selection, setProject below is skipped.
        setStickyNewTaskProject({
          environmentId: directProject.environmentId,
          projectId: directProject.id,
        });
        if (
          selectedProject?.environmentId === directProject.environmentId &&
          selectedProject.id === directProject.id
        ) {
          return;
        }
        setProject(directProject, props.group);
        return;
      }
      return;
    }

    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
    const selection = resolveDraftProjectSelection(
      selectedProjectKey,
      projects,
      pickableProjectGroups(projectScopes),
      {
        incomingShareId: props.incomingShareId,
        pickerClosed: initialPickerRef.current === "open" && focused,
        useLastProject: saved?.useLastProjectForNewThreads,
        lastProject: appAtomRegistry.get(stickyNewTaskProjectAtom) ?? undefined,
      },
    );
    if (selection.kind === "preserve") {
      initialPickerRef.current = null;
      return;
    }
    if (selection.kind === "select") {
      setProject(readNewThreadProject(selection.project));
      return;
    }
    if (selection.kind === "dismiss") {
      initialPickerRef.current = "dismissed";
      goBack();
      return;
    }
    // Open the first picker once; catalog updates must not push it again over a cancelled draft.
    if (initialPickerRef.current !== null) {
      return;
    }
    initialPickerRef.current = "open";
    navigation.dispatch(CommonActions.navigate("NewTaskProject"));
  }, [
    goBack,
    focused,
    projectScopes,
    projects,
    flow.draftKey,
    props.initialProjectRef,
    props.pendingTaskId,
    props.incomingShareId,
    props.draftId,
    props.group,
    navigation,
    selectedProject,
    selectedProjectKey,
    setProject,
  ]);

  const { loadBranches } = flow;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- requests the selected project's branch list from the server once per project
  useEffect(() => {
    if (!selectedProject) {
      loadedBranchesProjectKeyRef.current = null;
      return;
    }
    const projectKey = `${selectedProject.environmentId}:${selectedProject.id}`;
    if (loadedBranchesProjectKeyRef.current === projectKey) {
      return;
    }
    loadedBranchesProjectKeyRef.current = projectKey;
    loadBranches();
  }, [loadBranches, selectedProject]);

  const selectedEnvironmentLabel =
    flow.environments.find(
      (environment) => environment.environmentId === flow.selectedEnvironmentId,
    )?.environmentLabel ?? gt`Environment`;
  const selectedBranchName = resolveProjectThreadCreationBranch({
    workspaceMode: flow.workspaceMode,
    selectedBranch:
      flow.selectedBranchName ??
      (flow.workspaceMode === "worktree" ? flow.defaultBaseBranchName : null),
    currentCheckoutBranch: flow.currentCheckoutBranchName,
  });
  const selectedBranchLabel = resolveNewTaskBranchLabel(
    {
      branchName: selectedBranchName,
      startFromOrigin: flow.startFromOrigin,
      workspaceMode: flow.workspaceMode,
      pullRequestReference: flow.pullRequestReference,
    },
    messages,
  );
  const workspaceLabel = resolveNewTaskWorkspaceLabel(
    {
      workspaceMode: flow.workspaceMode,
      worktreePath: flow.selectedWorktreePath,
    },
    messages,
  );
  const changeDraft = (text: string) => {
    flow.setPrompt(text);
    if (flow.workspaceMode !== "worktree" || flow.pullRequestReference) return;
    createWorktreeWhileTyping(
      appAtomRegistry,
      vcsEnvironment,
      selectedEnvironmentServerConfig,
      flow.selectedProject,
      selectedBranchName,
      flow.startFromOrigin,
    );
  };
  const showBranchLoading =
    environmentConnected && flow.branchesLoading && flow.availableBranches.length === 0;

  const {
    onPickDraftMedia: handlePickMedia,
    onPickDraftFiles: handlePickFiles,
    onNativePasteImages: handleNativePasteImages,
    onNativePasteText: handleNativePasteText,
  } = useComposerAttachmentActions({
    draftKey: flow.draftKey,
    serverConfig: selectedEnvironmentServerConfig,
    locked: isComposerInteractionLocked,
  });

  async function handleStart(
    recording?: VoiceMessageRecording,
  ): Promise<import("@supaterm/contracts/baseSchemas").MessageId | null> {
    const selectedProject = flow.selectedProject;
    const draftKey = flow.draftKey;
    if (
      !selectedProject ||
      !draftKey ||
      cloneBlocksStart ||
      !isIncomingShareReady ||
      isImportingShare ||
      isComposerInteractionLocked
    ) {
      return null;
    }
    if (
      environmentConnected &&
      // A recording can wait in the outbox for the answer; typed text stays in the draft.
      (recording
        ? readEnvironmentScopeDenied(selectedProject.environmentId, AuthOrchestrationOperateScope)
        : !readEnvironmentScope(selectedProject.environmentId, AuthOrchestrationOperateScope))
    ) {
      return null;
    }
    if (appAtomRegistry.get(composerContextImportsAtom)[draftKey]) return null;
    const captainCommand = selectedEnvironmentServerConfig?.settings.captainsEnabled
      ? parseCaptainCommand(getComposerDraftSnapshot(draftKey).text)
      : null;
    if (captainCommand) {
      updateComposerDraftSettings(draftKey, { captain: true });
      setComposerDraftText(draftKey, captainCommand.prompt);
    }
    const draft = getComposerDraftSnapshot(draftKey);
    const modelSelection =
      resolveSelectableModelSelection(
        selectedEnvironmentServerConfig,
        draft.modelSelection ?? null,
        selectedProject.id,
      ) ?? flow.selectedModel;
    const initialMessageText = draft.text.trim();

    if (
      attachmentBlockReason !== null ||
      !modelSelection ||
      (initialMessageText.length === 0 && draft.attachments.length === 0 && !recording) ||
      flow.submitting
    ) {
      return null;
    }
    if (
      environmentConnected &&
      isModelSelectionUnavailable(
        selectedEnvironmentServerConfig,
        modelSelection,
        selectedProject.id,
      )
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        selectedEnvironmentServerConfig,
        modelSelection,
        selectedProject.id,
        m,
      );
      Dialog.alert(title, detail);
      return null;
    }
    // Recovery may retain over-cap attachments; block send before uploading a turn the server would reject.
    if (draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        gt`Too many attachments`,
        gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      );
      return null;
    }

    const contextBlockReason = composerContextSendBlockReason(draft.context, m);
    if (contextBlockReason) {
      Dialog.alert(gt`Too much context`, contextBlockReason);
      return null;
    }
    const strandedThread = threadContextsOutsideEnvironment({
      text: draft.text,
      records: draft.context?.records ?? [],
      environmentId: selectedProject.environmentId,
      linkedEnvironments: flow.linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner = flow.environments.find(
        (environment) => environment.environmentId === strandedThread.environmentId,
      )?.environmentLabel;
      Dialog.alert(
        gt`Attached thread unavailable`,
        owner === undefined
          ? gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`
          : gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
      );
      return null;
    }

    const editingPendingTask = flow.editingPendingTask;

    // Persist locally, then open the reserved thread on every connection state.
    // The outbox owns uploads and server creation after navigation.
    const metadata = editingPendingTask
      ? {
          threadId: editingPendingTask.threadId,
          commandId: editingPendingTask.commandId,
          messageId: editingPendingTask.messageId,
          createdAt: editingPendingTask.createdAt,
        }
      : creationMetadata;
    const message = flow.buildPendingTaskMessage(metadata, {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
      useDefaultBranch: true,
      withRecording: recording !== undefined,
    });
    if (!message) {
      return null;
    }
    // Persist locally before clearing or leaving the draft; server setup runs on the thread.
    flow.setSubmitting(true);
    const queued = await settlePromise(() =>
      recording
        ? enqueueVoiceThreadOutboxMessage(recording.uri, message, {
            durationMs: recording.durationMs,
            language: recording.locale,
            destination: recording.destination,
            draft: recording.draft,
          })
        : enqueueThreadOutboxMessage(message),
    );
    flow.setSubmitting(false);
    if (AsyncResult.isFailure(queued)) {
      const error = squashAtomCommandFailure(queued);
      Dialog.alert(
        gt`Could not queue task`,
        errorDisplayMessage(error, m) ?? gt`The task could not be saved to the outbox.`,
      );
      return null;
    }
    promptInputRef.current?.blur();
    navigation.dispatch(
      CommonActions.setParams(
        submittedThreadParams(String(message.environmentId), String(message.threadId)),
      ),
    );
    // The composer has moved to the submitted thread; a pick still converting
    // would otherwise resurrect this draft.
    abortComposerDraftOperations(draftKey);
    const draftSnapshot = getComposerDraftSnapshot(draftKey);
    if (editingPendingTask) {
      flow.finishEditingPendingTask();
    } else {
      // The queued message owns the attachments now, so the sweep is deferred
      // until the write confirms it.
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
      updateComposerDraftSettings(draftKey, { captain: undefined });
    }
    // The outbox already holds the task; a kill before the debounced save would bring the draft back.
    void flushComposerDrafts().catch((error) => {
      console.warn("[composer-drafts] failed to persist a sent draft", error);
    });
    scheduleUnusedComposerAttachmentCleanup(draftSnapshot.attachments);
    return message.messageId;
  }

  // Keep the current surface until the local draft selection is ready. Publishing
  // an empty loading surface here flashes between two already-cached threads.
  if (!selectedProject) return null;

  const setupBlockReason =
    isIncomingShareReady && !isImportingShare
      ? cloneBlocksStart
        ? gt`Wait for the project clone to finish.`
        : flow.submitting
          ? gt`Starting the thread…`
          : // Until the repository check answers, a saved worktree selection may belong to a non-git folder.
            flow.workspaceMode === "worktree" && !flow.isGitRepoKnown
            ? gt`Checking the repository…`
            : null
      : gt`Wait for shared content to finish importing.`;
  const chooseProject = () => {
    if (isComposerInteractionLocked) {
      return;
    }
    promptInputRef.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    navigation.navigate("DraftProjectSheet", { incomingShareId: props.incomingShareId });
  };
  const openContextPicker = (
    routeName: "NewTaskBranch" | "NewTaskEnvironment" | "NewTaskRepositories",
  ) => {
    if (isComposerInteractionLocked) {
      return;
    }
    promptInputRef.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    navigation.navigate(routeName);
  };

  const canPickEnvironment = environments.length > 1 && !flow.environmentPinned && !machineLocked;
  const environmentControl = (
    <DraftEnvironmentControl
      connectionState={connectionState}
      showsOffline={showsOffline}
      label={selectedEnvironmentLabel}
      machineKind={resolveEnvironmentMachineKind(selectedEnvironmentServerConfig)}
      disabled={isComposerInteractionLocked}
      onChooseEnvironment={
        canPickEnvironment ? () => openContextPicker("NewTaskEnvironment") : undefined
      }
    />
  );
  const shareUnavailableNotice = isIncomingShareUnavailable ? (
    <Text textRole="footnote" className="text-center text-foreground-muted">
      <T>The shared content is no longer in the inbox. You can continue editing this task draft.</T>
    </Text>
  ) : null;
  const selectedProjectLabel =
    draftProjectScope(projectScopes, selectedProject)?.title ?? selectedProject.title;
  const headingParts = gt`What should we build in ${{ project: HEADING_PROJECT_SLOT }}?`.split(
    HEADING_PROJECT_SLOT,
  );
  const headingBefore = headingParts[0] ?? "";
  const headingAfter = headingParts[1] ?? "";
  const headingBreak = headingBefore.trimEnd().lastIndexOf(" ");
  const headingFirstLine = headingBreak < 0 ? headingBefore : headingBefore.slice(0, headingBreak);
  const headingLead = headingBreak < 0 ? "" : headingBefore.slice(headingBreak + 1);
  const groupNote = (
    <DraftGroupNote
      draftKey={flow.draftKey}
      sendsToGroup={selectedEnvironmentServerConfig?.settings.threadGroupsEnabled === true}
    />
  );
  const hero = flow.isScratchDraft ? (
    <View className="items-center gap-2 px-6" testID="new-task-hero">
      <Text className="text-center text-2xl font-supaterm-medium tracking-tight text-foreground">
        <T>What should we work on?</T>
      </Text>
      <View className="flex-row flex-wrap items-center justify-center gap-x-1">
        <ComposerInlineControl
          accessibilityHint={gt`Opens the project picker`}
          accessibilityLabel={gt`No project`}
          disabled={isComposerInteractionLocked}
          icon="folder"
          label={gt`No project`}
          onPress={chooseProject}
        />
        {environmentControl}
      </View>
      {groupNote}
      {shareUnavailableNotice}
    </View>
  ) : (
    <View className="items-center gap-6 px-6" testID="new-task-hero">
      <View className="w-full items-center gap-1.5">
        <Text className="text-center text-2xl font-supaterm-medium tracking-tight text-foreground">
          {headingFirstLine}
        </Text>
        <Pressable
          accessibilityHint={gt`Opens the project picker`}
          accessibilityLabel={selectedProjectLabel}
          accessibilityRole="button"
          disabled={isComposerInteractionLocked}
          onPress={chooseProject}
          className="-my-2 max-w-full py-2 active:opacity-65"
        >
          <Text className="text-center text-2xl font-supaterm-medium tracking-tight text-foreground">
            {headingLead}
            <Text className="font-supaterm-medium underline">{selectedProjectLabel}</Text>
            {headingAfter}
          </Text>
        </Pressable>
      </View>

      {environmentControl}
      {groupNote}
      {shareUnavailableNotice}
    </View>
  );
  // The nested hero scroll view does not receive UIKit's automatic navigation inset in split columns.
  // Task context sits at the bottom so it stays within reach of the composer.
  const heroViewport = (headerInset: number, bottomInset: number, viewportHeight: number) =>
    viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT ? null : (
      <NativeScrollEdgeEffectsContext
        value={{ top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" }}
      >
        <View
          collapsable={false}
          style={{
            position: "absolute",
            top: headerInset,
            bottom: bottomInset,
            left: 0,
            right: 0,
            overflow: "hidden",
          }}
        >
          <ScrollView
            alwaysBounceVertical={false}
            className="flex-1"
            contentInsetAdjustmentBehavior="never"
            contentContainerClassName="grow items-center"
            contentContainerStyle={{ paddingVertical: 24 }}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={{ flex: 1 }}
            testID="new-task-hero-scroll"
          >
            <View style={{ flexGrow: 1 }} />
            {hero}
          </ScrollView>
        </View>
      </NativeScrollEdgeEffectsContext>
    );

  const contextProjectLabel = flow.isScratchDraft ? gt`No project` : selectedProjectLabel;
  const contextControls = (
    <View className="flex-row items-center gap-1 px-2">
      <View className="min-w-0 shrink">
        <ComposerInlineControl
          accessibilityHint={gt`Opens the project picker`}
          accessibilityLabel={gt`Project: ${{ project: contextProjectLabel }}`}
          disabled={isComposerInteractionLocked}
          icon="folder"
          label={contextProjectLabel}
          maxWidth="100%"
          onPress={chooseProject}
        />
      </View>
      <View className="min-w-0 shrink">{environmentControl}</View>
    </View>
  );

  const startsNewWorktree = flow.workspaceMode === "worktree";
  const offersRepositoryChoice =
    startsNewWorktree && (flow.worktreeRepositoryChoices?.length ?? 0) > 0;
  const workspaceControls = (
    <View className="flex-row flex-wrap items-center gap-x-1 px-2">
      <ComposerInlineControl
        accessibilityHint={
          flow.workspaceMode === "local"
            ? gt`Switches to a new worktree`
            : gt`Switches to the current checkout`
        }
        accessibilityLabel={workspaceLabel}
        disabled={isComposerInteractionLocked || !(flow.isGitRepo || flow.tracksGitRepositories)}
        renderIcon={(size) => (
          <NewTaskWorkspaceIcon
            workspaceMode={flow.workspaceMode}
            worktreePath={flow.selectedWorktreePath}
            size={size}
          />
        )}
        label={workspaceLabel}
        maxWidth={flow.workspaceMode === "local" ? 220 : 148}
        onPress={() => flow.setWorkspaceMode(flow.workspaceMode === "local" ? "worktree" : "local")}
        showChevron={false}
      />

      {offersRepositoryChoice ? (
        <ComposerInlineControl
          accessibilityHint={gt`Chooses the repositories the new worktree holds`}
          accessibilityLabel={gt`Repositories in the new worktree: ${{ selection: flow.worktreeRepositorySelection.label }}`}
          disabled={isComposerInteractionLocked}
          icon="folder.badge.plus"
          label={flow.worktreeRepositorySelection.label}
          maxWidth={190}
          onPress={() => {
            flow.refreshWorktreeRepositoryChoices();
            openContextPicker("NewTaskRepositories");
          }}
          {...(flow.worktreeRepositorySelection.needsChoice ? { tone: "warning" as const } : {})}
        />
      ) : null}
      {startsNewWorktree && !flow.isGitRepo ? (
        <View className="min-h-8 min-w-0 shrink justify-center px-2">
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            <T>Each repository starts from its own default branch</T>
          </Text>
        </View>
      ) : (
        <ComposerInlineControl
          accessibilityLabel={
            startsNewWorktree
              ? gt`Base branch: ${{ branch: selectedBranchLabel }}`
              : gt`Branch: ${{ branch: selectedBranchLabel }}`
          }
          disabled={isComposerInteractionLocked || !flow.isGitRepo}
          icon="arrow.triangle.branch"
          label={showBranchLoading ? gt`Loading branches…` : selectedBranchLabel}
          ellipsizeMode="middle"
          maxWidth={190}
          onPress={() => openContextPicker("NewTaskBranch")}
        />
      )}
    </View>
  );

  const draftControls = (viewportHeight: number) => (
    <View className="px-3 pb-1">
      {projectClone && projectClone.phase !== "done" && selectedProject ? (
        <View className="px-1 pb-2">
          <ProjectCloneBanner
            clone={projectClone}
            onCancel={() =>
              void runCloneAction(gt`Failed to cancel clone`, () =>
                cancelProjectClone({
                  environmentId: selectedProject.environmentId,
                  input: { projectId: selectedProject.id },
                }),
              )
            }
            onRetry={() =>
              void runCloneAction(gt`Failed to retry clone`, () =>
                retryProjectClone({
                  environmentId: selectedProject.environmentId,
                  input: { projectId: selectedProject.id },
                }),
              )
            }
            onRemove={() => void removeClonedProject()}
          />
        </View>
      ) : null}
      {viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT ? contextControls : null}
      {flow.canChooseWorkspace ? workspaceControls : null}
    </View>
  );

  if (!flow.selectedModel) {
    return (
      <ThreadScreenFallback header={<AppBar title={gt`New thread`} onBack={goBack} />}>
        <KeyboardStickyView pointerEvents="box-none" style={{ flex: 1 }}>
          <View pointerEvents="box-none" className="flex-1 justify-end gap-3 p-4">
            {environmentControl}
            <Text className="text-foreground-muted">
              {environmentConnected && selectedEnvironmentServerConfig ? (
                <T>
                  Your draft is saved on this device. <Var>{selectedEnvironmentLabel}</Var> has no
                  model available. Install or sign in to a provider there to choose one.
                </T>
              ) : (
                <T>
                  Your draft is saved on this device. Connect to an environment to choose its first
                  model.
                </T>
              )}
            </Text>
            <ComposerEditor
              draftKey={flow.draftKey}
              value={flow.prompt}
              onChangeText={flow.setPrompt}
              placeholder={gt`Ask anything`}
              multiline
              style={{ minHeight: 64 }}
            />
          </View>
        </KeyboardStickyView>
      </ThreadScreenFallback>
    );
  }
  const thread = draftThreadShell({
    environmentId: selectedProject.environmentId,
    projectId: selectedProject.id,
    threadId: ThreadId.make(flow.editingPendingTask?.threadId ?? creationMetadata.threadId),
    modelSelection: flow.selectedModel,
    runtimeMode: flow.runtimeMode,
    branch: flow.selectedBranchName,
    worktreePath: flow.selectedWorktreePath,
    createdAt: creationMetadata.createdAt,
  });
  return (
    <>
      <ThreadScreenBinding
        environmentId={selectedProject.environmentId}
        header={
          <DraftThreadHeader thread={thread} project={selectedProject} cwd={flow.workspaceCwd} />
        }
        draftMode={{
          content: heroViewport,
          controls: draftControls,
          editorRef: promptInputRef,
          sendBlockedReason: setupBlockReason,
          interactionLocked: isComposerInteractionLocked,
        }}
        canOperateThread={canOperate}
        selectedThread={thread}
        contentPresentation={{ kind: "ready" }}
        screenTone={connectionTone(connectionState, messages)}
        connectionError={
          environmentRuntime ? runtimeConnectionErrorText(environmentRuntime, m) : null
        }
        environmentLabel={selectedEnvironmentLabel}
        feedbackSubmissions={[]}
        onDismissFeedback={() => {}}
        selectedThreadFeed={[]}
        activityRun={null}
        activeWorkStartedAt={null}
        isCompacting={false}
        creationState={null}
        activePendingApproval={null}
        activePendingApprovals={[]}
        respondingApprovalId={null}
        activePendingUserInput={null}
        activePendingUserInputDrafts={{}}
        activePendingUserInputAnswers={null}
        respondingUserInputId={null}
        connectionStateLabel={connectionState}
        activeThreadBusy={false}
        canStopThread={false}
        queuedRunEdit={null}
        composerDraftKey={flow.draftKey}
        followUpBehavior="queue"
        canSteerActiveTurn={false}
        isSavingQueuedEdit={false}
        onCancelQueuedRunEdit={() => {}}
        onRemoveQueuedEditAttachment={() => {}}
        projectWorkspaceRoot={selectedProject.workspaceRoot}
        threadCwd={flow.workspaceCwd}
        selectedThreadQueueCount={0}
        queuedMessages={[]}
        dispatchingMessageId={null}
        serverConfig={selectedEnvironmentServerConfig}
        usesAutomaticContentInsets
        onOpenConnectionEditor={() => navigation.navigate("Connections")}
        onChangeDraftMessage={changeDraft}
        onPickDraftMedia={handlePickMedia}
        onPickDraftFiles={handlePickFiles}
        onNativePasteImages={handleNativePasteImages}
        onNativePasteText={handleNativePasteText}
        onRemoveDraftImage={flow.removeAttachment}
        onStopThread={() => {}}
        onResumeQueue={null}
        onSendMessage={() => handleStart()}
        onSendVoiceMessage={flow.editingPendingTask ? undefined : handleStart}
        onSendCommand={async () => null}
        onReconnectEnvironment={() => onReconnectEnvironment(selectedProject.environmentId)}
        canSwitchThreadProvider
        onUpdateThreadModelSelection={(selection) =>
          flow.setSelectedModelKey(`${selection.instanceId}:${selection.model}`, selection.options)
        }
        onRespondToApproval={async () => {}}
        onSelectUserInputOption={() => {}}
        onChangeUserInputCustomAnswer={() => {}}
        onPauseUserInputTimer={() => {}}
        onSubmitUserInput={async () => {}}
        onDismissUserInput={async () => {}}
      />
    </>
  );
}
