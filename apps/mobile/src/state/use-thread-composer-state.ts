import { useComposerAttachmentActions } from "./use-composer-attachment-actions";
import * as Effect from "effect/Effect";
import * as Dialog from "../components/ui/Dialog";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import { readEnvironmentScope, readEnvironmentScopeDenied } from "./session";
import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsUnsettled } from "@supaterm/client-runtime/state/shell";
import {
  runStopRequested,
  threadSteersDuringCompaction,
} from "@supaterm/client-runtime/state/thread-workflows";
import {
  announcedRun,
  isDetailBehindShell,
} from "@supaterm/client-runtime/state/thread-activity-announcement";
import {
  canResumeThread,
  deriveProviderSubagentStatus,
  deriveProviderExtensionStatuses,
  deriveResumableRunId,
  deriveLatestThreadRun,
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
  threadRuntimeHasInterruptibleRun,
} from "@supaterm/client-runtime/state/thread-execution";
import { useMemo, useRef, useState } from "react";

import {
  parseCodexFeedbackCommand,
  submitCodexFeedback,
  type CodexFeedbackSubmission,
} from "@supaterm/client-runtime/state/threads";
import {
  resolveThreadWorkingStartedAt,
  type ThreadStructure,
  type ThreadStructureVisibleTurnItem,
} from "@supaterm/client-runtime/state/models";
import type { UpgradedLegacyContext } from "@supaterm/shared/composerContextLegacy";
import { restoreAttachmentOnlyBootstrapPrompt } from "@supaterm/shared/composerContextReferences";
import { trimMessageText } from "@supaterm/shared/messageText";
import { composerContextSendBlockReason, reidentifyComposerContext } from "../lib/composerContext";
import { uuidv4 } from "../lib/uuid";

import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveThreadModelSelection,
} from "../lib/modelOptions";
import type { DraftComposerImageAttachment } from "../lib/composerImages";
import { scopedThreadKey } from "../lib/scopedEntities";
import { acknowledgedThreadMessagesAtom } from "./acknowledged-thread-messages";
import { selectPendingAcknowledgedMessages } from "../features/threads/pending-thread-feed";
import { threadAllowsProviderSwitch } from "./thread-provider-switching";
import { appAtomRegistry } from "./atom-registry";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
  uploadComposerAttachmentShared,
} from "./composer-attachment-uploads";
import {
  appendComposerDraftAttachments,
  insertComposerDraftContext,
  clearComposerDraft,
  clearComposerDraftContent,
  flushComposerDrafts,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  isFreshSessionPending,
  mergeComposerDraftContent,
  removeComposerDraftAttachment,
  sameComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  setFreshSessionPending,
  useComposerDraft,
  useComposerDraftSettings,
} from "./use-composer-drafts";
import { selectThreadModel } from "./thread-model-selection";
import { captainMenuState } from "@supaterm/client-runtime/state/captain";
import {
  isClearComposerCommand,
  parseCaptainCommand,
  parseSideChatCommand,
} from "@supaterm/shared/composerTrigger";
import { setThreadCaptain } from "../features/threads/threadCaptainActions";
import {
  compactionBlocksSteering,
  resolveComposerDispatchMode,
  type ActiveTurnComposerAction,
} from "@supaterm/client-runtime/state/composer-dispatch";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { errorI18nMessage, resolveMarkedText } from "@supaterm/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { prepareTurnAttachments } from "../lib/attachmentUpload";
import {
  DEFAULT_FOLLOW_UP_BEHAVIOR,
  outboxFollowUpDispatchMode,
  type FollowUpBehavior,
} from "../lib/followUpBehavior";
import { mobilePreferencesAtom } from "./preferences";
import { environmentThreadDetails } from "./threads";
import {
  endQueuedRunEdit,
  getQueuedRunEdit,
  visibleComposerDraftKey,
  isQueuedRunEditSaving,
  keptQueuedEditAttachments,
  startQueuedRunEditSave,
  queuedEditDraftKey,
  removeQueuedRunEditAttachment,
  resolveQueuedEditPayload,
  useQueuedRunEdit,
  useQueuedRunEditSaving,
} from "./queued-run-edit";
import { setPendingConnectionError } from "./use-remote-environment-registry";
import { clearThreadComposerError, setThreadComposerError } from "./thread-composer-error";
import {
  useQuietVisibleTurnItemsValue,
  useSelectedThreadOutline,
  useThreadStructureValue,
} from "./use-thread-detail";
import { useThreadSelection } from "./use-thread-selection";
import { enqueueThreadOutboxMessage } from "./thread-outbox";
import { enqueueVoiceThreadOutboxMessage } from "./thread-outbox-audio";
import type { VoiceMessageRecording } from "../features/voice-input/voiceInputSession";
import { hasComposerDraftOperations } from "./composerDraftOperations";
import { dispatchingQueuedMessageIdsAtom, useThreadOutboxMessages } from "./use-thread-outbox";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";
import { msg, useMessages, plural, part, type M } from "gt-react-native";

const EMPTY_QUEUE_WORKFLOW_ATOM = Atom.make<null>(null).pipe(
  Atom.withLabel("mobile-thread-queue-workflow:empty"),
);
const EMPTY_THREAD_SEQUENCE_ATOM = Atom.make(0);

const selectRuntime = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveThreadStructureRuntime(structure);
const selectLatestRun = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveLatestThreadRun(structure);
const selectRunlessWorkStartedAt = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveRunlessWorkStartedAt(structure);
const selectProviderSubagentStatus = (structure: ThreadStructure | null) =>
  structure === null ? null : deriveProviderSubagentStatus(structure);

function selectRunCompaction(activeRunId: string | null) {
  return (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) => {
    const compactMessage = rows.findLast(
      ({ item }) =>
        item.runId === activeRunId &&
        item.type === "user_message" &&
        item.text.trim().toLowerCase() === "/compact" &&
        item.attachments.length === 0,
    );
    return {
      commandActive:
        compactMessage !== undefined &&
        !rows.some(
          ({ item }) =>
            item.runId === activeRunId &&
            item.type === "compaction" &&
            (item.status === "completed" ||
              item.status === "failed" ||
              item.status === "interrupted" ||
              item.status === "cancelled"),
        ),
      running: rows.some(
        ({ item }) =>
          item.runId === activeRunId && item.type === "compaction" && item.status === "running",
      ),
    };
  };
}

export function appendReviewCommentToDraft(
  input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly draft: UpgradedLegacyContext;
    readonly attachments?: ReadonlyArray<DraftComposerImageAttachment>;
  },
  m: M,
): boolean {
  const threadKey = scopedThreadKey(input.environmentId, input.threadId);
  if (
    !insertComposerDraftContext(
      threadKey,
      reidentifyComposerContext(input.draft.text, input.draft.records, uuidv4),
    )
  ) {
    Dialog.alert(
      m(msg("Too many context items")),
      m(msg("Remove some context from the draft and try again.")),
    );
    return false;
  }
  if (input.attachments && input.attachments.length > 0) {
    const { rejected: rejectedCount } = appendComposerDraftAttachments(
      threadKey,
      input.attachments,
      { appendReference: true },
    );
    if (rejectedCount > 0) {
      setPendingConnectionError(
        m(
          msg`${plural(
            { count: rejectedCount },
            {
              one: part`${{ count: rejectedCount }} comment attachment was not added. Messages can contain at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
              other: part`${{ count: rejectedCount }} comment attachments were not added. Messages can contain at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
            },
          )}`,
        ),
      );
    }
  }
  return true;
}

/**
 * Resolved per call rather than captured, so a callback created before the
 * edit began still writes to the right place.
 */
function activeComposerDraftKey(thread: {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
}): string {
  return visibleComposerDraftKey(scopedThreadKey(thread.environmentId, thread.id));
}

export function useThreadDraftForThread(input: {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
}) {
  const threadKey =
    input.environmentId && input.threadId
      ? scopedThreadKey(input.environmentId, input.threadId)
      : null;
  const draft = useComposerDraft(threadKey);

  return {
    draftMessage: draft.text,
    draftContext: draft.context,
    draftAttachments: draft.attachments,
  };
}

export function useThreadComposerState(input: { readonly workspaceMissing?: boolean } = {}) {
  const {
    selectedThread: selectedThreadShell,
    selectedThreadCreation,
    selectedThreadRef,
    selectedEnvironmentRuntime,
  } = useThreadSelection();
  const resolve = useMessages();
  const selectedThreadProjection = useSelectedThreadOutline();
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const queuedMessagesByThreadKey = useThreadOutboxMessages();
  const dispatchingQueuedMessageIds = useAtomValue(dispatchingQueuedMessageIdsAtom);
  const [feedbackSubmissionsByThreadKey, setFeedbackSubmissionsByThreadKey] = useState<
    Record<string, ReadonlyArray<CodexFeedbackSubmission>>
  >({});
  const uploadThreadFeedback = useAtomCommand(threadEnvironment.uploadFeedback, {
    reportFailure: false,
  });
  const editQueuedRun = useAtomCommand(threadEnvironment.editQueuedRun, {
    label: "edit queued message",
    reportFailure: false,
  });
  const becomingCaptainRef = useRef(false);

  const selectedThreadKey = selectedThreadShell
    ? scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id)
    : null;
  // A save outlives this screen, so a thread reopened during it still shows the edit as saving.
  const isSavingQueuedEdit = useQueuedRunEditSaving(selectedThreadKey);
  const selectedThreadQueuedMessages = selectedThreadKey
    ? (queuedMessagesByThreadKey[selectedThreadKey] ?? []).filter(
        (message) => message.creation === undefined,
      )
    : [];
  // The thread sends one message at a time, the head of its queue.
  const dispatchingQueuedMessageId =
    (selectedThreadKey ? queuedMessagesByThreadKey[selectedThreadKey] : undefined)?.find(
      (message) => dispatchingQueuedMessageIds[message.messageId],
    )?.messageId ?? null;
  const feedbackSubmissions = selectedThreadKey
    ? (feedbackSubmissionsByThreadKey[selectedThreadKey] ?? [])
    : [];
  const dismissFeedback = (id: MessageId) => {
    if (!selectedThreadKey) return;
    setFeedbackSubmissionsByThreadKey((current) => ({
      ...current,
      [selectedThreadKey]: (current[selectedThreadKey] ?? []).filter((entry) => entry.id !== id),
    }));
  };
  const selectedThreadMessages = selectedThreadProjection?.projection.messages;
  const hasAcknowledgedForThread =
    selectedThreadKey !== null &&
    acknowledgedMessages.some(
      (entry) => scopedThreadKey(entry.environmentId, entry.threadId) === selectedThreadKey,
    );
  const selectedThreadSequence = useAtomValue(
    selectedThreadRef === null || !hasAcknowledgedForThread
      ? EMPTY_THREAD_SEQUENCE_ATOM
      : environmentThreadDetails.sequenceAtom(selectedThreadRef),
  );
  const selectedThreadPendingAcknowledgedMessages = selectPendingAcknowledgedMessages(
    acknowledgedMessages,
    {
      threadKey: selectedThreadKey,
      queuedMessages: selectedThreadQueuedMessages,
      sequence: selectedThreadSequence,
      projectedMessages: selectedThreadMessages,
    },
  );

  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const followUpBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
    : DEFAULT_FOLLOW_UP_BEHAVIOR;
  const deferredSteering =
    selectedEnvironmentRuntime?.serverConfig?.environment.capabilities.deferredSteering === true;
  const queueWorkflow = useAtomValue(
    selectedThreadRef === null
      ? EMPTY_QUEUE_WORKFLOW_ATOM
      : environmentThreadDetails.queueWorkflowAtom(selectedThreadRef, { deferredSteering }),
  );
  const moving =
    useAtomValue(
      selectedThreadRef === null
        ? EMPTY_QUEUE_WORKFLOW_ATOM
        : environmentThreadDetails.queueMovingAtom(selectedThreadRef),
    ) === true;
  const queuedRunEdit = useQueuedRunEdit(selectedThreadKey);
  const composerDraftKey =
    selectedThreadKey === null
      ? null
      : queuedRunEdit === null
        ? selectedThreadKey
        : queuedEditDraftKey(selectedThreadKey, queuedRunEdit.runId);
  const selectedDraft = useComposerDraftSettings(composerDraftKey);
  const threadDraftSettings = useComposerDraftSettings(selectedThreadKey);
  const selectedThreadQueueCount = selectedThreadQueuedMessages.length;
  const selectedThread = selectedThreadShell;
  const serverConfig = selectedEnvironmentRuntime?.serverConfig;
  const threadModelSelection = selectedThread
    ? resolveThreadModelSelection(serverConfig, selectedThread)
    : null;
  const modelSelection = selectedDraft.modelSelection ?? threadModelSelection;
  const providers = serverConfig?.providers;
  const runtimeMode = threadDraftSettings.runtimeMode ?? selectedThread?.runtimeMode ?? null;
  const canSwitchThreadProvider = threadAllowsProviderSwitch({
    thread: selectedThreadShell,
    projection: selectedThreadProjection?.projection,
  });
  const detailRuntime = useThreadStructureValue(selectedThreadRef, selectRuntime);
  const selectedThreadRuntime = selectedThreadProjection
    ? detailRuntime
    : (selectedThreadShell?.runtime ?? null);
  const selectActivityRun = useMemo(
    () => (structure: ThreadStructure | null) =>
      structure === null ? null : deriveThreadActivityRun(structure, providers),
    [providers],
  );
  const detailActivityRun = useThreadStructureValue(selectedThreadRef, selectActivityRun);
  const selectedThreadActivityRun = selectedThreadProjection
    ? detailActivityRun
    : (selectedThreadShell?.latestRun ?? null);
  const detailLatestRun = useThreadStructureValue(selectedThreadRef, selectLatestRun);
  const selectedThreadAnnouncedRun = announcedRun(
    selectedThreadActivityRun,
    selectedThreadProjection?.projection.runs ?? [],
  );
  const selectedThreadDetailBehindShell = isDetailBehindShell(
    selectedThreadProjection ? detailLatestRun : null,
    selectedThreadShell?.latestRun ?? null,
  );

  const activeRunId =
    selectedThreadRuntime?.activeRunId && threadRuntimeIsUnsettled(selectedThreadRuntime)
      ? selectedThreadRuntime.activeRunId
      : null;
  const selectCompaction = useMemo(() => selectRunCompaction(activeRunId), [activeRunId]);
  const runCompaction = useQuietVisibleTurnItemsValue(
    activeRunId === null ? null : selectedThreadRef,
    selectCompaction,
  );
  const compactCommandIsActive =
    selectedThreadQueuedMessages.some(
      (message) =>
        message.messageId === dispatchingQueuedMessageId &&
        message.text.trim().toLowerCase() === "/compact" &&
        message.attachments.length === 0,
    ) || runCompaction.commandActive;
  const compactionRunning = runCompaction.running;
  const isCompacting = compactCommandIsActive || compactionRunning;
  const compactionBlocksSteer = compactionBlocksSteering({
    compactCommandIsActive,
    compactionRunning,
    steersDuringCompaction: threadSteersDuringCompaction(selectedThreadProjection?.projection),
    run: selectedThreadProjection?.projection.runs.find((run) => run.id === activeRunId),
    messages: selectedThreadMessages,
  });
  const steerAwaitsStop = queueWorkflow?.canPromoteToSteer === true && !compactionBlocksSteer;
  const selectStopRequested = useMemo(
    () => (structure: ThreadStructure | null) => runStopRequested(structure, activeRunId),
    [activeRunId],
  );
  const stopRequested = useThreadStructureValue(
    steerAwaitsStop ? selectedThreadRef : null,
    selectStopRequested,
  );
  const canSteerActiveTurn = steerAwaitsStop && !stopRequested;
  const queueHeld = queueWorkflow?.isHeld === true;
  const lastErrorClass = selectedThreadRuntime?.lastErrorClass;
  const selectResumableRunId = useMemo(
    () => (structure: ThreadStructure | null) =>
      structure === null
        ? null
        : deriveResumableRunId(structure, lastErrorClass === undefined ? null : { lastErrorClass }),
    [lastErrorClass],
  );
  const resumableRunId = useThreadStructureValue(selectedThreadRef, selectResumableRunId);
  const canResume = selectedThreadProjection
    ? canResumeThread(selectedThreadProjection.projection, resumableRunId, queueHeld)
    : queueHeld;

  const runlessWorkStartedAt = useThreadStructureValue(
    selectedThreadRef,
    selectRunlessWorkStartedAt,
  );
  const activeWorkStartedAt = (() => {
    if (!selectedThreadShell) {
      return null;
    }
    return (
      resolveThreadWorkingStartedAt({
        latestRun: selectedThreadActivityRun,
        runtime: selectedThreadRuntime,
      }) ?? runlessWorkStartedAt
    );
  })();
  const runlessWorkActive = runlessWorkStartedAt !== null;

  const providerSubagentStatus = useThreadStructureValue(
    selectedThreadRef,
    selectProviderSubagentStatus,
  );

  const activeThreadBusy = threadRuntimeIsUnsettled(selectedThreadRuntime);
  const interruptibleRunId = threadRuntimeHasInterruptibleRun(selectedThreadRuntime)
    ? (selectedThreadRuntime?.activeRunId ?? null)
    : null;

  const cancelQueuedRunEdit = () => {
    if (selectedThreadKey === null) return;
    endQueuedRunEdit(selectedThreadKey);
  };

  const onRemoveQueuedEditAttachment = (attachmentId: string) => {
    if (selectedThreadKey === null) return;
    removeQueuedRunEditAttachment(selectedThreadKey, attachmentId);
  };

  const saveQueuedRunEdit = async () => {
    const thread = selectedThreadShell;
    if (!thread) return;
    const threadKey = scopedThreadKey(thread.environmentId, thread.id);
    const edit = getQueuedRunEdit(threadKey);
    if (edit === null) return;
    const draftKey = queuedEditDraftKey(threadKey, edit.runId);
    if (hasComposerDraftOperations(draftKey)) {
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        resolve(msg("Wait for draft changes to finish before saving.")),
      );
      return;
    }
    const draft = getComposerDraftSnapshot(draftKey);
    const text = trimMessageText(draft.text);
    const keptAttachments = keptQueuedEditAttachments(edit, draft.context);
    if (text.length === 0 && keptAttachments.length === 0 && draft.attachments.length === 0) {
      Dialog.alert(
        resolve(msg("Add a message")),
        resolve(msg("A queued message cannot be left empty.")),
      );
      return;
    }
    if (keptAttachments.length + draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        resolve(msg("Too many attachments")),
        resolve(
          msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        ),
      );
      return;
    }
    // A queued message stays in its thread, so saving `/side` would send it to main.
    if (parseSideChatCommand(text)) {
      Dialog.alert(
        resolve(msg("Queued message not updated")),
        resolve(
          msg`A queued message can't move to a side chat. Remove ${{ side: "/side" }} or ${{ btw: "/btw" }} to save it.`,
        ),
      );
      return;
    }
    const finishSave = startQueuedRunEditSave(threadKey);
    if (finishSave === null) return;
    const prepared = await settlePromise(() =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId: thread.environmentId,
          attachments: draft.attachments,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(thread.environmentId, attachment),
        }),
      ),
    );
    if (AsyncResult.isFailure(prepared)) {
      finishSave(false);
      const error = squashAtomCommandFailure(prepared);
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        error instanceof Error
          ? error.message
          : resolve(msg("Your edit is still in the composer.")),
      );
      return;
    }
    if (prepared.value.status !== "ready") {
      finishSave(false);
      return;
    }
    const payload = resolveQueuedEditPayload({
      edit,
      draftContext: draft.context,
      draftAttachments: draft.attachments,
      uploaded: prepared.value.attachments,
    });
    const result = await editQueuedRun({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        runId: edit.runId,
        text: restoreAttachmentOnlyBootstrapPrompt(text, payload.attachments.length > 0),
        ...(!edit.followsThreadSelection || draft.modelSelection
          ? { modelSelection: draft.modelSelection ?? thread.modelSelection }
          : {}),
        edit: {
          messageId: edit.messageId,
          attachments: payload.attachments,
          ...(payload.context ? { context: payload.context } : {}),
        },
      },
    });
    if (result._tag !== "Success") {
      // The run left the queue during the save; its exit already told the composer what happened.
      if (!finishSave(false)) return;
      const refusal =
        result._tag === "Failure" ? errorI18nMessage(squashAtomCommandFailure(result)) : undefined;
      Dialog.alert(
        resolve(msg("Could not save the queued message")),
        refusal === undefined
          ? resolve(msg("It may have already started. Your edit is still in the composer."))
          : resolveMarkedText(refusal, resolve),
      );
      return;
    }
    // False when the edit was cancelled or begun again meanwhile; its draft is the newer edit's.
    if (finishSave(true)) {
      clearComposerDraft(draftKey, {
        deferAttachmentCleanup: true,
      });
    }
    scheduleUnusedComposerAttachmentCleanup(draft.attachments);
  };

  // Resolved at send, not drain: the outbox can deliver minutes later.
  const resolveFollowUpDispatchMode = (
    activeTurnDefault: FollowUpBehavior,
    followUpOverride?: ActiveTurnComposerAction,
  ) => {
    const followUpAction = resolveComposerDispatchMode({
      running: activeThreadBusy,
      canSteer: canSteerActiveTurn,
      alternateModifier: followUpOverride !== undefined && followUpOverride !== activeTurnDefault,
      activeTurnDefault,
    });
    // A send while the thread is still being created or its worktree set up
    // waits behind that work, so the server can hold it if the setup ends
    // without a worktree. Before detail loads, the shell's latest run can be
    // a queued follow-up while its runtime still reports the setup.
    const setupRunning =
      selectedThreadCreation !== null ||
      [selectedThreadActivityRun?.status, selectedThreadRuntime?.status].some(
        (status) => status === "preparing" || status === "starting",
      );
    return outboxFollowUpDispatchMode({ followUpAction, setupRunning, deferredSteering });
  };

  /** Queues a recording as the message; it moves into the outbox before it shows as queued. */
  const onSendVoiceMessage = async (
    recording: VoiceMessageRecording,
  ): Promise<MessageId | null> => {
    const thread = selectedThreadShell;
    if (!thread || selectedThreadCreation?.outcome?.kind === "failed") return null;
    const threadKey = scopedThreadKey(thread.environmentId, thread.id);
    if (
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      readEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope)
    ) {
      setThreadComposerError(threadKey, resolve(msg("This connection cannot control this task.")));
      return null;
    }
    const draft = getComposerDraftSnapshot(threadKey);
    const dispatchMode = resolveFollowUpDispatchMode(followUpBehavior);
    const freshContext = isFreshSessionPending(threadKey);
    const metadata = makeQueuedMessageMetadata();
    const messageId = MessageId.make(metadata.messageId);
    clearThreadComposerError(threadKey);
    if (freshContext) setFreshSessionPending(threadKey, false);
    return enqueueVoiceThreadOutboxMessage(
      recording.uri,
      {
        environmentId: thread.environmentId,
        threadId: thread.id,
        messageId,
        commandId: CommandId.make(metadata.commandId),
        text: draft.text,
        attachments: draft.attachments,
        context: draft.context,
        modelSelection:
          draft.modelSelection ??
          resolveThreadModelSelection(selectedEnvironmentRuntime?.serverConfig, thread),
        runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
        ...(dispatchMode === null ? {} : { dispatchMode }),
        ...(freshContext ? { freshContext: true } : {}),
        createdAt: metadata.createdAt,
      },
      {
        durationMs: recording.durationMs,
        language: recording.locale,
        destination: recording.destination,
        draft: recording.draft,
      },
    ).then(
      () => {
        if (
          (draft.text || draft.context || draft.attachments.length > 0) &&
          sameComposerDraftContent(draft, getComposerDraftSnapshot(threadKey))
        ) {
          clearComposerDraftContent(threadKey);
          // The outbox now holds the message; a kill before the debounced save would bring the draft back.
          void flushComposerDrafts().catch((error) => {
            console.warn("[composer-drafts] failed to persist a sent draft", error);
          });
        }
        return messageId;
      },
      (error: unknown) => {
        if (freshContext) setFreshSessionPending(threadKey, true);
        setThreadComposerError(
          threadKey,
          error instanceof Error
            ? error.message
            : resolve(msg("The recording couldn't be queued.")),
        );
        return null;
      },
    );
  };

  const onSendMessage = async (
    followUpOverride?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ): Promise<MessageId | null> => {
    if (
      selectedThreadShell &&
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    )
      return null;
    if (!selectedThreadShell) {
      return null;
    }
    // A rejected creation never made the thread; its failure card owns the
    // next step. A pending one takes follow-ups queued behind it.
    if (selectedThreadCreation?.outcome?.kind === "failed") {
      return null;
    }

    const editKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    if (getQueuedRunEdit(editKey) !== null) {
      await saveQueuedRunEdit();
      return null;
    }
    if (input.workspaceMissing) return null;

    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const draft = getComposerDraftSnapshot(threadKey);
    if (appAtomRegistry.get(composerContextImportsAtom)[threadKey]) return null;
    const thread = selectedThreadShell;
    const captainCommand = beforeDispatch === undefined ? parseCaptainCommand(draft.text) : null;
    if (
      captainCommand &&
      selectedThreadCreation === null &&
      captainMenuState(
        thread,
        selectedEnvironmentRuntime?.serverConfig?.settings.captainsEnabled === true,
      ) === false
    ) {
      if (becomingCaptainRef.current) return null;
      becomingCaptainRef.current = true;
      const became = await setThreadCaptain(thread, true, resolve);
      becomingCaptainRef.current = false;
      const current = getComposerDraftSnapshot(threadKey);
      if (!became || current.text !== draft.text || current.attachments !== draft.attachments) {
        return null;
      }
      // The role is set, so only the words after the command are left to send, now or on a retry.
      setComposerDraftText(threadKey, captainCommand.prompt);
      return onSendMessage(followUpOverride, beforeDispatch, onWillEnqueue);
    }
    const text = trimMessageText(draft.text);
    const attachments = draft.attachments;
    if (
      composerAttachmentUploadBlockReason(
        {
          environmentId: selectedThreadShell.environmentId,
          attachments,
          connected: selectedEnvironmentRuntime?.connectionState === "connected",
          serverConfig: selectedEnvironmentRuntime?.serverConfig ?? null,
          states: appAtomRegistry.get(composerAttachmentUploadsAtom),
        },
        resolve,
      ) !== null
    )
      return null;
    if (text.length === 0 && attachments.length === 0) {
      return null;
    }
    // A redirect's text answers its approval, so /clear there is that text, not the command.
    if (
      beforeDispatch === undefined &&
      selectedEnvironmentRuntime?.serverConfig?.environment.capabilities.freshContext === true &&
      thread.latestRun != null &&
      attachments.length === 0 &&
      draft.context === undefined &&
      isClearComposerCommand(text)
    ) {
      setFreshSessionPending(threadKey, true);
      clearComposerDraftContent(threadKey);
      return null;
    }
    // A send-failure restore appends with restore: true so it never drops the
    // user's files, which can leave the draft over the cap. Sending it anyway
    // would enqueue a message that outbox recovery rejects forever, so block
    // here until the user removes attachments.
    if (attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        resolve(msg("Too many attachments")),
        resolve(
          msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        ),
      );
      return null;
    }

    const contextBlockReason = composerContextSendBlockReason(draft.context, resolve);
    if (contextBlockReason) {
      Dialog.alert(resolve(msg("Too much context")), contextBlockReason);
      return null;
    }

    const serverConfig = selectedEnvironmentRuntime?.serverConfig;
    const modelSelection =
      draft.modelSelection ?? resolveThreadModelSelection(serverConfig, thread);
    if (
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        thread.projectId,
        resolve,
      );
      Dialog.alert(title, detail);
      return null;
    }
    const provider = serverConfig?.providers.find(
      (entry) => entry.instanceId === modelSelection.instanceId,
    );
    const feedbackCommand =
      attachments.length === 0 && provider?.driver === "codex"
        ? parseCodexFeedbackCommand(text)
        : null;
    if (feedbackCommand) {
      if (!readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope))
        return null;
      if (thread.activeProviderThreadId === null) {
        Dialog.alert(
          resolve(msg`Start a ${{ provider: "Codex" }} thread first`),
          resolve(msg("Send a message before you submit feedback.")),
        );
        return null;
      }
      const metadata = makeQueuedMessageMetadata();
      await submitCodexFeedback(
        {
          submission: {
            id: MessageId.make(metadata.messageId),
            command: text,
            createdAt: metadata.createdAt,
          },
          clearDraft: () => clearComposerDraftContent(threadKey),
          onUpdate: (submission) => {
            setFeedbackSubmissionsByThreadKey((current) => {
              const existing = current[threadKey] ?? [];
              const found = existing.some((entry) => entry.id === submission.id);
              return {
                ...current,
                [threadKey]: found
                  ? existing.map((entry) => (entry.id === submission.id ? submission : entry))
                  : [...existing, submission],
              };
            });
          },
          upload: () =>
            uploadThreadFeedback({
              environmentId: thread.environmentId,
              input: { threadId: thread.id, ...feedbackCommand },
            }),
        },
        resolve,
      );
      return null;
    }

    if (beforeDispatch !== undefined) {
      const response = await beforeDispatch(
        text,
        attachments.length > 0 || draft.context !== undefined,
      );
      if (!response) return null;
      // A context paste still landing, or any draft or settings change while approvals were
      // declined, means this snapshot is no longer what the user sent.
      if (appAtomRegistry.get(composerContextImportsAtom)[threadKey]) return null;
      const current = getComposerDraftSnapshot(threadKey);
      if (
        current.text !== draft.text ||
        JSON.stringify(current.context) !== JSON.stringify(draft.context) ||
        JSON.stringify(current.modelSelection) !== JSON.stringify(draft.modelSelection) ||
        current.runtimeMode !== draft.runtimeMode ||
        current.attachments.length !== attachments.length ||
        current.attachments.some((attachment, index) => attachment.id !== attachments[index]?.id)
      )
        return null;
      if (response === "responded") {
        clearComposerDraftContent(threadKey);
        return null;
      }
    }

    // A redirect declined approvals to steer the waiting turn, not to queue behind it.
    const followUpDispatchMode = resolveFollowUpDispatchMode(
      beforeDispatch !== undefined ? "steer" : followUpBehavior,
      followUpOverride,
    );

    // A redirect belongs to the approval it answers; the armed session waits for the next message.
    const freshContext = beforeDispatch === undefined && isFreshSessionPending(threadKey);
    const metadata = makeQueuedMessageMetadata();
    const messageId = MessageId.make(metadata.messageId);
    onWillEnqueue?.();
    clearThreadComposerError(threadKey);
    const enqueuePromise = enqueueThreadOutboxMessage({
      environmentId: selectedThreadShell.environmentId,
      threadId: selectedThreadShell.id,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text,
      attachments,
      context: draft.context,
      modelSelection,
      runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
      ...(followUpDispatchMode === null ? {} : { dispatchMode: followUpDispatchMode }),
      ...(freshContext ? { freshContext: true } : {}),
      createdAt: metadata.createdAt,
    });
    clearComposerDraftContent(threadKey, { deferAttachmentCleanup: true });
    if (freshContext) setFreshSessionPending(threadKey, false);
    enqueuePromise.then(
      () => {
        // The outbox now holds the message; a kill before the debounced save would bring the draft back.
        void flushComposerDrafts().catch((error) => {
          console.warn("[composer-drafts] failed to persist a sent draft", error);
        });
        scheduleUnusedComposerAttachmentCleanup(attachments);
      },
      (error: unknown) => {
        // Restore text via merge (idempotent) but attachments via the uncapped
        // append: the merge path slots existing attachments first and truncates
        // at the send limit, which would silently drop this message's images if
        // the user attached new ones while the write was in flight.
        void mergeComposerDraftContent(threadKey, {
          text,
          context: draft.context,
          attachments: [],
        });
        appendComposerDraftAttachments(threadKey, attachments, { restore: true });
        if (freshContext) setFreshSessionPending(threadKey, true);
        setThreadComposerError(
          threadKey,
          error instanceof Error
            ? error.message
            : resolve(msg("Failed to save the queued message.")),
        );
      },
    );
    return messageId;
  };

  /** Queues a standalone text command such as `/goal clear` and leaves the composer draft alone. */
  const onSendCommand = async (text: string) => {
    if (
      input.workspaceMissing ||
      !selectedThreadShell ||
      selectedThreadCreation !== null ||
      (selectedEnvironmentRuntime?.connectionState === "connected" &&
        !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope))
    ) {
      return null;
    }
    const thread = selectedThreadShell;
    // Goal commands belong to the thread itself, not the model or modes picked in the draft.
    const serverConfig = selectedEnvironmentRuntime?.serverConfig;
    const modelSelection = resolveThreadModelSelection(serverConfig, thread);
    if (
      selectedEnvironmentRuntime?.connectionState === "connected" &&
      isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        modelSelection,
        thread.projectId,
        resolve,
      );
      Dialog.alert(title, detail);
      return null;
    }
    const metadata = makeQueuedMessageMetadata();
    const messageId = MessageId.make(metadata.messageId);
    await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text,
      restoreToDraft: false,
      attachments: [],
      modelSelection,
      runtimeMode: thread.runtimeMode,
      createdAt: metadata.createdAt,
    });
    return messageId;
  };

  const onChangeDraftMessage = (value: string) => {
    if (!selectedThreadShell) {
      return;
    }

    const threadKey = activeComposerDraftKey(selectedThreadShell);
    setComposerDraftText(threadKey, value);
  };

  const {
    onPickDraftMedia,
    onPickDraftFiles,
    onNativePasteImages,
    onNativePasteText,
    onAttachPreviewFile,
  } = useComposerAttachmentActions({
    draftKey: selectedThreadShell ? activeComposerDraftKey(selectedThreadShell) : null,
    serverConfig: selectedEnvironmentRuntime?.serverConfig,
    queuedEditThreadKey: queuedRunEdit === null ? null : selectedThreadKey,
  });

  const onRemoveDraftImage = (imageId: string) => {
    if (!selectedThreadShell) {
      return;
    }

    const threadKey = activeComposerDraftKey(selectedThreadShell);
    removeComposerDraftAttachment(threadKey, imageId);
  };

  const onUpdateModelSelection = (value: ModelSelection) => {
    if (!selectedThreadShell) {
      return;
    }
    selectThreadModel(
      {
        environmentId: selectedThreadShell.environmentId,
        threadId: selectedThreadShell.id,
        draftKey: activeComposerDraftKey(selectedThreadShell),
      },
      value,
      resolve,
    );
  };

  return {
    feedbackSubmissions,
    dismissFeedback,
    selectedThreadActivityRun,
    selectedThreadAnnouncedRun,
    selectedThreadDetailBehindShell,
    selectedThreadQueueCount,
    selectedThreadQueuedMessages,
    sendsAwaitingRun:
      selectedThreadQueuedMessages.length > 0 ||
      selectedThreadPendingAcknowledgedMessages.length > 0,
    selectedThreadPendingAcknowledgedMessages,
    dispatchingQueuedMessageId,
    activeWorkStartedAt,
    runlessWorkActive,
    extensionStatuses: deriveProviderExtensionStatuses(
      selectedThreadProjection?.projection ?? null,
    ),
    providerSubagentStatus,
    isCompacting,
    composerDraftKey,
    followUpBehavior,
    canSteerActiveTurn,
    queueHeld,
    resumableRunId,
    canResume: canResume && !moving,
    queuedRunEdit,
    isSavingQueuedEdit,
    cancelQueuedRunEdit,
    onRemoveQueuedEditAttachment,
    modelSelection,
    canSwitchThreadProvider,
    runtimeMode,
    activeThreadBusy,
    interruptibleRunId,
    onChangeDraftMessage,
    onPickDraftMedia,
    onPickDraftFiles,
    onNativePasteImages,
    onAttachPreviewFile: async (loadFile: Parameters<typeof onAttachPreviewFile>[0]) => {
      if (selectedThreadKey !== null && isQueuedRunEditSaving(selectedThreadKey)) {
        Dialog.alert(resolve(msg("Could not attach photo or video")), resolve(msg("Try again.")));
        return;
      }
      await onAttachPreviewFile(loadFile);
    },
    onNativePasteText,
    onRemoveDraftImage,
    onSendMessage,
    onSendVoiceMessage,
    onUpdateModelSelection,
    onSendCommand,
  };
}
