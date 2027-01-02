import {
  deliveryNotice,
  threadOutboxCommandIssue,
  type ThreadOutboxIssue,
} from "@supaterm/client-runtime/thread-outbox";
import { logDiagnostic } from "../lib/diagnosticLog";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { trimMessageText } from "@supaterm/shared/messageText";
import { setBackgroundUse } from "@supaterm/client-runtime/connection";
import { isBackgroundWorkRefusal } from "@supaterm/client-runtime/state/thread-execution";
import * as Dialog from "../components/ui/Dialog";
import { startAcknowledgedThreadMessageCleanup } from "./acknowledgedThreadMessageCleanup";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import {
  type AtomCommand,
  type AtomCommandResult,
  awaitAtomResult,
  reportAtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { threadFamilyRead, type ThreadFamilyRead } from "@supaterm/client-runtime/state/threads";
import { currentThreadGroup } from "@supaterm/client-runtime/state/thread-groups";
import { deriveThreadTitleSeed } from "@supaterm/client-runtime/operations";
import { translatableMessage } from "@supaterm/client-runtime/errors";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { CommandId, type EnvironmentId, type MessageId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import { DEFAULT_RUNTIME_MODE } from "@supaterm/contracts/providerPolicy";
import { managedRuntimeModeDenial } from "@supaterm/client-runtime/contract-labels";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { createDebugLogger } from "../lib/debugLog";
import type { DraftComposerAttachment } from "../lib/composerImages";
import { scopedThreadKey } from "../lib/scopedEntities";
import { buildProjectThreadStartTurnInput } from "../lib/projectThreadStartTurn";
import { serializeComposerMessageForServer, uploadedComposerContext } from "../lib/composerContext";
import { prepareTurnAttachments } from "../lib/attachmentUpload";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
} from "../lib/modelOptions";
import {
  retainAcknowledgedThreadMessage,
  forgetAcknowledgedThreadMessage,
} from "./acknowledged-thread-messages";
import { appAtomRegistry } from "./atom-registry";
import { isNewTaskDraftKey, restoredNewTaskDraftKey } from "./new-task-draft-key";
import {
  clearPendingThreadCreationOutcome,
  launchingCreationIds,
  pendingThreadCreationOutcomesAtom,
  recordPendingThreadCreationOutcome,
} from "./pending-thread-creation";
import { orchestrationEnvironment } from "./orchestration";
import { environmentProjects } from "./projects";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { prepareQueuedThreadCreation } from "./queued-thread-creation";
import { fetchVcsRefs } from "./vcs";
import { uploadComposerAttachmentShared } from "./composer-attachment-uploads";
import { recordQueuedAttachmentUploads } from "./queued-attachment-uploads";
import { gitEnvironment } from "./git";
import { environmentsGranting } from "./launch-fresh";
import { readEnvironmentScope } from "./session";
import {
  confirmThreadOutboxMessageQueued,
  threadOutboxManager,
  threadOutboxRevision,
  updateThreadOutboxMessage,
} from "./thread-outbox";
import { removeThreadOutboxMessage } from "./thread-outbox-removal";
import {
  queuedVoiceRecordingFile,
  releaseUnusedQueuedVoiceRecordings,
} from "./thread-outbox-audio";
import {
  queuedVoiceTranscriptionInputsAtom,
  resolveQueuedVoiceTranscriber,
} from "../features/voice-input/voiceDestination";
import {
  isQueuedThreadCreationSendable,
  resolveThreadOutboxDeliveryAction,
  resolveThreadOutboxDispatchStep,
  resolveThreadOutboxFailureAction,
  resolveQueuedThreadSettings,
  resolveQueuedVoiceTranscription,
  shouldRetryThreadOutboxDelivery,
  threadOutboxRetryDelayMs,
  type QueuedThreadCreation,
  type QueuedThreadMessage,
  type ThreadOutboxCommandStage,
  type ThreadOutboxFailureAction,
} from "./thread-outbox-model";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
} from "./threads";
import {
  appendComposerDraftAttachments,
  applyComposerDraftContent,
  captureComposerDraftMerge,
  clearComposerDraft,
  composerDraftsAtom,
  flushComposerDrafts,
  type ComposerDraftMergeReceipt,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  replaceComposerDraftAttachments,
  undoComposerDraftMerge,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";
import {
  dispatchingQueuedMessageIdsAtom,
  editingQueuedMessageIdsAtom,
  retryingQueuedMessageIdsAtom,
  type QueuedMessageRetry,
  threadOutboxShellStatusesAtom,
  transcribingQueuedMessageIdsAtom,
} from "./use-thread-outbox";
import { clearThreadComposerError, setThreadComposerError } from "./thread-composer-error";
import { workspaceConnections } from "./workspace";
import { msg, type M, getMessages } from "gt-react-native";
import {
  VoiceTranscriptionError,
  type VoiceTranscriber,
} from "@supaterm/client-runtime/voice-input";

const threadOutboxDebug = createDebugLogger("thread-outbox");

function isRpcClientDecodeDefect(error: unknown): boolean {
  if (
    typeof error !== "object" ||
    error === null ||
    !("_tag" in error) ||
    error._tag !== "RpcClientError"
  ) {
    return false;
  }
  const reason: unknown = (error as { readonly reason?: unknown }).reason;
  return (
    typeof reason === "object" &&
    reason !== null &&
    "_tag" in reason &&
    reason._tag === "RpcClientDefect"
  );
}

function isOrdinaryThreadOutboxTransportFailure(error: unknown): boolean {
  return shouldRetryThreadOutboxDelivery(error) && !isRpcClientDecodeDefect(error);
}

function logThreadOutboxDeliveryFailure(input: {
  readonly stage: ThreadOutboxCommandStage;
  readonly error: unknown;
  readonly action: ThreadOutboxFailureAction | "hold";
  readonly context: Record<string, unknown>;
}) {
  const { action } = input;
  if (action === "restore") logDiagnostic("message.failed");
  const details = { ...input.context, stage: input.stage, action };
  if (action === "retry" && !isRpcClientDecodeDefect(input.error)) {
    threadOutboxDebug.log("queued message delivery failed", details);
  } else {
    console.warn("[thread-outbox] queued message delivery failed", details);
  }
}

function logThreadOutboxUploadFailure(queuedMessage: QueuedThreadMessage, error: unknown): void {
  const context = {
    environmentId: queuedMessage.environmentId,
    threadId: queuedMessage.threadId,
    messageId: queuedMessage.messageId,
  };
  logDiagnostic("attachment.failed");
  if (isOrdinaryThreadOutboxTransportFailure(error)) {
    threadOutboxDebug.log("attachment upload failed; retrying", { ...context, error });
  } else {
    console.warn("[thread-outbox] failed to upload attachments", { ...context, error });
  }
}

function setQueuedMessageRetrying(
  queuedMessageId: MessageId,
  retrying: QueuedMessageRetry | false,
): void {
  const { [queuedMessageId]: current, ...others } = appAtomRegistry.get(
    retryingQueuedMessageIdsAtom,
  );
  if ((current ?? false) === retrying) return;
  appAtomRegistry.set(
    retryingQueuedMessageIdsAtom,
    retrying ? { ...others, [queuedMessageId]: retrying } : others,
  );
}

function setQueuedMessageTranscribing(queuedMessageId: MessageId, transcribing: boolean): void {
  const { [queuedMessageId]: current, ...others } = appAtomRegistry.get(
    transcribingQueuedMessageIdsAtom,
  );
  if ((current === true) === transcribing) return;
  appAtomRegistry.set(
    transcribingQueuedMessageIdsAtom,
    transcribing ? { ...others, [queuedMessageId]: true } : others,
  );
}

function beginDispatchingQueuedMessage(queuedMessageId: MessageId): void {
  appAtomRegistry.set(dispatchingQueuedMessageIdsAtom, {
    ...appAtomRegistry.get(dispatchingQueuedMessageIdsAtom),
    [queuedMessageId]: true,
  });
}

function finishDispatchingQueuedMessage(queuedMessageId: MessageId): void {
  launchingCreationIds.delete(queuedMessageId);
  const { [queuedMessageId]: _finished, ...others } = appAtomRegistry.get(
    dispatchingQueuedMessageIdsAtom,
  );
  appAtomRegistry.set(dispatchingQueuedMessageIdsAtom, others);
}

function findThread(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  message: QueuedThreadMessage,
): EnvironmentThreadShell | undefined {
  return threads.find(
    (candidate) =>
      candidate.environmentId === message.environmentId && candidate.id === message.threadId,
  );
}

function findCreationProject(
  projects: ReadonlyArray<EnvironmentProject>,
  message: QueuedThreadMessage,
): EnvironmentProject | undefined {
  return projects.find(
    (candidate) =>
      candidate.environmentId === message.environmentId &&
      candidate.id === message.creation?.projectId,
  );
}

function settingsCommandId(message: QueuedThreadMessage, setting: string): CommandId {
  return CommandId.make(`${message.commandId}:${setting}`);
}

/** Outbox or draft storage refused a step; the step decides what that means for the message. */
class ThreadOutboxStorageError extends Schema.TaggedError<ThreadOutboxStorageError>()(
  "ThreadOutboxStorageError",
  {
    operation: Schema.Literals([
      "remove-delivered",
      "remove-acknowledged",
      "remove-unsendable",
      "hand-back-to-draft",
      "restore-to-draft",
      "undo-draft-merge",
      "load-drafts",
      "flush-drafts",
      "remove-recovered",
      "remove-restored",
      "hold",
      "save-transcript",
    ]),
    messageId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Queued message ${this.messageId} could not ${this.operation.replaceAll("-", " ")}.`;
  }
}

const storage = <A>(
  operation: ThreadOutboxStorageError["operation"],
  messageId: MessageId,
  write: () => Promise<A>,
) =>
  Effect.tryPromise({
    try: write,
    catch: (cause) => new ThreadOutboxStorageError({ operation, messageId, cause }),
  });

class OutboxDeliveryStepError extends Schema.TaggedError<OutboxDeliveryStepError>()(
  "OutboxDeliveryStepError",
  { step: Schema.Literals(["branch-resolution"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `Queued message ${this.step} failed.`;
  }
}

/** The head was not handled; back off and try it again. */
export class DeliveryRetry extends Schema.TaggedError<DeliveryRetry>()("DeliveryRetry", {
  reason: Schema.optional(Schema.Literals(["interrupted", "timeout"])),
}) {}

const retryDelivery = Effect.fail(new DeliveryRetry());

const isEditingQueuedMessage = (messageId: MessageId): boolean =>
  appAtomRegistry.get(editingQueuedMessageIdsAtom)[messageId] !== undefined;

const confirmQueued = (message: QueuedThreadMessage) =>
  Effect.promise(() => confirmThreadOutboxMessageQueued(message));

const abandoned = { status: "abandoned" } as const;

export const prepareQueuedMessageAttachments = Effect.fn("ThreadOutbox.prepareAttachments")(
  function* (queuedMessage: QueuedThreadMessage) {
    if (!(yield* confirmQueued(queuedMessage))) return abandoned;
    if (!readEnvironmentScope(queuedMessage.environmentId, AuthOrchestrationOperateScope)) {
      return abandoned;
    }
    const revision = threadOutboxRevision(queuedMessage.messageId);
    if (!isQueuedMessagePayloadCurrent(queuedMessage, revision)) return abandoned;
    let persistedMessage = queuedMessage;
    const result = yield* prepareTurnAttachments({
      environmentId: queuedMessage.environmentId,
      attachments: queuedMessage.attachments,
      uploadAttachment: (attachment) =>
        uploadComposerAttachmentShared(queuedMessage.environmentId, attachment),
      persistUploadedReferences: Effect.fn("ThreadOutbox.persistUploadedReferences")(function* (
        draftAttachments: ReadonlyArray<DraftComposerAttachment>,
      ) {
        if (isEditingQueuedMessage(queuedMessage.messageId)) return "abandon" as const;
        const committed = yield* Effect.promise(() =>
          recordQueuedAttachmentUploads(queuedMessage.messageId, draftAttachments),
        );
        if (committed === null || threadOutboxRevision(queuedMessage.messageId) !== revision) {
          return "abandon" as const;
        }
        persistedMessage = committed;
        return "persisted" as const;
      }),
    });
    if (
      result.status === "abandoned" ||
      !isQueuedMessagePayloadCurrent(persistedMessage, revision)
    ) {
      return abandoned;
    }
    return {
      status: "ready",
      prepared: result,
      persistedMessage,
      deliveryRevision: revision,
    } as const;
  },
);

function isQueuedMessagePayloadCurrent(
  message: QueuedThreadMessage,
  expectedRevision: number,
): boolean {
  return (
    threadOutboxRevision(message.messageId) === expectedRevision &&
    Object.values(appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom))
      .flat()
      .some((candidate) => candidate === message)
  );
}

export const completeQueuedMessageDelivery = Effect.fn("ThreadOutbox.completeDelivery")(function* (
  queuedMessage: QueuedThreadMessage,
  deliveryRevision: number,
  sequence?: number,
) {
  logDiagnostic("message.acknowledged");
  clearThreadComposerError(
    scopedThreadKey(queuedMessage.environmentId, queuedMessage.threadId),
    queuedMessage.messageId,
  );
  // Editors can acquire entries during startTurn without bumping revisions; CAS alone would lose unsaved edits.
  if (isEditingQueuedMessage(queuedMessage.messageId)) return "edited" as const;
  retainAcknowledgedThreadMessage(
    sequence === undefined ? queuedMessage : { ...queuedMessage, sequence },
  );
  const removed = yield* storage("remove-delivered", queuedMessage.messageId, () =>
    removeThreadOutboxMessage(
      queuedMessage,
      deliveryRevision,
      () => !isEditingQueuedMessage(queuedMessage.messageId),
    ),
  ).pipe(
    Effect.catch((error) =>
      Effect.logWarning("[thread-outbox] failed to remove delivered queued message", {
        environmentId: queuedMessage.environmentId,
        threadId: queuedMessage.threadId,
        messageId: queuedMessage.messageId,
        error: error.cause,
      }).pipe(Effect.as(null)),
    ),
  );
  if (removed === true) return "removed" as const;
  forgetAcknowledgedThreadMessage(queuedMessage);
  if (removed === null) return "failed" as const;
  threadOutboxDebug.log("delivered message was edited before cleanup", {
    environmentId: queuedMessage.environmentId,
    threadId: queuedMessage.threadId,
    messageId: queuedMessage.messageId,
  });
  return "edited" as const;
});

/** Archived threads leave the shell as deleted ones do; only the server can tell them apart. */
const queuedMessageThreadExists = Effect.fn("ThreadOutbox.threadExists")(function* (
  queuedMessage: QueuedThreadMessage,
) {
  const threads = yield* awaitAtomResult(
    appAtomRegistry,
    orchestrationEnvironment.threadLinkMetadata({
      environmentId: queuedMessage.environmentId,
      input: { threadIds: [queuedMessage.threadId] },
    }),
    { refresh: true },
  ).pipe(Effect.catch(() => retryDelivery));
  return threads[queuedMessage.threadId] !== undefined;
});

const removeAcknowledgedExistingThreadMessage = Effect.fn("ThreadOutbox.removeAcknowledgedMessage")(
  function* (queuedMessage: QueuedThreadMessage, acknowledgedMessageIds: Set<MessageId>) {
    const removed = yield* storage("remove-acknowledged", queuedMessage.messageId, () =>
      removeThreadOutboxMessage(queuedMessage),
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning("[thread-outbox] failed to remove acknowledged queued message", {
          environmentId: queuedMessage.environmentId,
          threadId: queuedMessage.threadId,
          messageId: queuedMessage.messageId,
          error: error.cause,
        }).pipe(Effect.as(false)),
      ),
    );
    if (!removed) return yield* retryDelivery;
    acknowledgedMessageIds.delete(queuedMessage.messageId);
  },
);

/** Hands a new task edited after its launch back to the composer, then drops it from the queue. */
const recoverEditedCreationAfterDelivery = Effect.fn("ThreadOutbox.recoverEditedCreation")(
  function* (queuedMessage: QueuedThreadMessage) {
    const kept = Object.values(
      appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
    )
      .flat()
      .find((candidate) => candidate.messageId === queuedMessage.messageId);
    if (!kept || isEditingQueuedMessage(kept.messageId)) return;
    const keptRevision = threadOutboxRevision(kept.messageId);
    const draftKey = scopedThreadKey(kept.environmentId, kept.threadId);
    const handedBack = yield* Effect.gen(function* () {
      // Merge before removal to retain file ownership; allow overflow and let send guards require trimming.
      yield* storage("hand-back-to-draft", kept.messageId, () =>
        mergeComposerDraftContent(draftKey, {
          text: kept.text,
          context: kept.context,
          attachments: [],
        }),
      );
      if (isEditingQueuedMessage(kept.messageId)) return "edited" as const;
      if (threadOutboxRevision(kept.messageId) !== keptRevision) return "changed" as const;
      const existingAttachmentIds = new Set(
        getComposerDraftSnapshot(draftKey).attachments.map((attachment) => attachment.id),
      );
      appendComposerDraftAttachments(
        draftKey,
        kept.attachments.filter((attachment) => !existingAttachmentIds.has(attachment.id)),
        { restore: true },
      );
      updateComposerDraftSettings(draftKey, {
        ...(kept.modelSelection !== undefined ? { modelSelection: kept.modelSelection } : {}),
        ...(kept.runtimeMode !== undefined ? { runtimeMode: kept.runtimeMode } : {}),
      });
      // Flush before removal: append only schedules persistence, leaving the queue as the sole durable copy.
      yield* storage("flush-drafts", kept.messageId, () => flushComposerDrafts());
      return "handed-back" as const;
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          "[thread-outbox] could not hand an edited pending task to the composer",
          error.cause,
        ).pipe(Effect.as("failed" as const)),
      ),
    );
    if (handedBack === "edited") return;
    if (handedBack !== "handed-back") return yield* retryDelivery;
    if (isEditingQueuedMessage(kept.messageId)) return;
    const removed = yield* storage("remove-recovered", kept.messageId, () =>
      removeThreadOutboxMessage(kept, keptRevision, () => !isEditingQueuedMessage(kept.messageId)),
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          "[thread-outbox] could not remove recovered pending task",
          error.cause,
        ).pipe(Effect.as(false)),
      ),
    );
    if (!removed) return yield* retryDelivery;
  },
);

/**
 * Hands an undeliverable message back to its draft with the reason. "blocked" means the draft
 * cannot take it yet (attachment cap); "deferred" means an editor or newer write owns it.
 */
export const restoreRejectedQueuedMessage = Effect.fn("ThreadOutbox.restoreRejectedMessage")(
  function* (queuedMessage: QueuedThreadMessage, message: string, blockedByBackgroundWork = false) {
    const draftKey = recoveryDraftKey(queuedMessage);
    const threadKey = scopedThreadKey(queuedMessage.environmentId, queuedMessage.threadId);
    const editing = () => isEditingQueuedMessage(queuedMessage.messageId);
    // Until the queue drops the message, a failure undoes the merge, keeping concurrent edits.
    let rollback: ComposerDraftMergeReceipt | null = null;
    const undo = (receipt: ComposerDraftMergeReceipt) =>
      storage("undo-draft-merge", queuedMessage.messageId, () =>
        undoComposerDraftMerge(draftKey, receipt.snapshot, receipt.merged),
      );
    return yield* Effect.gen(function* () {
      const m = yield* Effect.promise(() => getMessages());
      if (editing() || !(yield* confirmQueued(queuedMessage)) || editing()) {
        return "deferred" as const;
      }
      const revision = threadOutboxRevision(queuedMessage.messageId);
      if (queuedMessage.restoreToDraft === false) {
        const removed = yield* storage("remove-unsendable", queuedMessage.messageId, () =>
          removeThreadOutboxMessage(queuedMessage, revision, () => !editing()),
        );
        if (!removed) return "deferred" as const;
        setThreadComposerError(
          threadKey,
          message,
          queuedMessage.messageId,
          blockedByBackgroundWork,
        );
        return "restored" as const;
      }
      yield* storage("load-drafts", queuedMessage.messageId, () => waitForComposerDraftsLoaded());
      if (editing()) return "deferred" as const;
      const existingAttachmentIds = new Set(
        getComposerDraftSnapshot(draftKey).attachments.map((attachment) => attachment.id),
      );
      const addedAttachmentCount = queuedMessage.attachments.filter(
        (attachment) => !existingAttachmentIds.has(attachment.id),
      ).length;
      if (existingAttachmentIds.size + addedAttachmentCount > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        setThreadComposerError(
          threadKey,
          m(
            msg`Remove attachments from the draft before restoring this message. Messages can contain at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
          ),
          queuedMessage.messageId,
        );
        return "blocked" as const;
      }
      // Follow-ups queued behind a rejected task have no thread to reach. They join its draft in
      // this same merge, so a rollback takes them out with the task and a retry cannot add them twice.
      const followUps = queuedMessage.creation ? queuedFollowUps(threadKey) : [];
      if (followUps.some((followUp) => isEditingQueuedMessage(followUp.messageId))) {
        return "deferred" as const;
      }

      if (!queuedMessage.creation) {
        setThreadComposerError(
          threadKey,
          message,
          queuedMessage.messageId,
          blockedByBackgroundWork,
        );
      }
      const restored = captureComposerDraftMerge(draftKey, () => {
        stampRecoveryDraftProject(queuedMessage, draftKey);
        applyComposerDraftContent(draftKey, {
          text: queuedMessage.text,
          context: queuedMessage.context,
          attachments: queuedMessage.attachments,
        });
        updateComposerDraftSettings(draftKey, {
          ...(queuedMessage.triagePrompt ? { triagePrompt: queuedMessage.triagePrompt } : {}),
          ...(queuedMessage.modelSelection ? { modelSelection: queuedMessage.modelSelection } : {}),
          ...(queuedMessage.runtimeMode ? { runtimeMode: queuedMessage.runtimeMode } : {}),
          ...(queuedMessage.freshContext ? { freshContext: true } : {}),
          ...(queuedMessage.creation
            ? {
                workspaceSelection: {
                  mode: queuedMessage.creation.workspaceMode,
                  branch: queuedMessage.creation.branch,
                  worktreePath: queuedMessage.creation.worktreePath,
                  pullRequestReference: queuedMessage.creation.pullRequestReference,
                  ...(queuedMessage.creation.startFromOrigin !== undefined
                    ? { startFromOrigin: queuedMessage.creation.startFromOrigin }
                    : {}),
                  ...(queuedMessage.creation.repositories !== undefined
                    ? { repositories: queuedMessage.creation.repositories }
                    : {}),
                },
              }
            : {}),
        });
        for (const followUp of followUps) foldFollowUpIntoDraft(draftKey, followUp);
      });
      rollback = restored;
      const withdraw = Effect.sync(() =>
        clearThreadComposerError(threadKey, queuedMessage.messageId),
      ).pipe(Effect.andThen(undo(restored)), Effect.as("deferred" as const));
      yield* storage("flush-drafts", queuedMessage.messageId, () => flushComposerDrafts());
      if (editing() || !(yield* confirmQueued(queuedMessage)) || editing()) {
        return yield* withdraw;
      }
      const removed = yield* storage("remove-restored", queuedMessage.messageId, () =>
        removeThreadOutboxMessage(queuedMessage, revision, () => !editing()),
      );
      if (!removed) return yield* withdraw;
      // After queue removal, the draft owns content and must never roll back.
      rollback = null;
      if (queuedMessage.creation) {
        clearThreadComposerError(threadKey, queuedMessage.messageId);
        recordPendingThreadCreationOutcome({
          kind: "failed",
          message: queuedMessage,
          reason: message,
        });
        // The outcome stops new sends into this thread, so this read also catches a follow-up
        // queued while the restore ran.
        const folded = new Set(followUps.map((followUp) => followUp.messageId));
        for (const followUp of queuedFollowUps(threadKey)) {
          yield* Effect.gen(function* () {
            if (!folded.has(followUp.messageId)) {
              foldFollowUpIntoDraft(draftKey, followUp);
              yield* storage("flush-drafts", followUp.messageId, () => flushComposerDrafts());
            }
            // The draft holds its content now. One left behind is dropped with the missing thread.
            yield* storage("remove-restored", followUp.messageId, () =>
              removeThreadOutboxMessage(followUp),
            );
          }).pipe(
            Effect.catch((error) =>
              Effect.logWarning(
                "[thread-outbox] failed to fold a follow-up of a rejected task",
                error.cause,
              ),
            ),
          );
        }
      }
      return "restored" as const;
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const m = yield* Effect.promise(() => getMessages());
          const pending: typeof rollback = rollback;
          if (pending !== null) {
            yield* undo(pending).pipe(
              Effect.catch((undoError) =>
                Effect.logWarning(
                  "[thread-outbox] failed to persist a recovery rollback",
                  undoError.cause,
                ),
              ),
            );
          }
          yield* Effect.logWarning(
            "[thread-outbox] failed to restore an undeliverable message",
            error.cause,
          );
          setThreadComposerError(
            threadKey,
            error.cause instanceof Error
              ? error.cause.message
              : m(msg("The unsent message could not be restored.")),
            queuedMessage.messageId,
          );
          return "retry" as const;
        }),
      ),
    );
  },
);

function queuedFollowUps(threadKey: string): ReadonlyArray<QueuedThreadMessage> {
  return (
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom)[threadKey] ?? []
  ).filter((message) => !message.creation);
}

function foldFollowUpIntoDraft(draftKey: string, followUp: QueuedThreadMessage): void {
  applyComposerDraftContent(draftKey, {
    text: followUp.text,
    context: followUp.context,
    attachments: [],
  });
  appendComposerDraftAttachments(draftKey, followUp.attachments, { restore: true });
}

/** Derive keys from message ids so failed recovery retries reuse the same draft. */
function recoveryDraftKey(queuedMessage: QueuedThreadMessage): string {
  return queuedMessage.creation
    ? restoredNewTaskDraftKey(queuedMessage.messageId)
    : scopedThreadKey(queuedMessage.environmentId, queuedMessage.threadId);
}

function stampRecoveryDraftProject(queuedMessage: QueuedThreadMessage, draftKey: string): void {
  if (!queuedMessage.creation) {
    return;
  }
  updateComposerDraftSettings(draftKey, {
    project: {
      environmentId: queuedMessage.environmentId,
      projectId: queuedMessage.creation.projectId,
      createdAt: queuedMessage.createdAt,
    },
    ...(queuedMessage.creation.group ? { group: queuedMessage.creation.group } : {}),
  });
}

const preserveUploadedAttachmentsForEditor = Effect.fn(
  "ThreadOutbox.preserveUploadedAttachmentsForEditor",
)(function* (originalMessage: QueuedThreadMessage, uploadedMessage: QueuedThreadMessage) {
  if (!originalMessage.creation) return;
  const draftKey = `pending-task:${originalMessage.messageId}`;
  const draft = getComposerDraftSnapshot(draftKey);
  const uploadedById = new Map(
    uploadedMessage.attachments.map((attachment) => [attachment.id, attachment] as const),
  );
  let changed = false;
  const nextAttachments = draft.attachments.map((attachment) => {
    const uploaded = uploadedById.get(attachment.id);
    if (
      !uploaded?.uploadedAttachmentId ||
      uploaded.uploadEnvironmentId !== originalMessage.environmentId ||
      (attachment.uploadedAttachmentId === uploaded.uploadedAttachmentId &&
        attachment.uploadEnvironmentId === uploaded.uploadEnvironmentId)
    ) {
      return attachment;
    }
    changed = true;
    return {
      ...attachment,
      uploadedAttachmentId: uploaded.uploadedAttachmentId,
      uploadEnvironmentId: uploaded.uploadEnvironmentId,
    };
  });
  if (!changed) return;
  replaceComposerDraftAttachments(draftKey, nextAttachments);
  yield* Effect.promise(() => flushComposerDrafts());
});

/** Stops a queued message where only the user can continue it; its thread's queue waits. */
export const holdQueuedMessage = Effect.fn("ThreadOutbox.holdQueuedMessage")(function* (
  queuedMessage: QueuedThreadMessage,
  failure: string,
  unconfirmed = false,
) {
  if (!(yield* confirmQueued(queuedMessage))) return;
  const revision = threadOutboxRevision(queuedMessage.messageId);
  if (!isQueuedMessagePayloadCurrent(queuedMessage, revision)) return;
  yield* storage("hold", queuedMessage.messageId, () =>
    updateThreadOutboxMessage(
      { ...queuedMessage, failure, ...(unconfirmed ? { unconfirmed: true as const } : {}) },
      revision,
      () => !isEditingQueuedMessage(queuedMessage.messageId),
    ),
  ).pipe(Effect.catch(() => retryDelivery));
});

/**
 * Turns a queued recording into the message's text and deletes the audio; the drain then sends
 * that text like a typed message. Nothing reaches the thread before then, so a retry never
 * sends twice.
 */
// Each thread drains on its own fiber; on-device and local models take one job at a time.
const queuedVoiceTranscription = Semaphore.makeUnsafe(1);

export const transcribeQueuedVoiceMessage = Effect.fn("ThreadOutbox.transcribeVoiceMessage")(
  function* (queuedMessage: QueuedThreadMessage, transcriber: VoiceTranscriber) {
    const voice = queuedMessage.voice;
    if (!voice || !(yield* confirmQueued(queuedMessage))) return;
    const revision = threadOutboxRevision(queuedMessage.messageId);
    if (!isQueuedMessagePayloadCurrent(queuedMessage, revision)) return;
    const file = yield* Effect.promise(() =>
      queuedVoiceRecordingFile(queuedMessage.messageId, voice),
    );
    const outcome = file.exists
      ? yield* Effect.sync(() => setQueuedMessageTranscribing(queuedMessage.messageId, true)).pipe(
          Effect.andThen(
            Effect.promise(async (signal) => {
              try {
                const prepared = await transcriber.prepare({ signal });
                return { transcript: await prepared.transcribe(file.uri, { signal }) };
              } catch (error) {
                return { error };
              }
            }),
          ),
          Semaphore.withPermit(queuedVoiceTranscription),
        )
      : {
          error: new VoiceTranscriptionError({
            code: "unavailable",
            ...translatableMessage(msg("The recording is missing. Record it again.")),
          }),
        };
    const step = resolveQueuedVoiceTranscription(
      queuedMessage,
      outcome,
      yield* Effect.promise(() => getMessages()),
    );
    if (step.step === "retry") {
      logDiagnostic("voice.failed");
      threadOutboxDebug.log("voice message transcription failed; retrying", {
        environmentId: queuedMessage.environmentId,
        messageId: queuedMessage.messageId,
        error: "error" in outcome ? outcome.error : null,
      });
      return yield* retryDelivery;
    }
    const updated = yield* storage(
      step.step === "hold" ? "hold" : "save-transcript",
      queuedMessage.messageId,
      () =>
        threadOutboxManager.updateCurrent(
          queuedMessage.messageId,
          (current) => ({ ...step.message, attachments: current.attachments }),
          revision,
          () => !isEditingQueuedMessage(queuedMessage.messageId),
        ),
    ).pipe(Effect.catch(() => retryDelivery));
    if (updated && step.step === "transcribed") void releaseUnusedQueuedVoiceRecordings();
  },
  (effect, queuedMessage) =>
    Effect.ensuring(
      effect,
      Effect.sync(() => setQueuedMessageTranscribing(queuedMessage.messageId, false)),
    ),
);

function waitsForUser(
  message: QueuedThreadMessage,
  editing: Atom.Type<typeof editingQueuedMessageIdsAtom>,
) {
  return message.failure !== undefined || editing[message.messageId] !== undefined;
}

// Everything delivery decides from. Each queued environment's session is read
// here so a granted or revoked operate scope wakes delivery.
const deliveryInputsAtom = Atom.make((get) => {
  const connectedEnvironments = get(workspaceConnections.environmentsAtom);
  const operableEnvironments = new Set<EnvironmentId>();
  for (const { environmentId } of connectedEnvironments) {
    if (
      sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationOperateScope,
      )
    ) {
      operableEnvironments.add(environmentId);
    }
  }
  const queuedMessagesByThreadKey = get(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const confirmed = new Set<MessageId>();
  for (const [head] of Object.values(queuedMessagesByThreadKey)) {
    if (!head?.unconfirmed) continue;
    const messages = get(environmentThreadDetails.threadAtom(head))?.projection.messages;
    if (messages?.some((message) => message.id === head.messageId)) confirmed.add(head.messageId);
  }
  return {
    confirmed,
    editingQueuedMessageIds: get(editingQueuedMessageIdsAtom),
    queuedMessagesByThreadKey,
    voiceTranscription: get(queuedVoiceTranscriptionInputsAtom),
    shellStatuses: get(threadOutboxShellStatusesAtom),
    threads: get(environmentThreadShells.threadShellsAtom),
    projects: get(environmentProjects.projectsAtom),
    serverConfigs: get(environmentServerConfigsAtom),
    creationOutcomes: get(pendingThreadCreationOutcomesAtom),
    connectedEnvironments,
    operableEnvironments: environmentsGranting(
      get,
      AuthOrchestrationOperateScope,
      connectedEnvironments.map(({ environmentId }) => environmentId),
      shellStatuses,
    ),
  };
}).pipe(Atom.withLabel("mobile:thread-outbox:delivery-inputs"));

// Read through the shell atom, not once: the shell often lands before the
// outcome is recorded, and that entry must still be collected when it does.
const settledCreationOutcomeKeysAtom = Atom.make((get): ReadonlyArray<string> => {
  const outcomes = get(pendingThreadCreationOutcomesAtom);
  const threads = get(environmentThreadShells.threadShellsAtom);
  return Object.entries(outcomes).flatMap(([threadKey, outcome]) =>
    outcome.kind === "delivered" &&
    threads.some(
      (thread) =>
        scopedThreadKey(thread.environmentId, thread.id) === threadKey &&
        (thread.latestRun !== null ||
          thread.runtime?.status === "failed" ||
          thread.runtime?.status === "cancelled" ||
          thread.runtime?.status === "interrupted"),
    )
      ? [threadKey]
      : [],
  );
}).pipe(Atom.withLabel("mobile:thread-outbox:settled-creation-outcomes"));

function deliveredSequence(
  result: AtomCommandResult<{ readonly sequence?: number }, unknown>,
): number | undefined {
  return AsyncResult.isSuccess(result) ? result.value.sequence : undefined;
}

const deliveryCommand = <W, A, E>(
  command: AtomCommand<W, A, E>,
  input: W,
): Effect.Effect<AtomCommandResult<A, E>> =>
  command.run(appAtomRegistry, input).pipe(
    Effect.exit,
    Effect.map((exit) => {
      const result = AsyncResult.fromExit(exit);
      reportAtomCommandResult(result, { label: command.label, reportFailure: false });
      return result;
    }),
  );

function reportCommandFailure(
  queuedMessage: QueuedThreadMessage,
  commandResult: AtomCommandResult<unknown, unknown>,
  stage: ThreadOutboxCommandStage,
  m: M,
): {
  readonly action: ThreadOutboxFailureAction | "hold";
  readonly issue: ThreadOutboxIssue | undefined;
  readonly message: string;
  readonly blockedByBackgroundWork: boolean;
} | null {
  if (!AsyncResult.isFailure(commandResult)) {
    return null;
  }
  const error = Cause.squash(commandResult.cause);
  const issue = stage === "start-turn" ? threadOutboxCommandIssue(commandResult, error) : undefined;
  const action =
    issue === "unconfirmed"
      ? "hold"
      : issue
        ? "retry"
        : resolveThreadOutboxFailureAction({
            stage,
            error,
            interrupted: Cause.hasInterruptsOnly(commandResult.cause),
          });
  logThreadOutboxDeliveryFailure({
    stage,
    error,
    action,
    context: {
      environmentId: queuedMessage.environmentId,
      threadId: queuedMessage.threadId,
      messageId: queuedMessage.messageId,
      cause: commandResult.cause,
    },
  });
  return {
    action,
    issue,
    message: error instanceof Error ? error.message : m(msg("The message could not be sent.")),
    blockedByBackgroundWork: isBackgroundWorkRefusal(error),
  };
}

interface ThreadOutboxRetry {
  readonly attempt: number;
  readonly notBefore: number;
}

/** A thread's delivery fiber; `retiring` once interrupted, until the fiber has exited. */
interface ThreadFiber {
  readonly wake: Latch.Latch;
  fiber: Fiber.Fiber<never> | undefined;
  retiring: boolean;
}

/** What a thread's delivery fiber does next with the head of its queue. */
type ThreadDeliveryStep =
  /** Nothing to send until an input changes, or until `until` when a backoff is running. */
  | { readonly _tag: "Wait"; readonly until?: number }
  /** The head failed without a send; back off before trying it again. */
  | { readonly _tag: "Backoff"; readonly messageId: MessageId }
  | {
      readonly _tag: "Dispatch";
      readonly messageId: MessageId;
      /** Succeeds once the message is handled (sent, removed or handed back). */
      readonly run: Effect.Effect<void, DeliveryRetry>;
    };

/**
 * Delivers queued thread messages, one fiber per thread so a slow send in one thread never
 * holds another. Each fiber sends its thread's head message in order, backs off after a
 * failure, and otherwise waits until an input changes (outbox, locks, shells, projects,
 * configs, connections, scopes).
 */
export function createThreadOutboxDelivery(): {
  readonly drain: () => void;
  readonly dispose: () => void;
} {
  let disposed = false;
  const retries = new Map<MessageId, ThreadOutboxRetry>();
  let readyEnvironmentIds = new Set<EnvironmentId>();
  // Existing-thread turns the server accepted but whose outbox removal has
  // not landed; the next pass retries only the removal, never the send.
  const acknowledgedExistingThreadMessageIds = new Set<MessageId>();
  // Revision and workspace each new task's launch carried. Launch replays by command id, so an
  // unedited task whose reply was lost is resent in that workspace, not handed back.
  const launchedCreations = new Map<
    MessageId,
    {
      readonly revision: number;
      readonly workspace: QueuedThreadCreation;
      /** Set once the server has the task: what is left to do on this device. */
      readonly finish?: Effect.Effect<void, DeliveryRetry>;
    }
  >();
  // Targets the shell may have left out hold their thread family until they leave the queue, so
  // the row stays readable through dispatch.
  const familyMounts = new Map<MessageId, () => void>();
  const blockedRecoveries = new Map<
    MessageId,
    { readonly message: QueuedThreadMessage; readonly unsubscribe: () => void }
  >();

  const retryNotBefore = (messageId: MessageId): number => retries.get(messageId)?.notBefore ?? 0;

  const scheduleRetry = (messageId: MessageId, reason: QueuedMessageRetry = true): void => {
    if (disposed) return;
    const attempt = (retries.get(messageId)?.attempt ?? 0) + 1;
    const retryMs = threadOutboxRetryDelayMs(attempt);
    logDiagnostic("message.retry", { attempt, retryMs });
    retries.set(messageId, { attempt, notBefore: Date.now() + retryMs });
    setQueuedMessageRetrying(messageId, reason);
  };

  const clearRetry = (messageId: MessageId): void => {
    if (!retries.delete(messageId)) return;
    setQueuedMessageRetrying(messageId, false);
  };

  // An over-cap draft blocks recovery until the user changes its attachments;
  // parking on the draft avoids hammering the restore with backoff retries.
  const restoreQueuedMessage = Effect.fn("ThreadOutbox.restoreQueuedMessage")(function* (
    queuedMessage: QueuedThreadMessage,
    message: string,
    blockedByBackgroundWork = false,
  ) {
    const result = yield* restoreRejectedQueuedMessage(
      queuedMessage,
      message,
      blockedByBackgroundWork,
    );
    if (result === "retry") return yield* retryDelivery;
    if (result !== "blocked" || disposed || blockedRecoveries.has(queuedMessage.messageId)) {
      return;
    }
    const draftKey = recoveryDraftKey(queuedMessage);
    const editorDraftKey = queuedMessage.creation
      ? `pending-task:${queuedMessage.messageId}`
      : null;
    const currentDrafts = appAtomRegistry.get(composerDraftsAtom);
    const blockedAttachments = currentDrafts[draftKey]?.attachments;
    const editorAttachments =
      editorDraftKey === null ? undefined : currentDrafts[editorDraftKey]?.attachments;
    const unsubscribe = appAtomRegistry.subscribe(composerDraftsAtom, (drafts) => {
      if (
        drafts[draftKey]?.attachments === blockedAttachments &&
        (editorDraftKey === null || drafts[editorDraftKey]?.attachments === editorAttachments)
      ) {
        return;
      }
      const active = blockedRecoveries.get(queuedMessage.messageId);
      if (!active) {
        return;
      }
      blockedRecoveries.delete(queuedMessage.messageId);
      active.unsubscribe();
      nameUnsentMessages();
      wakeThreads();
    });
    blockedRecoveries.set(queuedMessage.messageId, { message: queuedMessage, unsubscribe });
    nameUnsentMessages();
  });

  const handleTurnFailure = (
    message: QueuedThreadMessage,
    result: AsyncResult.Failure<unknown, unknown>,
    m: M,
  ) => {
    const failure = reportCommandFailure(message, result, "start-turn", m);
    if (failure?.issue === "unconfirmed")
      return holdQueuedMessage(message, deliveryNotice.unconfirmed.detail, true);
    if (failure?.action === "restore")
      return restoreQueuedMessage(
        message,
        failure.message,
        !message.creation && failure.blockedByBackgroundWork,
      );
    return Effect.fail(new DeliveryRetry({ reason: failure?.issue }));
  };

  const sendQueuedMessage = Effect.fn("ThreadOutbox.sendQueuedMessage")(function* (
    queuedMessage: QueuedThreadMessage,
    thread: EnvironmentThreadShell,
  ) {
    const initialMessages = yield* Effect.promise(() => getMessages());
    const hasAccess = () =>
      readEnvironmentScope(queuedMessage.environmentId, AuthOrchestrationOperateScope);
    if (!hasAccess()) return;
    const serverConfig = appAtomRegistry.get(
      serverEnvironment.configValueAtom(queuedMessage.environmentId),
    );
    if (!serverConfig) return yield* retryDelivery;
    const settings = resolveQueuedThreadSettings(queuedMessage, thread, serverConfig.providers);
    if (isModelSelectionUnavailable(serverConfig, settings.modelSelection, thread.projectId)) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        settings.modelSelection,
        thread.projectId,
        initialMessages,
      );
      return yield* restoreQueuedMessage(queuedMessage, `${title}. ${detail}`);
    }
    // The server would refuse this mode in settings sync; stop before sending it.
    const runtimeModeDenial = managedRuntimeModeDenial(
      serverConfig.managedPolicy,
      settings.runtimeMode,
      initialMessages,
    );
    if (runtimeModeDenial !== undefined) {
      return yield* restoreQueuedMessage(queuedMessage, runtimeModeDenial);
    }

    if (settings.runtimeMode !== thread.runtimeMode) {
      if (!hasAccess()) return;
      const runtimeResult = yield* deliveryCommand(threadEnvironment.setRuntimeMode, {
        environmentId: queuedMessage.environmentId,
        input: {
          commandId: settingsCommandId(queuedMessage, "runtime-mode"),
          threadId: queuedMessage.threadId,
          runtimeMode: settings.runtimeMode,
          createdAt: queuedMessage.createdAt,
        },
      });
      if (AsyncResult.isFailure(runtimeResult)) {
        const m = yield* Effect.promise(() => getMessages());
        if (!hasAccess()) return;
        const failure = reportCommandFailure(queuedMessage, runtimeResult, "settings-sync", m);
        if (failure?.action === "restore") {
          return yield* restoreQueuedMessage(
            queuedMessage,
            failure.message,
            failure.blockedByBackgroundWork,
          );
        }
        return yield* retryDelivery;
      }
    }

    if (!hasAccess()) return;
    // Waiting on the shared upload is the one part of a send that may be cut short.
    const preparedExit = yield* Effect.exit(
      Effect.interruptible(prepareQueuedMessageAttachments(queuedMessage)),
    );
    if (Exit.isFailure(preparedExit) && Cause.hasInterruptsOnly(preparedExit.cause))
      return yield* Effect.interrupt;
    const m = yield* Effect.promise(() => getMessages());
    if (Exit.isFailure(preparedExit)) {
      const error = Cause.squash(preparedExit.cause);
      if (!hasAccess()) return;
      logThreadOutboxUploadFailure(queuedMessage, error);
      if (!shouldRetryThreadOutboxDelivery(error)) {
        return yield* restoreQueuedMessage(
          queuedMessage,
          error instanceof Error ? error.message : m(msg("An attachment could not upload.")),
        );
      }
      return yield* retryDelivery;
    }
    if (preparedExit.value.status === "abandoned") return;
    const { prepared, persistedMessage, deliveryRevision } = preparedExit.value;
    if (isEditingQueuedMessage(queuedMessage.messageId)) {
      yield* preserveUploadedAttachmentsForEditor(queuedMessage, persistedMessage);
      return;
    }
    if (!isQueuedMessagePayloadCurrent(persistedMessage, deliveryRevision)) {
      return;
    }
    const currentConfig = appAtomRegistry.get(
      serverEnvironment.configValueAtom(queuedMessage.environmentId),
    );
    if (!currentConfig) return yield* retryDelivery;
    if (isModelSelectionUnavailable(currentConfig, settings.modelSelection, thread.projectId)) {
      const { title, detail } = describeUnavailableModelSelection(
        currentConfig,
        settings.modelSelection,
        thread.projectId,
        m,
      );
      return yield* restoreQueuedMessage(persistedMessage, `${title}. ${detail}`);
    }
    const sendSettings = resolveQueuedThreadSettings(
      queuedMessage,
      settings,
      currentConfig.providers,
    );
    if (!hasAccess()) return;
    const deliveryResult = yield* deliveryCommand(threadEnvironment.startTurn, {
      environmentId: queuedMessage.environmentId,
      input: {
        commandId: queuedMessage.commandId,
        creationSource: "mobile",
        threadId: queuedMessage.threadId,
        message: {
          messageId: queuedMessage.messageId,
          role: "user",
          ...serializeComposerMessageForServer(
            queuedMessage.text,
            uploadedComposerContext(
              queuedMessage.context,
              queuedMessage.attachments,
              prepared.attachments,
            ),
          ),
          attachments: prepared.attachments,
        },
        modelSelection: sendSettings.modelSelection,
        titleSeed: deriveThreadTitleSeed(
          { text: queuedMessage.text, attachments: queuedMessage.attachments },
          m,
        ),
        runtimeMode: sendSettings.runtimeMode,
        createdAt: queuedMessage.createdAt,
        dispatchMode: queuedMessage.dispatchMode ?? "start",
        ...(queuedMessage.freshContext ? { freshContext: true } : {}),
        resendAfterSocketLoss: false,
      },
    });
    if (AsyncResult.isFailure(deliveryResult)) {
      if (!hasAccess()) return;
      return yield* handleTurnFailure(persistedMessage, deliveryResult, m);
    }
    acknowledgedExistingThreadMessageIds.add(persistedMessage.messageId);
    nameUnsentMessages();
    const outcome = yield* completeQueuedMessageDelivery(
      persistedMessage,
      deliveryRevision,
      deliveredSequence(deliveryResult),
    );
    if (outcome !== "removed") return yield* retryDelivery;
    acknowledgedExistingThreadMessageIds.delete(persistedMessage.messageId);
  });

  const sendQueuedCreation = Effect.fn("ThreadOutbox.sendQueuedCreation")(function* (
    initialMessage: QueuedThreadMessage,
    projectCwd: string,
  ) {
    const initialMessages = yield* Effect.promise(() => getMessages());
    const hasAccess = () =>
      readEnvironmentScope(initialMessage.environmentId, AuthOrchestrationOperateScope);
    if (!hasAccess()) return;
    const workspaceResult = yield* Effect.tryPromise({
      try: () =>
        prepareQueuedThreadCreation(initialMessage, projectCwd, (target) =>
          runAtomCommand(appAtomRegistry, fetchVcsRefs, target, { reportFailure: false }),
        ),
      catch: (cause) => new OutboxDeliveryStepError({ step: "branch-resolution", cause }),
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          threadOutboxDebug.log("could not persist the queued task's base branch; retrying", {
            environmentId: initialMessage.environmentId,
            messageId: initialMessage.messageId,
            error: error.cause,
          }),
        ).pipe(Effect.andThen(retryDelivery)),
      ),
    );
    const workspaceFailure = reportCommandFailure(
      initialMessage,
      workspaceResult,
      "branch-resolution",
      initialMessages,
    );
    if (workspaceFailure?.action === "retry") return yield* retryDelivery;
    if (workspaceFailure?.action === "restore") {
      return yield* restoreQueuedMessage(initialMessage, workspaceFailure.message);
    }
    if (!AsyncResult.isSuccess(workspaceResult) || workspaceResult.value === null) return;
    const { message: queuedMessage, creation } = workspaceResult.value;
    const modelSelection = queuedMessage.modelSelection;
    if (modelSelection === undefined) {
      return yield* retryDelivery;
    }
    const serverConfig = appAtomRegistry.get(
      serverEnvironment.configValueAtom(queuedMessage.environmentId),
    );
    if (!serverConfig) return yield* retryDelivery;
    const settings = resolveQueuedThreadSettings(
      queuedMessage,
      { modelSelection, runtimeMode: DEFAULT_RUNTIME_MODE },
      serverConfig.providers,
    );
    if (isModelSelectionUnavailable(serverConfig, settings.modelSelection, creation.projectId)) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        settings.modelSelection,
        creation.projectId,
        initialMessages,
      );
      return yield* restoreQueuedMessage(queuedMessage, `${title}. ${detail}`);
    }
    const runtimeModeDenial = managedRuntimeModeDenial(
      serverConfig.managedPolicy,
      settings.runtimeMode,
      initialMessages,
    );
    if (runtimeModeDenial !== undefined) {
      return yield* restoreQueuedMessage(queuedMessage, runtimeModeDenial);
    }
    // Waiting on the shared upload is the one part of a send that may be cut short.
    const preparedExit = yield* Effect.exit(
      Effect.interruptible(prepareQueuedMessageAttachments(queuedMessage)),
    );
    if (Exit.isFailure(preparedExit) && Cause.hasInterruptsOnly(preparedExit.cause))
      return yield* Effect.interrupt;
    let m = yield* Effect.promise(() => getMessages());
    if (Exit.isFailure(preparedExit)) {
      const error = Cause.squash(preparedExit.cause);
      if (!hasAccess()) return;
      logThreadOutboxUploadFailure(queuedMessage, error);
      if (!shouldRetryThreadOutboxDelivery(error)) {
        return yield* restoreQueuedMessage(
          queuedMessage,
          error instanceof Error ? error.message : m(msg("An attachment could not upload.")),
        );
      }
      return yield* retryDelivery;
    }
    if (preparedExit.value.status === "abandoned") return;
    const { prepared, persistedMessage, deliveryRevision } = preparedExit.value;
    if (isEditingQueuedMessage(queuedMessage.messageId)) {
      yield* preserveUploadedAttachmentsForEditor(queuedMessage, persistedMessage);
      return;
    }
    if (!isQueuedMessagePayloadCurrent(persistedMessage, deliveryRevision)) {
      return;
    }
    const currentConfig = appAtomRegistry.get(
      serverEnvironment.configValueAtom(queuedMessage.environmentId),
    );
    if (!currentConfig) return yield* retryDelivery;
    if (isModelSelectionUnavailable(currentConfig, settings.modelSelection, creation.projectId)) {
      const { title, detail } = describeUnavailableModelSelection(
        currentConfig,
        settings.modelSelection,
        creation.projectId,
        m,
      );
      return yield* restoreQueuedMessage(persistedMessage, `${title}. ${detail}`);
    }
    const sendSettings = resolveQueuedThreadSettings(
      queuedMessage,
      settings,
      currentConfig.providers,
    );
    if (!hasAccess()) return;
    let workspace = creation;
    const launched = launchedCreations.get(persistedMessage.messageId);
    if (launched && (launched.revision === deliveryRevision || persistedMessage.unconfirmed)) {
      workspace = launched.workspace;
    } else if (creation.pullRequestReference) {
      const checkout = yield* deliveryCommand(gitEnvironment.preparePullRequestThread, {
        environmentId: queuedMessage.environmentId,
        input: { cwd: projectCwd, reference: creation.pullRequestReference, mode: "worktree" },
      });
      m = yield* Effect.promise(() => getMessages());
      if (!isQueuedMessagePayloadCurrent(persistedMessage, deliveryRevision) || !hasAccess())
        return;
      if (isEditingQueuedMessage(queuedMessage.messageId)) {
        yield* preserveUploadedAttachmentsForEditor(queuedMessage, persistedMessage);
        return;
      }
      const failure = reportCommandFailure(queuedMessage, checkout, "branch-resolution", m);
      if (failure?.action === "retry") return yield* retryDelivery;
      if (failure?.action === "restore")
        return yield* restoreQueuedMessage(persistedMessage, failure.message);
      if (!AsyncResult.isSuccess(checkout)) return yield* retryDelivery;
      if (!checkout.value.worktreePath || !checkout.value.isOnPullRequestHead) {
        const { shortLabel } = (
          sourceControlClients.findByChangeRequestUrl(creation.pullRequestReference) ??
          sourceControlClients.get(undefined)
        ).changeRequest;
        return yield* restoreQueuedMessage(
          persistedMessage,
          m(
            msg`The ${{ label: shortLabel }} worktree has local changes and could not update to the ${{ label: shortLabel }} head. Resolve them before trying again.`,
          ),
        );
      }
      workspace = {
        ...creation,
        workspaceMode: "local",
        branch: checkout.value.branch,
        worktreePath: checkout.value.worktreePath,
        startFromOrigin: false,
      };
    }
    const launch = { revision: deliveryRevision, workspace };
    launchedCreations.set(persistedMessage.messageId, launch);
    launchingCreationIds.add(persistedMessage.messageId);
    const deliveryResult = yield* deliveryCommand(threadEnvironment.startTurn, {
      environmentId: queuedMessage.environmentId,
      input: buildProjectThreadStartTurnInput(
        {
          projectId: creation.projectId,
          projectCwd,
          threadId: queuedMessage.threadId,
          commandId: queuedMessage.commandId,
          messageId: queuedMessage.messageId,
          createdAt: queuedMessage.createdAt,
          titleText: queuedMessage.text,
          ...serializeComposerMessageForServer(
            trimMessageText(queuedMessage.text),
            uploadedComposerContext(
              queuedMessage.context,
              queuedMessage.attachments,
              prepared.attachments,
            ),
            queuedMessage.triagePrompt,
          ),
          uploadedAttachments: prepared.attachments,
          modelSelection: sendSettings.modelSelection,
          runtimeMode: sendSettings.runtimeMode,
          workspaceMode: workspace.workspaceMode,
          branch: workspace.branch,
          worktreePath: workspace.worktreePath,
          startFromOrigin: workspace.startFromOrigin ?? false,
          ...(workspace.repositories === undefined
            ? {}
            : { worktreeRepositories: workspace.repositories }),
          ...(creation.captain ? { captain: true } : {}),
          ...(creation.group &&
          appAtomRegistry.get(
            serverEnvironment.threadGroupsEnabledAtom(queuedMessage.environmentId),
          )
            ? {
                group: currentThreadGroup(
                  creation.group,
                  appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
                ),
              }
            : {}),
        },
        m,
      ),
    });
    if (AsyncResult.isFailure(deliveryResult)) {
      if (!hasAccess()) return;
      return yield* handleTurnFailure(persistedMessage, deliveryResult, m);
    }
    recordPendingThreadCreationOutcome({ kind: "delivered", message: persistedMessage });
    const finish = Effect.gen(function* () {
      const outcome = yield* completeQueuedMessageDelivery(
        persistedMessage,
        deliveryRevision,
        deliveredSequence(deliveryResult),
      );
      if (outcome === "edited") {
        if (isEditingQueuedMessage(queuedMessage.messageId)) return;
        return yield* recoverEditedCreationAfterDelivery(persistedMessage);
      }
      if (outcome !== "removed") return yield* retryDelivery;
    });
    launchedCreations.set(persistedMessage.messageId, { ...launch, finish });
    nameUnsentMessages();
    return yield* finish;
  });

  /** The head of one thread's queue, as the inputs stand now. */
  function nextStep(
    threadKey: string,
    queuedMessages: ReadonlyArray<QueuedThreadMessage>,
    inputs: Atom.Type<typeof deliveryInputsAtom>,
  ): ThreadDeliveryStep {
    const {
      editingQueuedMessageIds,
      shellStatuses,
      threads,
      projects,
      serverConfigs,
      creationOutcomes,
      connectedEnvironments,
      operableEnvironments,
    } = inputs;
    const nextQueuedMessage = queuedMessages[0];
    if (!nextQueuedMessage) {
      return { _tag: "Wait" };
    }
    const messageId = nextQueuedMessage.messageId;
    if (
      inputs.confirmed.has(messageId) ||
      (nextQueuedMessage.creation === undefined &&
        acknowledgedExistingThreadMessageIds.has(messageId))
    ) {
      if (retryNotBefore(messageId) > Date.now()) {
        return { _tag: "Wait", until: retryNotBefore(messageId) };
      }
      return {
        _tag: "Dispatch",
        messageId,
        run: removeAcknowledgedExistingThreadMessage(
          nextQueuedMessage,
          acknowledgedExistingThreadMessageIds,
        ),
      };
    }
    if (waitsForUser(nextQueuedMessage, editingQueuedMessageIds)) {
      return { _tag: "Wait" };
    }
    const blockedRecovery = blockedRecoveries.get(messageId);
    if (blockedRecovery) {
      if (blockedRecovery.message === nextQueuedMessage) {
        return { _tag: "Wait" };
      }
      blockedRecoveries.delete(messageId);
      blockedRecovery.unsubscribe();
    }
    if (retryNotBefore(messageId) > Date.now()) {
      return { _tag: "Wait", until: retryNotBefore(messageId) };
    }
    // A recording becomes text first, which needs no thread or connection when it stays on-device.
    if (nextQueuedMessage.voice) {
      const queued = resolveQueuedVoiceTranscriber(nextQueuedMessage.voice.destination);
      if (queued.status === "wait") return { _tag: "Wait" };
      return {
        _tag: "Dispatch",
        messageId,
        run:
          queued.status === "ready"
            ? transcribeQueuedVoiceMessage(nextQueuedMessage, queued.transcriber)
            : Effect.flatMap(
                Effect.promise(() => getMessages()),
                (m) => holdQueuedMessage(nextQueuedMessage, m(queued.message)),
              ),
      };
    }
    const launched = launchedCreations.get(messageId);
    if (launched?.finish && launched.revision === threadOutboxRevision(messageId)) {
      return { _tag: "Dispatch", messageId, run: launched.finish };
    }
    let thread = findThread(threads, nextQueuedMessage);
    if (thread && scopedThreadKey(thread.environmentId, thread.id) !== threadKey) {
      return { _tag: "Wait" };
    }

    const creation = nextQueuedMessage.creation;
    const awaitingCreatedThread = creationOutcomes[threadKey]?.kind === "delivered";
    const environment = connectedEnvironments.find(
      (candidate) => candidate.environmentId === nextQueuedMessage.environmentId,
    );
    const shellStatus = shellStatuses.get(nextQueuedMessage.environmentId) ?? "empty";
    const serverConfig = serverConfigs.get(nextQueuedMessage.environmentId);
    let familyRead: ThreadFamilyRead | undefined;
    if (
      thread === undefined &&
      creation === undefined &&
      serverConfig?.shellThreadFamilies === true
    ) {
      // The family keeps the row readable through dispatch once it loads; the current shell
      // generation's read decides whether the thread is gone.
      if (!familyMounts.has(nextQueuedMessage.messageId)) {
        familyMounts.set(
          nextQueuedMessage.messageId,
          threadFamilies.mount(
            appAtomRegistry,
            nextQueuedMessage.environmentId,
            nextQueuedMessage.threadId,
          ),
        );
      }
      familyRead = threadFamilyRead(
        appAtomRegistry.get(
          threadFamilies.familyAtom(nextQueuedMessage.environmentId, nextQueuedMessage.threadId),
        ),
      );
      if (familyRead === "settled") {
        // The rows read at the start of this pass can lag the family that just settled;
        // decide from the merged rows as they are now.
        thread = findThread(
          appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
          nextQueuedMessage,
        );
      } else if (familyRead === "failed") {
        threadFamilies.refresh(
          appAtomRegistry,
          nextQueuedMessage.environmentId,
          nextQueuedMessage.threadId,
        );
      }
    }
    const resendLaunch =
      creation !== undefined &&
      (nextQueuedMessage.unconfirmed === true ||
        launchedCreations.get(messageId)?.revision === threadOutboxRevision(messageId));
    const deliveryAction = resolveThreadOutboxDeliveryAction({
      isCreation: creation !== undefined,
      // A resend goes through the same gates as the first launch.
      threadExists: thread !== undefined && !resendLaunch,
      shellStatus,
      environmentConnected: environment?.connectionState === "connected",
      awaitingCreatedThread,
      ...(familyRead === undefined ? {} : { familyRead }),
    });
    if (
      deliveryAction === "wait" &&
      shellStatus === "live" &&
      familyRead !== undefined &&
      familyRead !== "settled"
    ) {
      // An empty family read changes no merged row, so nothing else would wake the thread.
      return { _tag: "Backoff", messageId };
    }
    if (deliveryAction === "send" && !operableEnvironments.has(nextQueuedMessage.environmentId)) {
      return { _tag: "Wait" };
    }
    const dispatchInput = {
      deliveryAction,
      fileAttachments: nextQueuedMessage.attachments.filter(
        (attachment) => attachment.type === "file",
      ),
      serverConfig: serverConfig
        ? {
            maxFileUploadBytes:
              serverConfig.environment.capabilities.fileAttachments?.maxUploadBytes,
          }
        : null,
    };
    const dispatchStep = resolveThreadOutboxDispatchStep(dispatchInput);
    if (dispatchStep.step === "wait") {
      return { _tag: "Wait" };
    }
    if (dispatchStep.step === "retry") {
      return { _tag: "Backoff", messageId };
    }
    if (dispatchStep.step === "restore") {
      return {
        _tag: "Dispatch",
        messageId,
        run: Effect.gen(function* () {
          if (!(yield* confirmQueued(nextQueuedMessage)) || isEditingQueuedMessage(messageId)) {
            return;
          }
          const m = yield* Effect.promise(() => getMessages());
          const translated = resolveThreadOutboxDispatchStep({ ...dispatchInput, resolve: m });
          yield* restoreQueuedMessage(
            nextQueuedMessage,
            translated.step === "restore" ? translated.reason : dispatchStep.reason,
          );
        }),
      };
    }
    const creationProjectCwd =
      creation !== undefined
        ? (findCreationProject(projects, nextQueuedMessage)?.workspaceRoot ??
          creation.projectCwd ??
          null)
        : null;
    if (deliveryAction === "send" && creation !== undefined) {
      if (!isQueuedThreadCreationSendable(nextQueuedMessage)) {
        return { _tag: "Wait" };
      }
      if (creationProjectCwd === null && shellStatus !== "live") {
        return { _tag: "Wait" };
      }
    }

    const removeQueuedMessage = (warning: string) =>
      storage("remove-unsendable", messageId, () =>
        removeThreadOutboxMessage(nextQueuedMessage),
      ).pipe(
        Effect.catch((error) =>
          Effect.logWarning(warning, {
            environmentId: nextQueuedMessage.environmentId,
            threadId: nextQueuedMessage.threadId,
            messageId,
            error: error.cause,
          }).pipe(Effect.andThen(retryDelivery)),
        ),
        Effect.asVoid,
      );
    // Confirm durability before sending; optimistic enqueue can still roll back on write failure.
    const run = Effect.gen(function* () {
      const m = yield* Effect.promise(() => getMessages());
      if (!(yield* confirmQueued(nextQueuedMessage))) return;
      // An editor that took the message after confirmation owns it; that is not a failure.
      if (isEditingQueuedMessage(messageId)) return;
      if (deliveryAction === "send") {
        const liveThread = findThread(
          appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
          nextQueuedMessage,
        );
        const liveDeliveryAction = resolveThreadOutboxDeliveryAction({
          isCreation: creation !== undefined,
          threadExists: liveThread !== undefined && !resendLaunch,
          shellStatus,
          environmentConnected: environment?.connectionState === "connected",
          awaitingCreatedThread,
        });
        if (liveDeliveryAction !== "send") return;
      }
      if (deliveryAction === "remove") {
        if (creation !== undefined) {
          // Edited since launch, or launched before a restart that lost the revision: hand it back.
          return yield* recoverEditedCreationAfterDelivery(nextQueuedMessage);
        }
        if (yield* queuedMessageThreadExists(nextQueuedMessage)) {
          return yield* restoreQueuedMessage(
            nextQueuedMessage,
            m(msg("Archived threads can't receive messages. Unarchive the thread to send this.")),
          );
        }
        return yield* removeQueuedMessage(
          "[thread-outbox] failed to remove message for a missing thread",
        );
      }
      if (creation !== undefined) {
        return yield* creationProjectCwd !== null
          ? sendQueuedCreation(nextQueuedMessage, creationProjectCwd)
          : removeQueuedMessage("[thread-outbox] dropped pending task for a missing project");
      }
      return yield* thread !== undefined
        ? sendQueuedMessage(nextQueuedMessage, thread)
        : retryDelivery;
    });
    return { _tag: "Dispatch", messageId, run };
  }

  // One fiber per thread with queued messages. Opening a thread's latch wakes its fiber to
  // reconsider its head; the fiber closes it before reading the inputs, so no wake is lost.
  // An entry outlives its interrupted fiber until that fiber exits, so a thread never has two.
  const threadFibers = new Map<string, ThreadFiber>();

  const deliverThread = (threadKey: string, wake: Latch.Latch) =>
    Effect.forever(
      Effect.gen(function* () {
        yield* wake.close;
        const inputs = appAtomRegistry.get(deliveryInputsAtom);
        const step = nextStep(threadKey, inputs.queuedMessagesByThreadKey[threadKey] ?? [], inputs);
        if (step._tag === "Backoff") {
          scheduleRetry(step.messageId);
          return;
        }
        if (step._tag === "Wait") {
          if (step.until === undefined) {
            yield* wake.await;
            return;
          }
          const now = yield* Clock.currentTimeMillis;
          yield* wake.await.pipe(
            Effect.timeoutOrElse({
              duration: Math.max(0, step.until - now),
              orElse: () => Effect.void,
            }),
          );
          return;
        }
        // A send that started finishes, even when its thread leaves the queue meanwhile; only
        // its wait on a shared upload stops early.
        logDiagnostic("message.sending");
        beginDispatchingQueuedMessage(step.messageId);
        const retry = yield* step.run.pipe(
          Effect.as(null),
          Effect.catchTags({
            DeliveryRetry: ({ reason }) => Effect.succeed(reason ?? (true as const)),
          }),
          // A send that throws backs off like any failure, not straight back into the send.
          Effect.catchDefect((error) =>
            Effect.logWarning("[thread-outbox] queued message delivery threw", {
              messageId: step.messageId,
              error,
            }).pipe(Effect.as(true as const)),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              // An accepted message whose removal failed stays locked: editing it would send it twice.
              if (acknowledgedExistingThreadMessageIds.has(step.messageId)) return;
              finishDispatchingQueuedMessage(step.messageId);
            }),
          ),
          Effect.uninterruptible,
        );
        if (retry === null) clearRetry(step.messageId);
        else scheduleRetry(step.messageId, retry);
      }),
    );

  /** Keeps the machines in use that still have to get a message, also while the app is closed. */
  function nameUnsentMessages(): void {
    if (disposed) return;
    const { queuedMessagesByThreadKey, editingQueuedMessageIds } =
      appAtomRegistry.get(deliveryInputsAtom);
    setBackgroundUse(
      "messages",
      // A thread sends in order, so a head that waits for the user holds the rest of its queue.
      Object.values(queuedMessagesByThreadKey).flatMap(([head]) =>
        head &&
        !waitsForUser(head, editingQueuedMessageIds) &&
        !acknowledgedExistingThreadMessageIds.has(head.messageId) &&
        !launchedCreations.get(head.messageId)?.finish &&
        blockedRecoveries.get(head.messageId)?.message !== head &&
        (head.creation === undefined || isQueuedThreadCreationSendable(head))
          ? [head.environmentId]
          : [],
      ),
    );
  }

  function wakeThreads(): void {
    for (const { wake } of threadFibers.values()) wake.openUnsafe();
  }

  /** Starts a fiber for each thread with queued messages, stops the rest, and wakes them all. */
  function onInputs(): void {
    if (disposed) return;
    const { queuedMessagesByThreadKey, serverConfigs, connectedEnvironments } =
      appAtomRegistry.get(deliveryInputsAtom);
    const queued = Object.values(queuedMessagesByThreadKey).flat();
    // Failures while an environment was unreachable say nothing about it now; a backoff
    // started then would hold a message for up to its full delay after reconnecting.
    const ready = new Set(
      connectedEnvironments
        .filter(
          (environment) =>
            environment.connectionState === "connected" &&
            serverConfigs.has(environment.environmentId),
        )
        .map((environment) => environment.environmentId),
    );
    for (const message of queued) {
      if (ready.has(message.environmentId) && !readyEnvironmentIds.has(message.environmentId)) {
        clearRetry(message.messageId);
      }
    }
    readyEnvironmentIds = ready;
    nameUnsentMessages();

    const queuedMessageIds = new Set(queued.map((message) => message.messageId));
    for (const messageId of acknowledgedExistingThreadMessageIds) {
      if (queuedMessageIds.has(messageId)) continue;
      acknowledgedExistingThreadMessageIds.delete(messageId);
      finishDispatchingQueuedMessage(messageId);
    }
    for (const messageId of launchedCreations.keys()) {
      if (!queuedMessageIds.has(messageId)) launchedCreations.delete(messageId);
    }
    // Removing a delivered message interrupts its fiber before the fiber can clear the retry.
    for (const messageId of retries.keys()) {
      if (!queuedMessageIds.has(messageId)) clearRetry(messageId);
    }
    for (const [messageId, release] of familyMounts) {
      if (!queuedMessageIds.has(messageId)) {
        release();
        familyMounts.delete(messageId);
      }
    }

    for (const [threadKey, entry] of threadFibers) {
      if ((queuedMessagesByThreadKey[threadKey]?.length ?? 0) > 0 || entry.retiring) continue;
      entry.retiring = true;
      if (entry.fiber !== undefined) Effect.runFork(Fiber.interrupt(entry.fiber));
    }
    for (const [threadKey, messages] of Object.entries(queuedMessagesByThreadKey)) {
      if (messages.length === 0 || threadFibers.has(threadKey)) continue;
      // Registered before the fiber starts: its first step runs synchronously and can re-enter here.
      const entry: ThreadFiber = {
        wake: Latch.makeUnsafe(true),
        fiber: undefined,
        retiring: false,
      };
      threadFibers.set(threadKey, entry);
      const fiber = Effect.runFork(deliverThread(threadKey, entry.wake));
      entry.fiber = fiber;
      fiber.addObserver(() => {
        if (threadFibers.get(threadKey) !== entry) return;
        threadFibers.delete(threadKey);
        // A message queued while this fiber finished its send starts the next fiber now.
        if (!disposed) onInputs();
      });
      if (entry.retiring) Effect.runFork(Fiber.interrupt(fiber));
    }
    wakeThreads();
  }

  const stopDelivering = appAtomRegistry.subscribe(deliveryInputsAtom, onInputs, {
    immediate: true,
  });
  const stopCollectingOutcomes = appAtomRegistry.subscribe(
    settledCreationOutcomeKeysAtom,
    (threadKeys) => {
      for (const threadKey of threadKeys) clearPendingThreadCreationOutcome(threadKey);
    },
    { immediate: true },
  );

  return {
    drain: wakeThreads,
    dispose: () => {
      disposed = true;
      stopDelivering();
      setBackgroundUse("messages", []);
      stopCollectingOutcomes();
      for (const { fiber } of threadFibers.values()) {
        if (fiber !== undefined) Effect.runFork(Fiber.interrupt(fiber));
      }
      threadFibers.clear();
      retries.clear();
      appAtomRegistry.set(retryingQueuedMessageIdsAtom, {});
      for (const blocked of blockedRecoveries.values()) blocked.unsubscribe();
      blockedRecoveries.clear();
      for (const release of familyMounts.values()) release();
      familyMounts.clear();
    },
  };
}

/** The outbox and drafts are separate files, so a kill during a send can leave the task in both. */
export async function discardSentNewTaskDrafts(): Promise<void> {
  const sentDraftKeys = Object.values(
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
  )
    .flat()
    .flatMap((message) => message.sourceDraftKey ?? [])
    .filter(isNewTaskDraftKey);
  if (sentDraftKeys.length === 0) return;
  await waitForComposerDraftsLoaded();
  const drafts = appAtomRegistry.get(composerDraftsAtom);
  const leftover = sentDraftKeys.filter((draftKey) => drafts[draftKey] !== undefined);
  if (leftover.length === 0) return;
  // The queued message owns the attachments.
  for (const draftKey of leftover) clearComposerDraft(draftKey, { deferAttachmentCleanup: true });
  await flushComposerDrafts();
}

function loadThreadOutbox(isActive: () => boolean): void {
  void threadOutboxManager.load().then(async (loaded) => {
    void discardSentNewTaskDrafts().catch((error) => {
      console.warn("[thread-outbox] could not discard sent drafts", error);
    });
    if (loaded) {
      void releaseUnusedQueuedVoiceRecordings();
      return;
    }
    if (!isActive()) return;
    const m = await getMessages();
    Dialog.alert(
      m(msg("Some queued messages could not be loaded")),
      m(
        msg(
          "Unreadable records and attachment files are still saved. Other messages can still be sent.",
        ),
      ),
      [
        { text: m(msg("Dismiss")), style: "cancel" },
        { text: m(msg("Retry")), onPress: () => loadThreadOutbox(isActive) },
      ],
    );
  });
}

/** App-lifetime: loads the persisted outbox and delivers queued messages. */
export function installThreadOutboxDelivery(): () => void {
  let active = true;
  loadThreadOutbox(() => active);
  const delivery = createThreadOutboxDelivery();
  const stopAcknowledgedCleanup = startAcknowledgedThreadMessageCleanup();
  return () => {
    active = false;
    delivery.dispose();
    stopAcknowledgedCleanup();
  };
}
