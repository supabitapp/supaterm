import { filterTerminalContextsWithText } from "../../lib/terminalContext";
import { useNavigate } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import { readWorktreeBaseBranch } from "../../worktreeRepositoryChoiceStore";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  threadContextsOutsideEnvironment,
} from "@supaterm/shared/composerContextReferences";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ComposerContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewAnnotationPayload } from "@supaterm/contracts/ipc";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { ensureProjectScriptsApproved } from "../../projectScriptsApproval";
import { ensureWorktreeLayoutApproved } from "../../worktreeLayoutApproval";
import {
  FORK_UNAVAILABLE,
  type ForkLatest,
  outboxDispatchMode,
  type ComposerDispatchMode,
} from "@supaterm/client-runtime/state/composer-dispatch";
import {
  type ComposerImageAttachment,
  checkoutPullRequestUrlToLink,
  composerDraftHasUserContent,
  composerTargetKey,
  markPromotedDraftThreadByRef,
  useComposerDraftStore,
} from "../../composerDraftStore";
import {
  countPreparingComposerImages,
  holdComposerSend,
  watchComposerSendEdits,
} from "./preparingComposerImages";
import { type ComposerSubmissionIntent } from "../../composer-logic";
import { hasProvisionalWorkspace, readPendingWorkspaceDefault } from "../../lib/newDraftWorkspace";
import { resolveSideChatCommand } from "@supaterm/client-runtime/state/side-chats";
import { sendSideChatDraftMessage, type SideChatComposerContent } from "./useSideChat";
import { type MultipleModelTarget, resolveMultipleModelTargets } from "./chatViewSend";
import {
  buildExpiredTerminalContextToastCopy,
  deriveComposerSendState,
  formatOutgoingPrompt,
  freshTurnDispatchMode,
  mergeDirectPreviewAnnotation,
  planComposerTurn,
  deriveComposerSendTitle,
  shouldDockDraftHeroForSubmission,
  shouldRequireWorktreeBaseBranch,
  snapshotComposerSend,
} from "../ChatView.logic";
import {
  buildMessageContext,
  previewAnnotationContextReference,
  withReplyReference,
} from "../../lib/composerContextRecords";
import {
  captureOutboxAttachments,
  releaseSentComposerDraft,
} from "../../state/threadOutboxEditing";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@supaterm/client-runtime/state/thread-requests";
import { enqueueThreadOutboxTurn, enqueueThreadOutboxTurns } from "../../state/threadOutbox";
import type { OutboxVoice } from "../../state/threadOutboxSchema";
import { ensureInlineContextReferences } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { isUsageLimitsCommand } from "@supaterm/shared/usageLimits";
import { skillReloadRefresh } from "@supaterm/client-runtime/providerSkills";
import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseCaptainCommand,
  parseSideChatCommand,
} from "@supaterm/shared/composerTrigger";
import { armFreshSession, disarmFreshSession, readFreshSessionArm } from "./freshSessionArms";
import { newMessageId, newThreadId } from "~/lib/utils";
import { planAdvanceToNextThread } from "../../advanceToNextThread";
import {
  parseCodexFeedbackCommand,
  submitCodexFeedback,
} from "@supaterm/client-runtime/state/threads";
import { readCanQueueComposerMessage } from "../../state/composerQueue";
import { hasPendingKeys } from "./pendingKeys";
import { readEnvironmentScope } from "../../state/session";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { runMobileComposerTransition } from "./draftHeroTransition";
import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import {
  type DraftId,
  isFollowUpDraft,
  markFollowUpDraft,
  type DraftThreadEnvMode,
  type ComposerThreadTarget,
} from "../../composerDraftStore";
import type { CodexFeedbackSubmission } from "@supaterm/client-runtime/state/threads";
import { type Dispatch, type SetStateAction, useLayoutEffect, useRef, useState } from "react";
import type { ComposerHandleRef } from "../../composerHandleContext";
import type { SessionPhase } from "../../types";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { useLogicalProjectEnvironments } from "../../hooks/useLogicalProjectEnvironments";
import { usePaneInputOwner, usePaneThreadNavigation } from "../../chatPanes/paneScope";
import { useClientSettingsHydrated } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations } from "../../state/presentation";
import {
  approvalRedirectNotice,
  loadBalancingSendWarning,
  multipleModelSendBlock,
  referencedThreadContexts,
} from "./composerSend.logic";
import { readEnvironmentCaptainsEnabled } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { serverEnvironment } from "../../state/server";
import { vcsEnvironment } from "../../state/vcs";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { draftFanoutSelectionsAtom, draftSendState } from "./chatViewSend";
import { draftSendGroup } from "../../lib/draftThreadGroup";
import type { makeThreadErrorSetter } from "../ChatView.logic";
import type { usePendingThreadRequests } from "./usePendingThreadRequests";
import type { useQueuedRunEditWithOutbox } from "./useQueuedRunEditWithOutbox";
import type { useUsageLimitsPanel } from "./useUsageLimitsPanel";
import type { useWorktreeSetup } from "./useWorktreeSetup";
import type { useDraftEnvironmentRouting } from "./useDraftEnvironmentRouting";
import type { useTimelineFollow } from "./useTimelineFollow";
import { msg, useMessages } from "gt-react";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";

type PendingThreadRequests = ReturnType<typeof usePendingThreadRequests>;

function readEnvironmentPresentation(environmentId: EnvironmentId) {
  return appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId);
}

function draftHasNonPromptContent(target: ComposerThreadTarget) {
  if (hasPendingKeys(composerTargetKey(target))) return true;
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  return draft ? composerDraftHasUserContent({ ...draft, prompt: "" }) : false;
}
type UsageLimitsPanel = ReturnType<typeof useUsageLimitsPanel>;
type DraftEnvironmentRouting = ReturnType<typeof useDraftEnvironmentRouting>;
type TimelineFollow = ReturnType<typeof useTimelineFollow>;

interface ComposerSendInput {
  readonly workspaceMissing?: boolean;
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly draftId: DraftId | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeThreadKey: string | null;
  readonly activeThreadBranch: string | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectIsScratch: boolean;
  readonly isServerThread: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isGitRepo: boolean;
  /** Undefined until the project folder's Git status has loaded. */
  readonly knownIsGitRepo: boolean | undefined;
  readonly phase: SessionPhase;
  readonly runtimeMode: RuntimeMode;
  readonly sendEnvMode: DraftThreadEnvMode;
  /** Tracked repositories a new worktree takes; undefined leaves the choice to the server. */
  readonly worktreeRepositories: ReadonlyArray<{ readonly path: string }> | undefined;
  readonly startFromOrigin: boolean;
  readonly worktreeBaseRefsSettled: boolean;
  readonly localCheckoutBranchMismatch: {
    readonly threadBranch: string;
    readonly currentBranch: string;
  } | null;
  readonly logicalProjectEnvironments: ReturnType<typeof useLogicalProjectEnvironments>;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly composerRef: ComposerHandleRef;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly promptRef: { current: string };
  readonly feedbackUploadsInFlightRef: { readonly current: Set<string> };
  readonly queuedRunEdit: ReturnType<typeof useQueuedRunEditWithOutbox>;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly sendQueuesBehindSetup: boolean;
  readonly deferredSteering: boolean;
  readonly isDraftHeroState: boolean;
  readonly panelAnimationsActive: boolean;
  readonly panelAnimationDurationMs: number;
  /** `/clear` can arm a fresh session on this thread. */
  readonly freshSessionAvailable: boolean;
  /** What `/captain` does here; undefined where it is unavailable. Resolves false if refused. */
  readonly onBecomeCaptain: (() => Promise<boolean>) | undefined;
  /** Forks the thread; absent where `/fork` is unavailable. */
  readonly onForkLatest: ForkLatest | undefined;
  readonly usageLimitsKey: string | null;
  readonly usageLimitsOffered: UsageLimitsPanel["offered"];
  readonly openUsageLimits: UsageLimitsPanel["open"];
  readonly clearUsageLimitsFor: UsageLimitsPanel["clearFor"];
  readonly needsLoadBalancing: DraftEnvironmentRouting["needsLoadBalancing"];
  readonly loadBalancing: DraftEnvironmentRouting["loadBalancing"];
  readonly refreshBeforeSend: DraftEnvironmentRouting["refreshBeforeSend"];
  readonly readPendingEnvironmentChange: DraftEnvironmentRouting["readPendingEnvironmentChange"];
  readonly pendingApprovals: PendingThreadRequests["pendingApprovals"];
  readonly respondingRequestIds: PendingThreadRequests["respondingRequestIds"];
  readonly activePendingUserInput: PendingThreadRequests["activePendingUserInput"];
  readonly onAdvanceActivePendingUserInput: PendingThreadRequests["onAdvanceActivePendingUserInput"];
  readonly onRespondToApproval: PendingThreadRequests["onRespondToApproval"];
  readonly beginWorktreeSetup: ReturnType<typeof useWorktreeSetup>["begin"];
  readonly captureDraftHeroLayout: () => void;
  readonly setDockedDraftHeroThreadKey: Dispatch<SetStateAction<string | null>>;
  readonly setFeedbackSubmissionsByThreadKey: Dispatch<
    SetStateAction<Record<string, ReadonlyArray<CodexFeedbackSubmission>>>
  >;
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
  readonly anchorNewTurn: TimelineFollow["anchorNewTurn"];
  readonly handleNewThreadInActiveProject: () => void;
  /** Resolves true once the side chat started and got the prompt. */
  readonly onSideChat?:
    | ((prompt: string, content?: SideChatComposerContent) => Promise<boolean>)
    | undefined;
  /** Refuses `/side` with this reason and keeps the draft. */
  readonly sideChatDisabledReason: string | null;
  /** The thread a side chat draft forks on its first send. */
  readonly sideChatDraftParentRef: ScopedThreadRef | null;
}

/**
 * Every way the composer sends: a new message through the IndexedDB outbox, an outbox or
 * queued-message edit save, and the Codex feedback and usage-limits commands. A send that
 * redirects pending approvals declines them before it enqueues.
 */
export function useComposerSend(input: ComposerSendInput) {
  const m = useStableCallback(useMessages());
  const {
    environmentId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    draftId,
    activeThread,
    activeThreadKey,
    activeThreadBranch,
    activeProject,
    activeProjectIsScratch,
    isServerThread,
    isLocalDraftThread,
    isGitRepo,
    knownIsGitRepo,
    phase,
    runtimeMode,
    sendEnvMode,
    worktreeRepositories,
    startFromOrigin,
    worktreeBaseRefsSettled,
    localCheckoutBranchMismatch,
    logicalProjectEnvironments,
    providerInstanceEntries,
    composerRef,
    composerDraftTarget,
    promptRef,
    feedbackUploadsInFlightRef,
    queuedRunEdit,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    sendQueuesBehindSetup,
    deferredSteering,
    isDraftHeroState,
    panelAnimationsActive,
    panelAnimationDurationMs,
    freshSessionAvailable,
    onBecomeCaptain,
    onForkLatest,
    usageLimitsKey,
    usageLimitsOffered,
    openUsageLimits,
    clearUsageLimitsFor,
    needsLoadBalancing,
    loadBalancing,
    refreshBeforeSend,
    readPendingEnvironmentChange,
    pendingApprovals,
    respondingRequestIds,
    activePendingUserInput,
    onAdvanceActivePendingUserInput,
    onRespondToApproval: onRespondToApprovalStable,
    beginWorktreeSetup,
    captureDraftHeroLayout,
    setDockedDraftHeroThreadKey,
    setFeedbackSubmissionsByThreadKey,
    setThreadError,
    anchorNewTurn,
    handleNewThreadInActiveProject,
    onSideChat,
    sideChatDisabledReason,
    sideChatDraftParentRef,
  } = input;
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const navigate = useNavigate();
  const openPaneThread = usePaneThreadNavigation();
  const ownsPaneInput = usePaneInputOwner();
  const clientSettingsHydrated = useClientSettingsHydrated();
  const uploadThreadFeedback = useOrchestrationCommand(threadEnvironment.uploadFeedback, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshLocalStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const clearComposerDraftContent = useComposerDraftStore((store) => store.clearComposerContent);
  const [awaitingLayoutFor, setAwaitingLayoutFor] = useState<string | null>(null);
  const { sendInFlight: sendInFlightRef, checkingDestination: checkingDestinationRef } =
    draftSendState(routeThreadKey);
  // A send awaits its approval declines, so it reads the approvals pending by then.
  const pendingApprovalsRef = useRef(pendingApprovals);
  const respondingRequestIdsRef = useRef(respondingRequestIds);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- mirrors approvals into refs that an async send reads after awaiting uploads
  useLayoutEffect(() => {
    pendingApprovalsRef.current = pendingApprovals;
    respondingRequestIdsRef.current = respondingRequestIds;
  }, [pendingApprovals, respondingRequestIds]);

  const notSentToastId = `chat-send-draft-not-sent:${draftId}`;
  // Auto balance can move a draft to another machine, and so to another key, while it stays open.
  const isStillOpen = () => currentRouteThreadKeyRef.current !== null;
  const reportDraftChangedBeforeSend = () => {
    const draft = draftId && useComposerDraftStore.getState().getDraftSession(draftId);
    // A second send can start the thread while the first one still waits.
    if (!draft || draft.promotedTo) return;
    if (!isStillOpen() || !activeThread) {
      toastManager.add({
        id: notSentToastId,
        ...stackedThreadToast({
          type: "warning",
          title: m(msg("Message not sent")),
          description: m(msg("Your new draft was kept.")),
          timeout: 0,
          actionProps: {
            children: m(msg("Open draft")),
            onClick: () => {
              void navigate({ to: "/draft/$draftId", params: { draftId } });
            },
          },
        }),
      });
      return;
    }
    setThreadError(
      activeThread.id,
      m(msg("Draft changed while preparing this message. Review it and send again.")),
    );
  };
  // After a wait the composer can show another draft: another thread's, a question's answer, or a
  // queued message opened for an edit. Then only the store takes the prompt.
  const writeToEditor = (prompt: string) => {
    const composer = composerRef.current;
    if (composer?.getAttachmentTargetKey() !== composerTargetKey(composerDraftTarget)) return false;
    promptRef.current = prompt;
    composer.resetCursorState({ prompt });
    return true;
  };
  const clearEditor = () => void writeToEditor("");
  const waitBeforeSend = async <T>(pending: Promise<T>) => {
    const finishWatching = watchComposerSendEdits(composerDraftTarget);
    const fanoutSelectionsAtom = draftFanoutSelectionsAtom(routeThreadKey);
    const fanoutSelections = appAtomRegistry.get(fanoutSelectionsAtom);
    sendInFlightRef.current = true;
    checkingDestinationRef.current = true;
    const result = await pending
      .catch((error: unknown) => {
        finishWatching();
        return Promise.reject(error);
      })
      .finally(() => {
        checkingDestinationRef.current = false;
        sendInFlightRef.current = false;
      });
    const watchedStatus = finishWatching();
    const draftStatus =
      watchedStatus === "ready" &&
      !Equal.equals(fanoutSelections, appAtomRegistry.get(fanoutSelectionsAtom))
        ? "edited"
        : watchedStatus;
    const sameRoute = currentRouteThreadKeyRef.current === routeThreadKey;
    if (draftStatus === "edited") reportDraftChangedBeforeSend();
    return { result, draftReady: draftStatus === "ready", sameRoute };
  };

  const onSend = async (
    e?: { preventDefault: () => void },
    dispatchMode: ComposerDispatchMode = "auto",
    submissionIntent: ComposerSubmissionIntent = "foreground",
    directAnnotation?: {
      annotation: PreviewAnnotationPayload;
      image: ComposerImageAttachment | null;
    },
    recording?: { draftId: DraftId | null; voice: OutboxVoice },
  ) => {
    e?.preventDefault();
    // What the user pressed send on; declining approvals below takes a round trip, and a
    // redirect must not go out for a draft that changed meanwhile.
    let promptAtSend = promptRef.current;
    const voice = recording?.voice;
    // Read with the workspace this send was rendered with: the default can land while it prepares.
    const workspaceIsProvisional = draftId !== null && hasProvisionalWorkspace(draftId);
    if (
      recording &&
      (recording.draftId !== draftId ||
        !isLocalDraftThread ||
        queuedRunEdit.outbox.isEditing ||
        queuedRunEdit.isEditing ||
        activePendingUserInput ||
        composerRef.current?.getAttachmentTargetKey() !== composerTargetKey(composerDraftTarget))
    )
      return;
    if (queuedRunEdit.outbox.isEditing) {
      if (!directAnnotation)
        await queuedRunEdit.outbox.saveEdit({ runtimeMode, sendInFlightRef }, setThreadError);
      return;
    }

    if (
      !queuedRunEdit.isEditing &&
      !activePendingUserInput &&
      pendingApprovals.length === 0 &&
      !directAnnotation &&
      isForkComposerCommand(promptAtSend) &&
      !draftHasNonPromptContent(composerDraftTarget) &&
      countPreparingComposerImages(composerTargetKey(composerDraftTarget)) === 0
    ) {
      if (!onForkLatest) {
        toastManager.add({ type: "info", title: m(FORK_UNAVAILABLE) });
        return;
      }
      await onForkLatest(() => {
        if (
          currentRouteThreadKeyRef.current !== routeThreadKey ||
          promptRef.current !== promptAtSend ||
          draftHasNonPromptContent(composerDraftTarget) ||
          countPreparingComposerImages(composerTargetKey(composerDraftTarget)) > 0
        )
          return false;
        setComposerDraftPrompt(composerDraftTarget, "");
        promptRef.current = "";
        composerRef.current?.resetCursorState();
        return true;
      });
      return;
    }
    if (
      usageLimitsOffered &&
      usageLimitsKey !== null &&
      !directAnnotation &&
      !draftHasNonPromptContent(composerDraftTarget) &&
      countPreparingComposerImages(composerTargetKey(composerDraftTarget)) === 0 &&
      isUsageLimitsCommand(promptRef.current)
    ) {
      if (openUsageLimits()) {
        promptRef.current = "";
        setComposerDraftPrompt(composerDraftTarget, "");
        composerRef.current?.resetCursorState();
      }
      return;
    }

    const captainCommand =
      onBecomeCaptain && !voice && !directAnnotation ? parseCaptainCommand(promptAtSend) : null;
    if (captainCommand && onBecomeCaptain) {
      if (sendInFlightRef.current) return;
      sendInFlightRef.current = true;
      const became = await onBecomeCaptain().finally(() => {
        sendInFlightRef.current = false;
      });
      if (!became || promptRef.current !== promptAtSend) return;
      // The role is set, so only the words after the command are left to send, now or on a retry.
      promptAtSend = captainCommand.prompt;
      setComposerDraftPrompt(composerDraftTarget, promptAtSend);
      if (!writeToEditor(promptAtSend)) return;
      if (promptAtSend === "" && !draftHasNonPromptContent(composerDraftTarget)) return;
    }

    // Read before any wait; the composer on screen may belong to another thread after it.
    let sendCtx = composerRef.current?.getSendContext();
    const isCurrentRouteThread = () => currentRouteThreadKeyRef.current === routeThreadKey;
    // `/side` beats an open question and a plan follow-up, which would send the text to main.
    const sideChatCommand =
      sendCtx && !directAnnotation && !queuedRunEdit.isEditing
        ? resolveSideChatCommand(promptAtSend, sideChatDisabledReason)
        : null;
    const answeringQuestion =
      Boolean(activePendingUserInput) && sendCtx?.answeringPendingUserInput !== false;
    const startsSideChat = onSideChat !== undefined && sideChatCommand?.kind === "start";
    // An answer responds to the open request rather than starting a turn, so the new-message
    // guards below (loading, busy, provider) must not swallow it.
    if (answeringQuestion && !startsSideChat && !directAnnotation) {
      if (readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && activeThread) {
        onAdvanceActivePendingUserInput();
      }
      return;
    }

    const notifyDirectAnnotationAttached = () => {
      if (!directAnnotation) return;
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg("Annotation attached to draft")),
          description: m(
            msg("Sending is unavailable right now. Finish the current action, then send."),
          ),
        }),
      );
    };
    if (
      !readCanQueueComposerMessage(environmentId) ||
      (!queuedRunEdit.isEditing && hasPendingKeys(composerTargetKey(composerDraftTarget))) ||
      !activeThread ||
      // Saving a queued edit is fine; steering or restarting with it starts a turn.
      (input.workspaceMissing &&
        (!queuedRunEdit.isEditing || dispatchMode === "steer" || dispatchMode === "restart")) ||
      isRevertingCheckpoint ||
      !clientSettingsHydrated ||
      (threadDetailLoading && !activeEnvironmentUnavailable) ||
      readPendingEnvironmentChange() !== null ||
      feedbackUploadsInFlightRef.current.has(routeThreadKey)
    ) {
      notifyDirectAnnotationAttached();
      return;
    }
    if (sendInFlightRef.current) {
      if (directAnnotation) {
        notifyDirectAnnotationAttached();
      } else if (
        promptAtSend.trim().length > 0 ||
        draftHasNonPromptContent(composerDraftTarget) ||
        countPreparingComposerImages(composerTargetKey(composerDraftTarget)) > 0
      ) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Still sending your previous message.")),
            description: m(msg("Send again once it goes through or fails.")),
          }),
        );
      }
      return;
    }
    if (needsLoadBalancing) {
      const draft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      toastManager.add({
        type: "warning",
        ...loadBalancingSendWarning(
          {
            pending: loadBalancing.pending,
            threadContexts: draft ? referencedThreadContexts(draft) : [],
            candidateEnvironmentIds: logicalProjectEnvironments.map(
              (candidate) => candidate.environmentId,
            ),
            draftEnvironmentId: environmentId,
            linkedEnvironments,
          },
          m,
        ),
      });
      return;
    }
    // Where side chats are unavailable, `/side` text can still be a literal answer.
    if (sideChatCommand?.kind === "refuse" && !answeringQuestion) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Side chat not started")),
          description: sideChatCommand.reason,
        }),
      );
      return;
    }
    const heldForImages = directAnnotation ? null : holdComposerSend(composerDraftTarget);
    if (heldForImages) {
      if ((await heldForImages).status === "cancelled") return;
      const draftAfterHold = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      if (!draftAfterHold) return;
      promptAtSend = draftAfterHold.prompt;
      if (sendCtx) {
        sendCtx = {
          ...sendCtx,
          prompt: promptAtSend,
          images: draftAfterHold.images,
          files: draftAfterHold.files,
          terminalContexts: draftAfterHold.terminalContexts,
          previewAnnotations: draftAfterHold.previewAnnotations,
          reviewComments: draftAfterHold.reviewComments,
          referenceContexts: draftAfterHold.referenceContexts,
          replyTo: draftAfterHold.replyTo,
        };
      }
    }
    const warnStrandedThreadContext = (
      text: string,
      records: ReadonlyArray<ComposerContextRecord>,
    ) => {
      const strandedThread = threadContextsOutsideEnvironment({
        text,
        records,
        environmentId,
        linkedEnvironments,
      })[0];
      if (!strandedThread) return false;
      const owner =
        readEnvironmentPresentation(strandedThread.environmentId)?.entry.target.label ?? null;
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Attached thread is on another machine")),
          description:
            owner === null
              ? m(
                  msg`This machine's agent can't read "${{ title: strandedThread.title }}". Remove it, or switch back to its machine to send.`,
                )
              : m(
                  msg`This machine's agent can't read "${{ title: strandedThread.title }}". Remove it, or switch back to ${{ owner }} to send.`,
                ),
        }),
      );
      return true;
    };
    if (onSideChat && sendCtx && sideChatCommand?.kind === "start") {
      const { replyTo } = sendCtx;
      const prompt = withReplyReference(sideChatCommand.prompt, replyTo);
      const { trimmedPrompt, sendableTerminalContexts } = deriveComposerSendState({
        prompt,
        imageCount: sendCtx.images.length + sendCtx.files.length,
        terminalContexts: sendCtx.terminalContexts,
        elementContextCount:
          sendCtx.previewAnnotations.length +
          sendCtx.reviewComments.length +
          sendCtx.referenceContexts.length,
      });
      const carriesContent =
        sendCtx.images.length > 0 ||
        sendCtx.files.length > 0 ||
        sendableTerminalContexts.length > 0 ||
        sendCtx.previewAnnotations.length > 0 ||
        sendCtx.reviewComments.length > 0 ||
        sendCtx.referenceContexts.length > 0 ||
        replyTo !== null;
      // An answer's text and attachments live in the question's draft, apart from this one.
      if (carriesContent && answeringQuestion) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Side chat not started")),
            description: m(msg("Remove the attachments and context, then send it again.")),
          }),
        );
        return;
      }
      let content: SideChatComposerContent | undefined;
      if (carriesContent) {
        if (warnStrandedThreadContext(prompt, sendCtx.referenceContexts)) return;
        const snapshot = snapshotComposerSend({
          prompt,
          images: sendCtx.images,
          files: sendCtx.files,
          terminalContexts: sendCtx.terminalContexts,
          sendableTerminalContexts,
          previewAnnotations: sendCtx.previewAnnotations,
          reviewComments: sendCtx.reviewComments,
          referenceContexts: sendCtx.referenceContexts,
          replyTo,
        });
        content = {
          from: composerDraftTarget,
          text: snapshot.messageText || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
          context: buildMessageContext({
            terminalContexts: snapshot.terminalContexts,
            reviewComments: snapshot.reviewComments,
            previewAnnotations: snapshot.previewAnnotations,
            referenceContexts: snapshot.referenceContexts,
            replyTo: snapshot.replyTo,
            attachments: snapshot.attachments.map((attachment) => ({
              attachment,
              attachmentId: attachment.id,
            })),
          }),
          titleSeed: deriveComposerSendTitle({ ...snapshot, messageText: trimmedPrompt }, m),
          attachments: snapshot.attachments,
        };
      }
      const targetAtSend = composerRef.current?.getAttachmentTargetKey();
      const started = await onSideChat(sideChatCommand.prompt, content);
      if (!started) return;
      sendCtx.dismissShownVoiceError();
      // Clear only what was sent; the user may have edited the draft or left meanwhile.
      if (
        currentRouteThreadKeyRef.current === routeThreadKey &&
        promptRef.current === promptAtSend
      ) {
        if (sendCtx.answeringPendingUserInput) {
          const composer = composerRef.current;
          if (composer && composer.getAttachmentTargetKey() === targetAtSend)
            composer.clearPendingAnswer();
          return;
        }
        setComposerDraftPrompt(composerDraftTarget, "");
        clearEditor();
      }
      return;
    }
    if (answeringQuestion) {
      if (directAnnotation || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        notifyDirectAnnotationAttached();
        return;
      }
      onAdvanceActivePendingUserInput();
      return;
    }
    if (!sendCtx?.providerAvailable) {
      notifyDirectAnnotationAttached();
      return;
    }
    const multipleModelSelections = sendCtx.multipleModelSelections;
    const approvalFeedbackTarget = pendingApprovalsRef.current.find(
      (approval) =>
        approval.supportsFeedback && approval.requestId === sendCtx.shownPendingApprovalIds[0],
    );
    const multipleModelBlock =
      multipleModelSelections === null
        ? null
        : multipleModelSendBlock({
            selectionCount: multipleModelSelections.length,
            environmentConnected:
              readEnvironmentPresentation(activeThread.environmentId)?.serverConfig != null,
            isLocalDraftThread,
            isGitRepo,
            missingBaseBranch: shouldRequireWorktreeBaseBranch({
              shouldCreateWorktree: true,
              activeThreadBranch,
              refsSettled: worktreeBaseRefsSettled,
              environmentUnavailable: activeEnvironmentUnavailable,
            }),
          });
    if (voice && multipleModelSelections !== null) return;
    if (multipleModelBlock === "environment-disconnected") {
      setThreadError(
        activeThread.id,
        m(msg("Connect to this environment before starting multiple models.")),
      );
      return;
    }
    if (multipleModelBlock === "needs-new-git-thread") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Choose models and a base branch")),
          description: m(
            msg("Multiple models need a new thread in a Git project. Each gets its own worktree."),
          ),
        }),
      );
      return;
    }
    const {
      images: sendContextImages,
      dismissShownVoiceError,
      files: composerFiles,
      terminalContexts: composerTerminalContexts,
      previewAnnotations: sendContextPreviewAnnotations,
      reviewComments: composerReviewComments,
      referenceContexts: composerReferenceContexts,
      replyTo,
      selectedProvider: ctxSelectedProvider,
      selectedModel: ctxSelectedModel,
      selectedProviderModels: ctxSelectedProviderModels,
      selectedPromptEffort: ctxSelectedPromptEffort,
      selectedModelSelection: ctxSelectedModelSelection,
    } = sendCtx;
    const { images: composerImages, previewAnnotations: composerPreviewAnnotations } =
      mergeDirectPreviewAnnotation({
        images: sendContextImages,
        fileCount: composerFiles.length,
        previewAnnotations: sendContextPreviewAnnotations,
        direct: directAnnotation,
      });
    // A direct "send annotation" writes the draft and sends in the same tick; the reference
    // must be in the text now, not after the next render.
    const promptForSend = withReplyReference(
      directAnnotation
        ? ensureInlineContextReferences(promptAtSend, [
            previewAnnotationContextReference(directAnnotation.annotation),
          ])
        : promptAtSend,
      replyTo,
    );
    if (warnStrandedThreadContext(promptForSend, composerReferenceContexts)) return;
    if (queuedRunEdit.isEditing) {
      // A queued message stays in its thread, so saving `/side` would send it to main.
      if (!directAnnotation && parseSideChatCommand(promptAtSend)) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Queued message not updated")),
            description: m(
              msg("A queued message can't move to a side chat. Remove /side or /btw to save it."),
            ),
          }),
        );
        return;
      }
      // Edit mode repurposes the composer: sending saves the queued message
      // in place instead of dispatching a new turn.
      await queuedRunEdit.saveEdit(
        {
          modelSelection: ctxSelectedModelSelection,
          prompt: promptForSend,
          images: composerImages,
          files: composerFiles,
          terminalContexts: composerTerminalContexts,
          reviewComments: composerReviewComments,
          previewAnnotations: composerPreviewAnnotations,
          referenceContexts: composerReferenceContexts,
          replyTo,
        },
        setThreadError,
        { dispatchMode, submissionIntent },
      );
      return;
    }
    const {
      trimmedPrompt: trimmed,
      sendableTerminalContexts: sendableComposerTerminalContexts,
      expiredTerminalContextCount,
      hasSendableContent,
    } = deriveComposerSendState({
      prompt: promptForSend,
      imageCount: composerImages.length + composerFiles.length,
      terminalContexts: composerTerminalContexts,
      elementContextCount:
        composerPreviewAnnotations.length +
        composerReviewComments.length +
        composerReferenceContexts.length,
    });
    const composerHoldsNoAttachedContext =
      composerImages.length === 0 &&
      composerFiles.length === 0 &&
      sendableComposerTerminalContexts.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerReferenceContexts.length === 0;
    const composerHoldsOnlyText = composerHoldsNoAttachedContext && replyTo === null;
    const feedbackCommand =
      ctxSelectedProvider === "codex" && composerHoldsNoAttachedContext
        ? parseCodexFeedbackCommand(trimmed)
        : null;
    if (feedbackCommand && multipleModelSelections === null) {
      if (!isServerThread || activeThread.activeProviderThreadId === null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(msg("Start a Codex thread first")),
            description: m(msg("Send a message before you submit feedback.")),
          }),
        );
        return;
      }
      feedbackUploadsInFlightRef.current.add(routeThreadKey);
      await submitCodexFeedback(
        {
          submission: {
            id: newMessageId(),
            command: trimmed,
            createdAt: new Date().toISOString(),
          },
          clearDraft: () => {
            const wasFollowUpDraft = isFollowUpDraft(composerDraftTarget);
            clearComposerDraftContent(composerDraftTarget);
            // The reply waits in the bar for the next message.
            if (replyTo) useComposerDraftStore.getState().setReplyTo(composerDraftTarget, replyTo);
            if (wasFollowUpDraft) markFollowUpDraft(composerDraftTarget);
            clearEditor();
          },
          onUpdate: (submission) => {
            setFeedbackSubmissionsByThreadKey((current) => {
              const existing = current[routeThreadKey] ?? [];
              const found = existing.some((entry) => entry.id === submission.id);
              return {
                ...current,
                [routeThreadKey]: found
                  ? existing.map((entry) => (entry.id === submission.id ? submission : entry))
                  : [...existing, submission],
              };
            });
          },
          upload: () =>
            uploadThreadFeedback({
              environmentId: activeThread.environmentId,
              input: { threadId: activeThread.id, ...feedbackCommand },
            }),
        },
        m,
      ).finally(() => {
        feedbackUploadsInFlightRef.current.delete(routeThreadKey);
      });

      return;
    }
    if (composerHoldsOnlyText && freshSessionAvailable && isClearComposerCommand(trimmed)) {
      armFreshSession(routeThreadKey);
      clearComposerDraftContent(composerDraftTarget);
      clearEditor();
      return;
    }
    // Read once: an arm made while this send is in flight belongs to the next message.
    const freshArm =
      freshSessionAvailable && multipleModelSelections === null
        ? readFreshSessionArm(routeThreadKey)
        : undefined;
    if (!hasSendableContent && !voice) {
      if (expiredTerminalContextCount > 0) {
        const toastCopy = buildExpiredTerminalContextToastCopy(
          expiredTerminalContextCount,
          "empty",
          m,
        );
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: toastCopy.title,
            description: toastCopy.description,
          }),
        );
      }
      return;
    }
    if (!activeProject) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(msg("Choose a project first")),
          description: m(msg("This draft no longer points to an available project.")),
        }),
      );
      return;
    }
    const threadIdForSend = activeThread.id;
    let projectIsGitRepo = knownIsGitRepo;
    if (
      knownIsGitRepo === undefined &&
      readEnvironmentPresentation(environmentId)?.serverConfig?.environment.capabilities
        .worktreeLaunchWithoutBaseRef !== true &&
      sendEnvMode === "worktree" &&
      !activeThreadBranch &&
      !activeThread.worktreePath &&
      !activeProjectIsScratch
    ) {
      // Older environments require a base ref in every worktree launch.
      projectIsGitRepo = true;
      const {
        result: status,
        draftReady,
        sameRoute,
      } = await waitBeforeSend(
        refreshLocalStatus({
          environmentId,
          input: { cwd: activeProject.workspaceRoot, omitResult: false },
        }),
      );
      if (!sameRoute || !draftReady) return;
      if (status._tag === "Success" && !("omitted" in status.value) && !status.value.isRepo) {
        projectIsGitRepo = false;
      }
    }
    const plainProjectBaseBranch = readWorktreeBaseBranch(activeProject);
    const {
      shouldCreateWorktree,
      missingWorktreeBaseBranch,
      baseBranchForWorktree,
      turnDispatchMode,
      shouldQueueBehindActiveRun,
    } = planComposerTurn({
      sendQueuesBehindSetup,
      isLocalDraftThread,
      sendEnvMode,
      worktreePath: activeThread.worktreePath,
      activeThreadBranch,
      projectIsGitRepo,
      plainProjectBaseBranch,
      isScratchProject: activeProjectIsScratch,
      worktreeBaseRefsSettled,
      environmentUnavailable: activeEnvironmentUnavailable,
      phase,
      dispatchMode,
      freshContext: freshArm !== undefined,
      deferredSteering,
    });
    if (missingWorktreeBaseBranch) {
      setThreadError(
        threadIdForSend,
        m(msg("Select a base branch before sending in New worktree mode.")),
      );
      return;
    }
    const checkingProject =
      shouldCreateWorktree && !baseBranchForWorktree && !activeProjectIsScratch;

    if (baseBranchForWorktree || checkingProject || multipleModelSelections !== null) {
      setAwaitingLayoutFor(routeThreadKey);
      const { result, draftReady, sameRoute } = await waitBeforeSend(
        ensureWorktreeLayoutApproved({
          environmentId,
          projectId: activeProject.id,
          projectTitle: activeProject.title,
        }).then(async (outcome) => {
          if (outcome.status === "proceed")
            await ensureProjectScriptsApproved(scopeProjectRef(environmentId, activeProject.id));
          return outcome;
        }),
      ).finally(() =>
        setAwaitingLayoutFor((current) => (current === routeThreadKey ? null : current)),
      );
      if (!sameRoute || !draftReady || result.status === "cancelled") return;
      if (result.status === "blocked") {
        setThreadError(threadIdForSend, result.message);
        return;
      }
    }
    const sendSnapshot = snapshotComposerSend({
      prompt: promptForSend,
      images: composerImages,
      files: composerFiles,
      terminalContexts: composerTerminalContexts,
      sendableTerminalContexts: sendableComposerTerminalContexts,
      previewAnnotations: composerPreviewAnnotations,
      reviewComments: composerReviewComments,
      referenceContexts: composerReferenceContexts,
      replyTo,
    });
    const composerAttachmentsSnapshot = sendSnapshot.attachments;
    const messageTextForSend = sendSnapshot.messageText;
    // Records bind attachments by their local id; the outbox rebinds them to the upload id
    // on delivery and the server to the persisted id.
    const outgoingMessageContext = buildMessageContext({
      terminalContexts: sendSnapshot.terminalContexts,
      reviewComments: sendSnapshot.reviewComments,
      previewAnnotations: sendSnapshot.previewAnnotations,
      referenceContexts: sendSnapshot.referenceContexts,
      replyTo: sendSnapshot.replyTo,
      attachments: composerAttachmentsSnapshot.map((attachment) => ({
        attachment,
        attachmentId: attachment.id,
      })),
    });
    const messageIdForSend = newMessageId();
    const messageCreatedAt = new Date().toISOString();
    const outgoingMessageText = formatOutgoingPrompt({
      provider: ctxSelectedProvider,
      model: ctxSelectedModel,
      models: ctxSelectedProviderModels,
      effort: ctxSelectedPromptEffort,
      text: messageTextForSend || (voice ? "" : ATTACHMENT_ONLY_BOOTSTRAP_PROMPT),
    });
    if (
      isCurrentRouteThread() &&
      composerRef.current?.validateProviderInput(outgoingMessageText) === false
    ) {
      return;
    }

    const multipleTargets: MultipleModelTarget[] = [];
    for (const target of resolveMultipleModelTargets(
      {
        selections: multipleModelSelections ?? [],
        providerInstanceEntries,
        messageText: messageTextForSend,
      },
      m,
    )) {
      if ("error" in target) {
        setThreadError(threadIdForSend, target.error);
        return;
      }
      if (
        isCurrentRouteThread() &&
        composerRef.current?.validateProviderInput(target.text) === false
      )
        return;
      multipleTargets.push(target);
    }

    sendInFlightRef.current = true;
    // A message sent while approvals are pending redirects the agent. They are declined only
    // here, after everything above has accepted the send and before the message enters the
    // outbox, so local commands and rejected drafts leave them alone.
    const approvalsToDecline =
      currentRouteThreadKeyRef.current === routeThreadKey
        ? pendingApprovalsRef.current.filter((approval) =>
            sendCtx.shownPendingApprovalIds.includes(approval.requestId),
          )
        : [];
    if (approvalsToDecline.length > 0 || approvalFeedbackTarget !== undefined) {
      // A draft edited since send, or a paste still landing in it, is no longer the message
      // the user sent.
      const attachmentIdsAtSend = composerAttachmentsSnapshot.map((attachment) => attachment.id);
      // A direct annotation send writes its image and reference into the draft as it sends,
      // so the live draft may still lack them; anything else differing is a real edit.
      const annotationImageId = directAnnotation?.image?.id;
      const attachmentIdsBeforeAnnotation = attachmentIdsAtSend.filter(
        (id) => id !== annotationImageId,
      );
      const sameIds = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
        left.length === right.length && left.every((id, index) => id === right[index]);
      const draftChangedSinceSend = () => {
        if (composerRef.current?.hasPendingAttachments() === true) return true;
        const sendContext = composerRef.current?.getSendContext();
        const attachmentIds = sendContext
          ? [...sendContext.images, ...sendContext.files].map((attachment) => attachment.id)
          : attachmentIdsAtSend;
        const promptUnchanged =
          promptRef.current === promptAtSend || promptRef.current === promptForSend;
        const attachmentsUnchanged =
          sameIds(attachmentIds, attachmentIdsAtSend) ||
          (annotationImageId !== undefined &&
            sameIds(attachmentIds, attachmentIdsBeforeAnnotation));
        const liveReply =
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.replyTo ?? null;
        return !promptUnchanged || !attachmentsUnchanged || liveReply !== replyTo;
      };
      const draftBeforeDecline = useComposerDraftStore
        .getState()
        .getComposerDraft(composerDraftTarget);
      const changedBeforeDecline = draftChangedSinceSend();
      const pendingIdsBeforeDecline = new Set(
        pendingApprovalsRef.current.map((approval) => approval.requestId),
      );
      const approvalResponding = approvalsToDecline.some((approval) =>
        respondingRequestIdsRef.current.includes(approval.requestId),
      );
      if (approvalFeedbackTarget !== undefined) {
        if (composerAttachmentsSnapshot.length > 0 || outgoingMessageContext !== undefined) {
          setThreadError(
            threadIdForSend,
            m(msg("Send approval feedback without attachments or added context.")),
          );
          sendInFlightRef.current = false;
          return;
        }
        if (
          changedBeforeDecline ||
          approvalResponding ||
          currentRouteThreadKeyRef.current !== routeThreadKey
        ) {
          sendInFlightRef.current = false;
          return;
        }
        const sent = await sendApprovalFeedback(
          approvalFeedbackTarget,
          messageTextForSend,
          onRespondToApprovalStable,
        ).catch(() => false);
        sendInFlightRef.current = false;
        if (
          sent &&
          !draftChangedSinceSend() &&
          currentRouteThreadKeyRef.current === routeThreadKey &&
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) ===
            draftBeforeDecline
        ) {
          clearComposerDraftContent(composerDraftTarget);
          clearEditor();
        }
        return;
      }
      const declined =
        !changedBeforeDecline &&
        !approvalResponding &&
        (await declinePendingApprovals(approvalsToDecline, onRespondToApprovalStable).catch(
          () => false,
        ));
      const draftChanged =
        changedBeforeDecline ||
        draftChangedSinceSend() ||
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) !==
          draftBeforeDecline;
      // An approval that arrived during the decline would block the redirect; keep the draft so
      // the next send declines it too.
      const approvalArrived = pendingApprovalsRef.current.some(
        (approval) => !pendingIdsBeforeDecline.has(approval.requestId),
      );
      if (
        !declined ||
        draftChanged ||
        approvalArrived ||
        currentRouteThreadKeyRef.current !== routeThreadKey
      ) {
        sendInFlightRef.current = false;
        const notice = approvalRedirectNotice(
          {
            draftChanged,
            declined,
            approvalResponding,
            approvalArrived,
          },
          m,
        );
        if (notice !== null) {
          toastManager.add({
            type: "info",
            title: notice,
            description: m(msg("Send again when it's ready.")),
          });
        }
        return;
      }
    }
    // Snapshot the next thread now; starting a turn can move this thread in the list.
    const advanceToNextThread =
      submissionIntent === "next" && !isLocalDraftThread
        ? (planAdvanceToNextThread(scopeThreadRef(environmentId, threadIdForSend)) ??
          handleNewThreadInActiveProject)
        : null;
    // A side chat draft becomes its fork first; its message then goes out like any other.
    const forkSideChatFirst = isLocalDraftThread ? sideChatDraftParentRef : null;
    const savedDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    const saveTurn = async () => {
      const title = deriveComposerSendTitle({ ...sendSnapshot, messageText: trimmed }, m);
      const localAttachments = captureOutboxAttachments(environmentId, composerAttachmentsSnapshot);
      const linkPullRequestUrl =
        isLocalDraftThread && forkSideChatFirst === null && multipleModelSelections === null
          ? checkoutPullRequestUrlToLink(
              draftId === null ? null : useComposerDraftStore.getState().getDraftSession(draftId),
            )
          : null;
      const sendGroup =
        isLocalDraftThread && draftId !== null
          ? draftSendGroup(
              useComposerDraftStore.getState().getDraftSession(draftId)?.group,
              environmentId,
              multipleTargets.length > 1 ? title : null,
            )
          : undefined;
      // Read live: a `/captain` in this same send set it after the last render.
      const startsAsCaptain =
        draftId !== null &&
        useComposerDraftStore.getState().getDraftSession(draftId)?.captain === true &&
        readEnvironmentCaptainsEnabled(environmentId);
      const targets =
        multipleModelSelections === null
          ? [
              {
                threadId: threadIdForSend,
                messageId: messageIdForSend,
                selection: ctxSelectedModelSelection,
                text: outgoingMessageText,
              },
            ]
          : multipleTargets.map((target) => ({
              ...target,
              threadId: newThreadId(),
              messageId: newMessageId(),
            }));
      await enqueueThreadOutboxTurns(
        targets.map((target) => {
          const prepareWorktree = multipleModelSelections !== null || shouldCreateWorktree;
          const worktree = prepareWorktree
            ? {
                projectCwd: activeProject.workspaceRoot,
                ...(multipleModelSelections !== null ? { requireWorktree: true } : {}),
                ...(startFromOrigin ? { startFromOrigin: true } : {}),
                ...(worktreeRepositories ? { repositories: worktreeRepositories } : {}),
              }
            : undefined;
          const worktreeBaseBranch =
            multipleModelSelections === null ? baseBranchForWorktree : activeThreadBranch;
          const pendingWorktree =
            worktree && !worktreeBaseBranch && !activeProjectIsScratch
              ? { ...worktree, ...(plainProjectBaseBranch ? { plainProjectBaseBranch } : {}) }
              : undefined;
          const bootstrap =
            isLocalDraftThread && forkSideChatFirst === null
              ? {
                  createThread: {
                    projectId: activeProject.id,
                    title,
                    modelSelection: target.selection,
                    runtimeMode,
                    branch: activeThreadBranch,
                    worktreePath:
                      multipleModelSelections === null ? activeThread.worktreePath : null,
                    createdAt: activeThread.createdAt,
                    ...(sendGroup ? { group: sendGroup } : {}),
                    ...(startsAsCaptain ? { captain: true } : {}),
                  },
                  ...(worktree && worktreeBaseBranch
                    ? {
                        prepareWorktree: {
                          ...worktree,
                          baseBranch: worktreeBaseBranch,
                        },
                        runSetupScript: true,
                      }
                    : {}),
                }
              : undefined;
          const provisionalWorkspace =
            workspaceIsProvisional &&
            bootstrap &&
            multipleModelSelections === null &&
            !activeProjectIsScratch
              ? {
                  projectCwd: activeProject.workspaceRoot,
                  ...(worktreeRepositories ? { repositories: worktreeRepositories } : {}),
                  ...(plainProjectBaseBranch ? { plainProjectBaseBranch } : {}),
                }
              : undefined;
          return {
            environmentId,
            input: {
              threadId: target.threadId,
              message: {
                messageId: target.messageId,
                role: "user" as const,
                text: target.text,
                attachments: [],
                ...(outgoingMessageContext ? { context: outgoingMessageContext } : {}),
              },
              modelSelection: target.selection,
              titleSeed: title,
              runtimeMode,
              dispatchMode: turnDispatchMode,
              ...(freshArm === undefined ? {} : { freshContext: true }),
              ...(bootstrap ? { bootstrap } : {}),
              createdAt: messageCreatedAt,
            },
            localAttachments,
            ...(savedDraft?.triagePrompt ? { triagePrompt: savedDraft.triagePrompt } : {}),
            ...(voice ? { voice } : {}),
            ...(pendingWorktree ? { pendingWorktree } : {}),
            ...(provisionalWorkspace ? { provisionalWorkspace } : {}),
            ...(localCheckoutBranchMismatch
              ? { branch: localCheckoutBranchMismatch.currentBranch }
              : {}),
            ...(draftId && multipleModelSelections === null ? { draftId } : {}),
            ...(linkPullRequestUrl ? { linkPullRequestUrl } : {}),
            background: submissionIntent === "background",
          };
        }),
      );
      dismissShownVoiceError();
      const refresh = skillReloadRefresh({
        prompt: trimmed,
        environmentId,
        instanceId: ctxSelectedModelSelection.instanceId,
        cwd: activeThread.worktreePath ?? activeProject.workspaceRoot,
      });
      if (refresh) void refreshProviders(refresh);
      if (multipleModelSelections === null && !shouldQueueBehindActiveRun) {
        // Anchor the sent turn when its acknowledged row arrives in the transcript.
        anchorNewTurn(
          scopedThreadKey(scopeThreadRef(environmentId, threadIdForSend)),
          messageIdForSend,
        );
      }
      if (
        isCurrentRouteThread() &&
        multipleModelSelections === null &&
        shouldDockDraftHeroForSubmission({ isDraftHeroState, activeThreadKey, submissionIntent }) &&
        activeThreadKey
      ) {
        const docking = runMobileComposerTransition(
          () => {
            captureDraftHeroLayout();
            setDockedDraftHeroThreadKey(activeThreadKey);
          },
          { active: panelAnimationsActive, durationMs: panelAnimationDurationMs },
        );
        // Awaiting only a real transition keeps an inline dock in the same render as the send.
        if (docking) await docking;
      }
      if (!sendQueuesBehindSetup) {
        beginWorktreeSetup(
          multipleModelSelections === null && (baseBranchForWorktree || checkingProject)
            ? { environmentId, threadId: threadIdForSend }
            : null,
        );
      }
      const cleared = releaseSentComposerDraft({
        target: composerDraftTarget,
        sent: savedDraft,
        attachments: composerAttachmentsSnapshot,
      });
      if (cleared) clearEditor();
      setThreadError(threadIdForSend, null);
      if (isLocalDraftThread) {
        // An earlier send of this draft can report itself not sent while this one prepares.
        toastManager.close(notSentToastId);
        if (multipleModelSelections === null)
          markPromotedDraftThreadByRef(scopeThreadRef(environmentId, threadIdForSend));
      }
      if (freshArm !== undefined) disarmFreshSession(routeThreadKey, freshArm);
      clearUsageLimitsFor(routeThreadKey);
      if (submissionIntent === "background") handleNewThreadInActiveProject();
      else if (advanceToNextThread !== null) {
        if (currentRouteThreadKeyRef.current === routeThreadKey && ownsPaneInput())
          advanceToNextThread();
      } else if (isLocalDraftThread && targets[0]) {
        void openPaneThread(
          { kind: "server", threadRef: scopeThreadRef(environmentId, targets[0].threadId) },
          { replace: true },
        );
      }
    };
    // Anything thrown while saving to the outbox shows on the thread; the send flag still clears.
    const sent =
      forkSideChatFirst === null
        ? { kind: "queued" as const, value: await settlePromise(saveTurn) }
        : await sendSideChatDraftMessage({
            parentRef: forkSideChatFirst,
            draftId,
            targetThreadId: threadIdForSend,
            enqueue: () => settlePromise(saveTurn),
          });
    if (sent.kind !== "queued") {
      if (sent.kind === "failed") setThreadError(threadIdForSend, sent.reason);
      sendInFlightRef.current = false;
      return;
    }
    const sendResult = sent.value;
    if (sendResult._tag === "Failure") {
      const error = squashAtomCommandFailure(sendResult);
      setThreadError(
        threadIdForSend,
        thrownErrorMessage(error, m) ?? m(msg("Could not save the pending message.")),
      );
    }
    sendInFlightRef.current = false;
    return sendResult._tag === "Success";
  };

  const prepareVoiceSend = (
    dispatchMode: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
  ) => {
    const sendCtx = composerRef.current?.getSendContext();
    if (!activeThread || !sendCtx) return null;
    // Dictating into the draft instead lets its own send explain the problem.
    if (
      threadContextsOutsideEnvironment({
        text: sendCtx.prompt,
        records: sendCtx.referenceContexts,
        environmentId,
        linkedEnvironments,
      }).length > 0
    )
      return null;
    if (isLocalDraftThread) {
      return async (voice: OutboxVoice) => {
        const queued = await sendWithLatestRouting(
          undefined,
          dispatchMode,
          submissionIntent,
          undefined,
          { draftId, voice },
        );
        if (!queued) throw new Error("Voice message was not queued.");
      };
    }
    if (!isServerThread) return null;
    const freshArm = freshSessionAvailable ? readFreshSessionArm(routeThreadKey) : undefined;
    const sent = snapshotComposerSend({
      ...sendCtx,
      prompt: withReplyReference(sendCtx.prompt, sendCtx.replyTo),
      sendableTerminalContexts: filterTerminalContextsWithText(sendCtx.terminalContexts),
    });
    const { attachments } = sent;
    const savedDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    const context = buildMessageContext({
      ...sent,
      attachments: attachments.map((attachment) => ({ attachment, attachmentId: attachment.id })),
    });
    const input = {
      threadId: activeThread.id,
      message: {
        messageId: newMessageId(),
        role: "user" as const,
        text: formatOutgoingPrompt({
          provider: sendCtx.selectedProvider,
          model: sendCtx.selectedModel,
          models: sendCtx.selectedProviderModels,
          effort: sendCtx.selectedPromptEffort,
          text: sent.messageText,
        }),
        attachments: [],
        ...(context ? { context } : {}),
      },
      modelSelection: sendCtx.selectedModelSelection,
      runtimeMode,
      dispatchMode: outboxDispatchMode({
        dispatchMode: freshTurnDispatchMode(dispatchMode, freshArm !== undefined),
        setupRunning: sendQueuesBehindSetup,
        deferredSteering,
      }),
      ...(freshArm === undefined ? {} : { freshContext: true }),
      createdAt: new Date().toISOString(),
    };
    const branch = localCheckoutBranchMismatch?.currentBranch;
    return async (voice: OutboxVoice) => {
      await enqueueThreadOutboxTurn({
        environmentId,
        input,
        voice,
        localAttachments: captureOutboxAttachments(environmentId, attachments),
        ...(branch === undefined ? {} : { branch }),
      });
      const cleared = releaseSentComposerDraft({
        target: composerDraftTarget,
        sent: savedDraft,
        attachments,
      });
      if (cleared) clearEditor();
      if (freshArm !== undefined) disarmFreshSession(routeThreadKey, freshArm);
    };
  };

  const onSendLatest = useStableCallback(onSend);
  const sendWithEnvironmentRefresh = async (...args: Parameters<typeof onSend>) => {
    const refresh =
      args[3] || sendInFlightRef.current || readPendingEnvironmentChange() !== null
        ? null
        : refreshBeforeSend(isGitRepo);
    if (refresh === null) return onSend(...args);
    const { result, draftReady } = await waitBeforeSend(refresh);
    if (!draftReady) return;
    if (result === "changed" || !isStillOpen()) return reportDraftChangedBeforeSend();
    if (result) return onSendLatest(...args);
  };
  const sendWithEnvironmentRefreshLatest = useStableCallback(sendWithEnvironmentRefresh);
  const onSendWithRouting = async (...args: Parameters<typeof onSend>) => {
    args[0]?.preventDefault();
    toastManager.close(notSentToastId);
    const workspaceDefault =
      draftId && !sendInFlightRef.current ? readPendingWorkspaceDefault(draftId) : null;
    if (workspaceDefault === null) return sendWithEnvironmentRefresh(...args);
    const { result, draftReady, sameRoute } = await waitBeforeSend(workspaceDefault);
    if (result === "moved") reportDraftChangedBeforeSend();
    if (result === false || result === "moved" || !draftReady) return;
    if (!sameRoute) return reportDraftChangedBeforeSend();
    return sendWithEnvironmentRefreshLatest(...args);
  };
  const sendWithLatestRouting = useStableCallback(onSendWithRouting);
  return {
    onSend: async (...args: Parameters<typeof onSend>) => {
      await onSendWithRouting(...args);
    },
    prepareVoiceSend,
    awaitingLayout: awaitingLayoutFor === routeThreadKey,
  };
}
