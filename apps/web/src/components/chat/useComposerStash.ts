import { webThreadOutbox } from "../../state/threadOutbox";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { useMessages, msg, plural, part } from "gt-react";

import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import type { ChatComposerProps } from "./ChatComposer";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import type { ComposerContextRecord } from "@supaterm/contracts/composerContext";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewAnnotationPayload } from "@supaterm/contracts/ipc";
import type { PendingUserInputProgress } from "../../pendingUserInput";
import { pastedSecretReferenceFiles } from "@supaterm/client-runtime/secret-request";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { BackgroundThreadContext } from "./backgroundThread";
import { shortcutLabelForCommand } from "../../keybindings";
import { collapseExpandedComposerCursor } from "../../composer-logic";
import { canReferenceThread } from "@supaterm/shared/composerContextReferences";
import { restoreTrailingTokenSpace } from "@supaterm/shared/composerInlineTokens";
import { collectComposerPromptInlineTokens } from "@supaterm/client-runtime/composer-editor/mentions";
import {
  type ComposerFileAttachment,
  type ComposerThreadDraftState,
  type DraftId,
  type PersistedComposerFileAttachment,
  type PersistedComposerImageAttachment,
  composerFileMatchesReattachMarker,
  composerFileNeedsReattach,
  composerDraftHasUserContent,
  composerTargetKey,
  hydrateImagesFromPersisted,
  useComposerDraftStore,
  readStoredComposerDrafts,
} from "../../composerDraftStore";
import {
  MAX_STASH_ENTRIES,
  partitionStashAttachments,
  usePromptStashStore,
  type PromptStashEntry,
} from "../../promptStashStore";
import type { useComposerTriggerState } from "./useComposerTriggerState";
import { compressImageForStash } from "../../lib/imageCompression";
import {
  awaitAttachmentUploads,
  readAttachmentUpload,
  releaseAttachmentUpload,
  releasePersistedAttachmentUpload,
  startAttachmentUpload,
  verifyStashedAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import {
  type CommandInvocation,
  isModalLayerOpen,
  registerCommands,
} from "../../shortcuts/dispatcher";
import { isEditableFocused } from "../../lib/editableFocus";
import { isInsideRestingComposerControlScope } from "./composerEventScope";
import {
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@supaterm/shared/composerContextReferences";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import {
  formatInlineContextReference,
  removeInlineContextReference,
} from "@supaterm/client-runtime/composer-editor/inline-context-references";
import {
  asKnownContextRecord,
  isResponseContextRecord,
  previewAnnotationContextRecord,
  reviewCommentContextRecord,
  terminalContextRecord,
  type ReferenceContextRecord,
} from "~/lib/composerContextRecords";
import { randomUUID } from "~/lib/utils";
import { pendingDraftWork } from "./pendingDraftWork";
import { countPreparingComposerImages } from "./preparingComposerImages";
import { remainingComposerAttachmentSlots } from "./composerThreadImport";
import { composerImageDedupKey } from "./composerAttachmentFiles";
import { toastManager } from "../ui/toast";
import type { PendingUserInput } from "../../session-logic";
import type { ComposerDispatchMode } from "@supaterm/client-runtime/state/composer-dispatch";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import type { ChatComposerProps } from "./ChatComposer";
import { msg, useGT, plural, part, useMessages } from "gt-react";

export interface QueuedMessageStashMove {
  readonly unstash: () => void;
  readonly clearComposer: () => void;
}

/**
 * The prompt stash: saving the draft aside, restoring or deleting an entry, sending every
 * stashed prompt in order, the badge pulse, and the stash shortcut. Its state lives here so the
 * composer body only wires it up.
 */
export function useComposerStash(input: {
  readonly environmentId: EnvironmentId;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly composerDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly attachmentDraftTarget: ScopedThreadRef | DraftId;
  readonly composerDraft: ComposerThreadDraftState;
  readonly promptRef: ChatComposerProps["promptRef"];
  readonly composerImagesRef: ChatComposerProps["composerImagesRef"];
  readonly composerFilesRef: ChatComposerProps["composerFilesRef"];
  readonly composerTerminalContextsRef: ChatComposerProps["composerTerminalContextsRef"];
  readonly keybindings: ChatComposerProps["keybindings"];
  readonly terminalOpen: boolean;
  readonly isPaneInputOwner: () => boolean;
  readonly routeKind: ChatComposerProps["routeKind"];
  readonly projectSelectionRequired: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly pendingUserInputs: ReadonlyArray<PendingUserInput>;
  readonly activePendingProgress: PendingUserInputProgress | null;
  readonly canQueueMessage: boolean;
  readonly canQueueSelectedProvider: boolean;
  readonly isSendBusy: boolean;
  readonly sendDisabledReason: string | null;
  readonly prompt: string;
  readonly composerMenuOpen: boolean;
  readonly isComposerModelPickerOpen: boolean;
  readonly isComposerCollapsedMobile: boolean;
  readonly composerPreviewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  readonly composerReviewComments: ReadonlyArray<ReviewCommentContext>;
  readonly composerReferenceContexts: ReadonlyArray<ReferenceContextRecord>;
  readonly attachmentTargetKeyRef: RefObject<string>;
  readonly composerDraftTargetKeyRef: RefObject<string>;
  readonly hasPendingKeys?: boolean;
  readonly composerEditorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly isRevertingCheckpointRef: RefObject<boolean>;
  readonly pendingThreadImportsRef: RefObject<Map<string, number>>;
  readonly setComposerCursor: Dispatch<SetStateAction<number>>;
  readonly setComposerTrigger: ReturnType<typeof useComposerTriggerState>["setTrigger"];
  readonly importContextRecords: (
    records: ReadonlyArray<ComposerContextRecord>,
    sourceEnvironmentId: EnvironmentId | null,
    threadDraftTarget?: ChatComposerProps["composerDraftTarget"],
  ) => ReadonlyMap<string, string>;
  readonly expandMobileComposer: () => void;
  readonly submitComposer: (
    event?: undefined,
    dispatchMode?: ComposerDispatchMode,
  ) => Promise<void> | null;
  /** Set while the composer edits a queued message: stashing moves that message to the stash. */
  readonly editingQueuedMessage?: {
    /** False when the queued message has attachments or context records the stash cannot hold. */
    readonly canMoveToStash: boolean;
    /**
     * Called once the entry is written: removes the queued message, then calls `clearComposer`,
     * or `unstash` when the message stays queued. False when the message stays queued.
     */
    readonly onMovedToStash: (move: QueuedMessageStashMove) => Promise<boolean>;
  } | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    environmentId,
    linkedEnvironments,
    composerDraftTarget,
    attachmentDraftTarget,
    composerDraft,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    keybindings,
    terminalOpen,
    isPaneInputOwner,
    routeKind,
    projectSelectionRequired,
    isRevertingCheckpoint,
    isEditingQueuedMessage,
    pendingUserInputs,
    activePendingProgress,
    canQueueMessage,
    canQueueSelectedProvider,
    isSendBusy,
    sendDisabledReason,
    prompt,
    composerMenuOpen,
    isComposerModelPickerOpen,
    isComposerCollapsedMobile,
    composerPreviewAnnotations,
    composerReviewComments,
    composerReferenceContexts,
    attachmentTargetKeyRef,
    composerDraftTargetKeyRef,
    composerEditorRef,
    isRevertingCheckpointRef,
    pendingThreadImportsRef,
    setComposerCursor,
    setComposerTrigger,
    importContextRecords,
    expandMobileComposer,
    submitComposer,
    editingQueuedMessage,
  } = input;
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const setComposerDraftReplyTo = useComposerDraftStore((store) => store.setReplyTo);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const clearComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.clearTerminalContexts,
  );
  const clearComposerDraftPromptAndImages = useComposerDraftStore(
    (store) => store.clearComposerPromptAndImages,
  );
  const setComposerDraftReferenceContexts = useComposerDraftStore(
    (store) => store.setReferenceContexts,
  );
  const stashQueue = usePromptStashStore((state) => state.entries);
  const menuAnchor = { prompt, composerMenuOpen, threadKey: scopedThreadKey(routeThreadRef) };
  const [openMenuAnchor, setOpenMenuAnchor] = useState<typeof menuAnchor | null>(null);
  const closeStashMenu = () => setOpenMenuAnchor(null);
  const toggleOpen = () => setOpenMenuAnchor((current) => (current === null ? menuAnchor : null));
  if (openMenuAnchor !== null) {
    if (
      openMenuAnchor.prompt !== prompt ||
      (stashQueue.length === 0 && openMenuAnchor.threadKey !== menuAnchor.threadKey)
    ) {
      setOpenMenuAnchor(null);
    } else if (openMenuAnchor.composerMenuOpen !== composerMenuOpen) {
      setOpenMenuAnchor(composerMenuOpen ? null : menuAnchor);
    }
  }
  const [isSendingAllStash, setIsSendingAllStash] = useState(false);
  // Each stash bumps the key; the badge replays its one-shot pulse animation per key.
  const [stashPulseKey, setStashPulseKey] = useState(0);
  const stashInFlightRef = useRef<Set<string>>(new Set());

  const stashEntryToQueue = usePromptStashStore((state) => state.stashEntry);
  const takeStashEntry = usePromptStashStore((state) => state.takeEntry);
  const finalizeStashEntryImages = usePromptStashStore((state) => state.finalizeEntryImages);

  const pulseStashBadge = () => {
    setStashPulseKey((key) => key + 1);
  };

  const composerMountedRef = useRef(true);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tracks the composer's mount in a ref so stash restores that resolve after unmount stay out of it
  useEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const composerTargetMovedFrom = (targetKey: string) =>
    !composerMountedRef.current ||
    isRevertingCheckpointRef.current ||
    targetKey !== composerDraftTargetKeyRef.current;

  // Stable, so the check after the verify await sees a question that opened during it.
  const refuseRestoreDuringQuestion = useStableCallback((menuEntry: PromptStashEntry) => {
    if (pendingUserInputs.length === 0 && activePendingProgress === null) return false;
    const restoreAfterQuestion = m(
      msg("Restore this prompt after the agent's question is answered."),
    );
    if (menuEntry.records?.some((record) => record.kind === "environment")) {
      toastManager.add({
        type: "error",
        title: m(msg("Stashed machines can't go in an answer")),
        description: restoreAfterQuestion,
      });
    } else {
      toastManager.add({
        type: "error",
        title: restoreAfterQuestion,
      });
    }
    return true;
  });

  const currentEnvironment = useStableCallback(() => environmentId);
  const verifyStashEntryFiles = async (menuEntry: PromptStashEntry) => {
    const filesToVerify = menuEntry.files ?? [];
    if (
      (menuEntry.secretEnvironmentId !== undefined &&
        menuEntry.secretEnvironmentId !== environmentId) ||
      filesToVerify.some((file) => file.environmentId !== environmentId)
    ) {
      toastManager.add({
        type: "error",
        title: m(msg("Stashed files belong to another environment")),
        description: m(msg("Restore this prompt in the environment that received its files.")),
      });
      return null;
    }
    if (
      menuEntry.records?.some((candidate) => {
        const record = asKnownContextRecord(candidate);
        return (
          record?.kind === "thread" &&
          !canReferenceThread({ environmentId, linkedEnvironments }, record.environmentId)
        );
      })
    ) {
      toastManager.add({
        type: "error",
        title: m(msg("Stashed thread mentions belong to another environment")),
        description: m(msg("Restore this prompt in an environment that can read those threads.")),
      });
      return null;
    }
    // Taking the entry now would leave its images nowhere to land once they finish saving.
    const savingImages = usePromptStashStore
      .getState()
      .entries.find((candidate) => candidate.id === menuEntry.id)?.pendingImageCount;
    if (savingImages) {
      toastManager.add({
        type: "info",
        title: m(msg("Restore this prompt once its images are saved.")),
      });
      return null;
    }
    closeStashMenu();

    // An expired upload restores as a needs-reattach row instead of a reference
    // the next send would fail to verify. Verify BEFORE taking: the take
    // removes the entry from durable storage, and a tab closed during this
    // await must still find it there after reload.
    const verifications = await Promise.all(
      filesToVerify.map((file) =>
        verifyStashedAttachmentUpload({ environmentId, attachmentId: file.attachmentId }),
      ),
    );
    return new Set(
      filesToVerify
        .filter((_, index) => verifications[index]?.status === "missing")
        .map((file) => file.attachmentId),
    );
  };
  const verifyStashEntryFilesStable = useStableCallback(verifyStashEntryFiles);

  const applyStashEntry = (
    menuEntry: PromptStashEntry,
    expiredAttachmentIds: ReadonlySet<string>,
  ) => {
    const { entry, durable } = takeStashEntry(menuEntry.id);
    if (!entry) return null;
    if (!durable) {
      toastManager.add({
        type: "warning",
        title: m(msg("Restored prompt may reappear in the stash")),
        description: m(
          msg(
            "Browser storage rejected the update, so this entry could still be there after a reload.",
          ),
        ),
        data: { hideCopyButton: true },
      });
    }

    const rewrittenContextIds = entry.records
      ? importContextRecords(entry.records, null, composerDraftTarget)
      : new Map<string, string>();
    // A reply only makes sense in the thread that holds the response, and one already pending wins.
    const stashedReply = entry.records?.find(isResponseContextRecord);
    if (
      stashedReply &&
      !getComposerDraft(composerDraftTarget)?.replyTo &&
      typeof composerDraftTarget !== "string" &&
      stashedReply.citation.threadId === composerDraftTarget.threadId &&
      stashedReply.citation.environmentId === composerDraftTarget.environmentId
    ) {
      setComposerDraftReplyTo(composerDraftTarget, stashedReply);
    }
    const restoredPrompt = replaceComposerContextReferences(entry.prompt, (reference) => {
      const contextId = rewrittenContextIds.get(reference.contextId);
      return contextId
        ? formatInlineContextReference({
            ...reference,
            contextId,
            kind: reference.kind === "element" ? "preview-annotation" : reference.kind,
          })
        : reference.source;
    });
    const currentPrompt = promptRef.current;
    const nextPrompt =
      restoredPrompt.length === 0
        ? currentPrompt
        : currentPrompt.trim().length
          ? `${currentPrompt.trimEnd()}\n\n${restoredPrompt}`
          : restoredPrompt;
    let promptChanged = nextPrompt !== currentPrompt;
    if (promptChanged) {
      promptRef.current = nextPrompt;
      setComposerDraftPrompt(composerDraftTarget, nextPrompt);
      setComposerCursor(collapseExpandedComposerCursor(nextPrompt, nextPrompt.length));
      setComposerTrigger(null);
    }

    let unrestoredFileNames: string[] = [];
    const expiredFileNames: string[] = [];
    const stashedFiles = entry.files ?? [];
    if (stashedFiles.length > 0) {
      // The composer's attachment refs lag a render behind the store, so an
      // overlapping restore would plan against files the store already holds.
      const draftNow = getComposerDraft(composerDraftTarget);
      const composerFilesNow = draftNow?.files ?? [];
      const existingFileIds = new Set(composerFilesNow.map((file) => file.id));
      const retainedUploadIds = new Set(
        composerFilesNow.flatMap((file) =>
          file.uploadedAttachmentId ? [file.uploadedAttachmentId] : [],
        ),
      );
      const reattachMarkers = composerFilesNow.filter(composerFileNeedsReattach);
      const restoredMarkerIds = new Set<string>();
      const duplicateFiles: PersistedComposerFileAttachment[] = [];
      const markerReplacements: ComposerFileAttachment[] = [];
      const appendedFiles: ComposerFileAttachment[] = [];
      const unrestoredFileIds: string[] = [];
      for (const file of stashedFiles) {
        const expired = expiredAttachmentIds.has(file.attachmentId);
        const restored: ComposerFileAttachment = {
          type: "file",
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          file: null,
          ...(file.source ? { source: file.source } : {}),
          ...(expired
            ? {}
            : { uploadedAttachmentId: file.attachmentId, uploadEnvironmentId: environmentId }),
        };
        if (existingFileIds.has(file.id)) {
          if (!expired && !retainedUploadIds.has(file.attachmentId)) {
            duplicateFiles.push(file);
          }
          continue;
        }
        const reattachMarker = reattachMarkers.find(
          (marker) =>
            !restoredMarkerIds.has(marker.id) && composerFileMatchesReattachMarker(marker, file),
        );
        if (reattachMarker) {
          restoredMarkerIds.add(reattachMarker.id);
          if (expired) {
            expiredFileNames.push(file.name);
            unrestoredFileIds.push(file.id);
          } else {
            existingFileIds.add(file.id);
            retainedUploadIds.add(file.attachmentId);
            markerReplacements.push(restored);
          }
          continue;
        }
        if (retainedUploadIds.has(file.attachmentId)) {
          unrestoredFileIds.push(file.id);
          continue;
        }
        existingFileIds.add(file.id);
        if (expired) {
          expiredFileNames.push(file.name);
        } else {
          retainedUploadIds.add(file.attachmentId);
        }
        appendedFiles.push(restored);
      }
      const capacity = remainingComposerAttachmentSlots(
        (draftNow?.images.length ?? 0) +
          composerFilesNow.length +
          countPreparingComposerImages(attachmentTargetKeyRef.current),
        pendingThreadImportsRef.current.get(composerTargetKey(composerDraftTarget)) ?? 0,
      );
      const filesToAppend = appendedFiles.slice(0, capacity);
      const skippedFiles = appendedFiles.slice(capacity);
      unrestoredFileNames = skippedFiles.map((file) => file.name);
      // A chip for a file that did not come back would stay in the prompt as an unresolved chip.
      let chipFreePrompt = promptRef.current;
      for (const id of [...unrestoredFileIds, ...skippedFiles.map((file) => file.id)]) {
        chipFreePrompt = removeInlineContextReference(
          chipFreePrompt,
          toKindScopedComposerContextId("file", id),
        ).prompt;
      }
      if (chipFreePrompt !== promptRef.current) {
        promptRef.current = chipFreePrompt;
        setComposerDraftPrompt(composerDraftTarget, chipFreePrompt);
        setComposerCursor(collapseExpandedComposerCursor(chipFreePrompt, chipFreePrompt.length));
        promptChanged = true;
      }
      const unrestoredUploads = [
        ...duplicateFiles.map(({ id, attachmentId }) => ({ id, attachmentId })),
        ...skippedFiles.flatMap(({ id, uploadedAttachmentId }) =>
          uploadedAttachmentId ? [{ id, attachmentId: uploadedAttachmentId }] : [],
        ),
      ];
      // A non-durable take can resurrect the stash entry after a reload;
      // deleting these uploads would leave it pointing at nothing.
      if (durable && unrestoredUploads.length > 0) {
        const usedUploadIds = new Set<string | undefined>();
        for (const draft of Object.values(useComposerDraftStore.getState().draftsByThreadKey)) {
          for (const file of draft.files) usedUploadIds.add(file.uploadedAttachmentId);
        }
        for (const saved of [
          ...readStoredComposerDrafts(),
          ...usePromptStashStore.getState().entries,
        ]) {
          for (const file of saved.files ?? []) usedUploadIds.add(file.attachmentId);
        }
        for (const { payload } of webThreadOutbox.getSnapshot()) {
          for (const file of payload.localAttachments) usedUploadIds.add(file.uploaded?.id);
          for (const attachment of payload.input.message.attachments)
            usedUploadIds.add(attachment.id);
        }
        for (const upload of unrestoredUploads) {
          if (!usedUploadIds.has(upload.attachmentId))
            releasePersistedAttachmentUpload({ ...upload, environmentId });
        }
      }
      if (markerReplacements.length > 0) {
        addComposerDraftFiles(composerDraftTarget, markerReplacements, { appendReference: true });
      }
      if (filesToAppend.length > 0) {
        addComposerDraftFiles(composerDraftTarget, filesToAppend, {
          allowDuplicates: true,
          appendReference: true,
        });
      }
      if (markerReplacements.length > 0 || filesToAppend.length > 0) {
        const restoredFilePrompt = getComposerDraft(composerDraftTarget)?.prompt;
        if (restoredFilePrompt !== undefined && restoredFilePrompt !== promptRef.current) {
          promptRef.current = restoredFilePrompt;
          setComposerCursor(
            collapseExpandedComposerCursor(restoredFilePrompt, restoredFilePrompt.length),
          );
          setComposerTrigger(null);
          promptChanged = true;
        }
      }
    }

    let unrestoredImageNames: string[] = [];
    if (entry.attachments.length > 0) {
      // The store, not the composer's refs: a paste that just finished is already in the store
      // and no longer counted as preparing, and files restored above are already in it too.
      const attachmentDraft = getComposerDraft(composerDraftTarget) ?? { images: [], files: [] };
      const existingIds = new Set(attachmentDraft.images.map((image) => image.id));
      // Filter on the draft store's dedupe key, against the draft and earlier stashed images
      // alike. Counting a duplicate against capacity would burn a slot the store then refuses
      // to fill, pushing a genuinely unique image into the overflow list for nothing.
      const existingDedupKeys = new Set(attachmentDraft.images.map(composerImageDedupKey));
      const capacity = remainingComposerAttachmentSlots(
        attachmentDraft.images.length +
          attachmentDraft.files.length +
          countPreparingComposerImages(attachmentTargetKeyRef.current),
        pendingThreadImportsRef.current.get(composerTargetKey(composerDraftTarget)) ?? 0,
      );
      const pending = hydrateImagesFromPersisted(entry.attachments).filter((image) => {
        const key = composerImageDedupKey(image);
        if (existingIds.has(image.id) || existingDedupKeys.has(key)) return false;
        existingDedupKeys.add(key);
        return true;
      });
      const skippedImages = pending.slice(capacity);
      const restoredImages = pending.slice(0, capacity);
      if (restoredImages.length > 0) {
        addComposerDraftImages(composerDraftTarget, restoredImages, {
          onCapacityExceeded: (image) => skippedImages.push(image),
        });
      }
      unrestoredImageNames = skippedImages.map((image) => image.name);
      // A chip for an image that did not come back (over capacity, a duplicate, or
      // unreadable) would stay in the prompt as an unresolved chip.
      const draftImageIds = new Set(
        (getComposerDraft(composerDraftTarget)?.images ?? []).map((image) => image.id),
      );
      let chipFreePrompt = promptRef.current;
      for (const attachment of entry.attachments) {
        if (draftImageIds.has(attachment.id)) continue;
        chipFreePrompt = removeInlineContextReference(
          chipFreePrompt,
          toKindScopedComposerContextId("image", attachment.id),
        ).prompt;
      }
      if (chipFreePrompt !== promptRef.current) {
        promptRef.current = chipFreePrompt;
        setComposerDraftPrompt(composerDraftTarget, chipFreePrompt);
        setComposerCursor(collapseExpandedComposerCursor(chipFreePrompt, chipFreePrompt.length));
        promptChanged = true;
      }
    }

    const missingImageReasons: string[] = [];
    if (entry.droppedImageNames.length > 0) {
      missingImageReasons.push(
        m(
          msg`${{ names: entry.droppedImageNames.join(", ") }} exceeded the stash size limit when this prompt was saved.`,
        ),
      );
    }
    if (entry.unreadableImageNames && entry.unreadableImageNames.length > 0) {
      missingImageReasons.push(
        m(
          msg`${{ names: entry.unreadableImageNames.join(", ") }} could not be read when this prompt was saved.`,
        ),
      );
    }
    if (unrestoredImageNames.length > 0) {
      missingImageReasons.push(
        m(
          msg`${{ names: unrestoredImageNames.join(", ") }} could not be restored: the composer is at its ${{ limit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}-attachment limit.`,
        ),
      );
    }
    if (unrestoredFileNames.length > 0) {
      missingImageReasons.push(
        m(
          msg`${{ names: unrestoredFileNames.join(", ") }} could not be restored: the composer is at its ${{ limit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}-attachment limit.`,
        ),
      );
    }
    if (expiredFileNames.length > 0) {
      missingImageReasons.push(
        m(
          msg`${{ names: expiredFileNames.join(", ") }}: stashed files are kept for 24 hours and this upload expired. Attach the file again.`,
        ),
      );
    }
    if (missingImageReasons.length > 0) {
      toastManager.add({
        type: "warning",
        title: m(msg("Some attachments were not restored")),
        description: missingImageReasons.join(" "),
      });
    }
    return { promptChanged, complete: missingImageReasons.length === 0 };
  };

  const restoreStashEntry = async (menuEntry: PromptStashEntry) => {
    if (refuseRestoreDuringQuestion(menuEntry)) return;
    const targetKey = composerTargetKey(composerDraftTarget);
    const expiredAttachmentIds = await verifyStashEntryFiles(menuEntry);
    // A thread switch during the verify await would mix the new thread's
    // prompt with this invocation's captured target. Nothing was taken yet,
    // so abort and leave the entry restorable where the user now is.
    if (
      !expiredAttachmentIds ||
      currentEnvironment() !== environmentId ||
      composerTargetMovedFrom(targetKey) ||
      refuseRestoreDuringQuestion(menuEntry)
    ) {
      return;
    }
    if (applyStashEntry(menuEntry, expiredAttachmentIds)?.promptChanged) {
      window.requestAnimationFrame(() => {
        composerEditorRef.current?.focusAtEnd();
      });
    }
  };
  const restoreStashEntryStable = useStableCallback(restoreStashEntry);

  const deleteStashEntry = (entry: PromptStashEntry) => {
    const { entry: removed, durable } = takeStashEntry(entry.id);
    if (!stashQueue.some((candidate) => candidate.id !== entry.id)) {
      closeStashMenu();
    }
    if (durable && removed) {
      for (const file of removed.files ?? []) {
        releasePersistedAttachmentUpload({
          id: file.id,
          environmentId: file.environmentId,
          attachmentId: file.attachmentId,
        });
      }
    }
    if (!durable) {
      toastManager.add({
        type: "warning",
        title: m(msg("Stash entry may come back")),
        description: m(
          msg("Browser storage rejected the delete, so this prompt could reappear after a reload."),
        ),
        data: { hideCopyButton: true },
      });
    }
  };
  const deleteStashEntryStable = useStableCallback(deleteStashEntry);

  const stashSendBlockedReason =
    routeKind === "draft"
      ? gt`Send one prompt to start this thread first`
      : isEditingQueuedMessage
        ? gt`Finish editing the queued message first`
        : activePendingProgress
          ? gt`Answer the pending question first`
          : !canQueueMessage || !canQueueSelectedProvider
            ? gt`Sending is unavailable right now`
            : isSendBusy
              ? gt`Wait for the current send to finish`
              : sendDisabledReason;
  const stashSendAllBlockedReason = isSendingAllStash
    ? gt`Sending stashed prompts…`
    : stashSendBlockedReason !== null
      ? stashSendBlockedReason
      : composerDraftHasUserContent(composerDraft)
        ? gt`Send or stash your draft first`
        : stashQueue.some((entry) => entry.pendingImageCount)
          ? gt`Still saving stashed images`
          : null;

  // Runs between sends, so it re-checks what the previous send may have changed:
  // a question from the agent would otherwise take the next prompt as its answer.
  // The send reads the restored draft from render state, hence the flushSync.
  const applyStashEntryForSend = (
    entry: PromptStashEntry,
    expiredAttachmentIds: ReadonlySet<string>,
    targetKey: string,
  ) =>
    stashSendBlockedReason === null &&
    !composerTargetMovedFrom(targetKey) &&
    !composerDraftHasUserContent(getComposerDraft(composerDraftTarget)) &&
    flushSync(() => applyStashEntry(entry, expiredAttachmentIds))?.complete === true;
  const applyStashEntryForSendStable = useStableCallback(applyStashEntryForSend);

  const submitStashEntry = (targetKey: string) => {
    if (stashSendBlockedReason !== null || composerTargetMovedFrom(targetKey)) return null;
    return submitComposer(undefined, "queue");
  };
  const submitStashEntryStable = useStableCallback(submitStashEntry);

  // Each prompt is restored and sent through the composer's own path, oldest first. Sends
  // queue instead of steering, so the first starts a turn and the rest wait behind it. The
  // run stops at the first prompt that cannot go out as stashed, leaving it in the composer.
  const sendAllStashEntries = async () => {
    closeStashMenu();
    setIsSendingAllStash(true);
    const targetKey = composerTargetKey(composerDraftTarget);
    const entries = usePromptStashStore.getState().entries.toReversed();
    let sentCount = 0;
    const sendEntries = async () => {
      for (const entry of entries) {
        const expiredAttachmentIds = await verifyStashEntryFilesStable(entry);
        if (
          !expiredAttachmentIds ||
          !applyStashEntryForSendStable(entry, expiredAttachmentIds, targetKey)
        ) {
          break;
        }
        // Restored uploads are sendable only once the queue re-verifies them, which a
        // person restoring by hand waits out without noticing.
        const restoredUploads = (getComposerDraft(composerDraftTarget)?.files ?? []).filter(
          (file) => file.uploadedAttachmentId !== undefined,
        );
        for (const file of restoredUploads) {
          startAttachmentUpload({ environmentId, image: file, draftTarget: attachmentDraftTarget });
        }
        await awaitAttachmentUploads(restoredUploads.map((file) => file.id));
        const sending = submitStashEntryStable(targetKey);
        if (!sending) break;
        await sending;
        if (composerDraftHasUserContent(getComposerDraft(composerDraftTarget))) break;
        sentCount += 1;
      }
    };
    await sendEntries().finally(() => {
      setIsSendingAllStash(false);
    });
    if (sentCount === entries.length) return;
    if (sentCount > 0) {
      toastManager.add({
        type: "info",
        title: m(msg`Sent ${{ sentCount }} of ${{ total: entries.length }} stashed prompts`),
        description: m(msg("The rest are still in the stash.")),
      });
    }
    window.requestAnimationFrame(() => {
      composerEditorRef.current?.focusAtEnd();
    });
  };
  const sendAllStashEntriesStable = useStableCallback(sendAllStashEntries);

  const stashCurrentPrompt = async () => {
    if (input.hasPendingKeys) {
      toastManager.add({
        type: "info",
        title: m(msg("Secure or remove pending keys before stashing.")),
      });
      return;
    }
    // Stashing clears the draft. A pasted attachment still downloading would then land in the
    // emptied composer instead of travelling with the entry it belongs to.
    if (pendingDraftWork.has(attachmentTargetKeyRef.current)) {
      toastManager.add({
        type: "info",
        title: m(msg("Still bringing attached context into this message.")),
        description: m(msg("Stash again once its chip resolves.")),
      });
      return;
    }
    // Leading whitespace can be code indentation, so only trailing whitespace is dropped.
    const trimmedPrompt = promptRef.current.trimEnd();
    // A trailing chip only parses with whitespace after it, so keep one space to restore it.
    const prompt = restoreTrailingTokenSpace(trimmedPrompt, collectComposerPromptInlineTokens);
    const replyTo = getComposerDraft(composerDraftTarget)?.replyTo;
    const images = [...composerImagesRef.current];
    const files = [...composerFilesRef.current];
    const stashedRecords: ComposerContextRecord[] = [
      ...(replyTo ? [replyTo] : []),
      ...composerReferenceContexts,
      ...composerTerminalContextsRef.current.map(terminalContextRecord),
      ...composerReviewComments.map(reviewCommentContextRecord),
      ...composerPreviewAnnotations.map((annotation) =>
        previewAnnotationContextRecord(annotation, {
          screenshotContextId: images.some((image) => image.id === annotation.id)
            ? annotation.id
            : undefined,
        }),
      ),
    ];
    // The snapshot only holds compressed images; a still-compressing one would land in the
    // emptied composer instead of travelling with this entry.
    if (countPreparingComposerImages(attachmentTargetKeyRef.current) > 0) {
      toastManager.add({
        type: "info",
        title: m(msg("Still compressing a pasted image.")),
        description: m(msg("Stash again once it finishes compressing.")),
      });
      return;
    }
    if (prompt.length === 0 && images.length === 0 && files.length === 0) {
      const entries = usePromptStashStore.getState().entries;
      const entry = entries.length === 1 ? entries[0] : undefined;
      if (entry && !entry.pendingImageCount) {
        await restoreStashEntry(entry);
      } else {
        toggleOpen();
      }
      return;
    }
    if (
      files.some((file) => {
        const upload = readAttachmentUpload(file.id);
        return upload?.status === "failed" && upload.environmentId === environmentId;
      })
    ) {
      toastManager.add({
        type: "error",
        title: m(msg("Retry or remove failed file uploads before stashing this prompt")),
      });
      return;
    }
    const stashedFiles: PersistedComposerFileAttachment[] = [];
    for (const file of files) {
      if (composerFileNeedsReattach(file)) {
        toastManager.add({
          type: "error",
          title: m(msg("Attach dropped files again or remove them before stashing")),
        });
        return;
      }
      const upload = readAttachmentUpload(file.id);
      if (upload?.status !== "ready" || upload.environmentId !== environmentId) {
        toastManager.add({
          type: "error",
          title: m(msg("Wait for file uploads before stashing this prompt")),
        });
        return;
      }
      stashedFiles.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        attachmentId: upload.attachmentId,
        environmentId,
        ...(file.source ? { source: file.source } : {}),
      });
    }
    // Deduplicate the snapshot while encoding, not all stashes: new drafts or
    // thread switches must still be able to create their own entries.
    const attachmentKey = images
      .map((image) => `image:${image.id}`)
      .concat(files.map((file) => `file:${file.id}`))
      .join(",");
    const snapshotKey = [String(composerDraftTarget), prompt, attachmentKey].join("\n");
    if (stashInFlightRef.current.has(snapshotKey)) return;
    stashInFlightRef.current.add(snapshotKey);

    const stashTarget = composerDraftTarget;
    const movedQueuedMessage = editingQueuedMessage ?? null;
    const entryId = randomUUID();
    const persistStash = async () => {
      // Persist the text-only entry first so a crash mid-encode leaves the prompt recoverable,
      // then clear before the async image work so edits typed during encoding are not wiped.
      const { full, written, durable } = stashEntryToQueue({
        id: entryId,
        createdAt: new Date().toISOString(),
        prompt,
        ...(pastedSecretReferenceFiles(prompt).length
          ? { secretEnvironmentId: environmentId }
          : {}),
        attachments: [],
        ...(stashedFiles.length > 0 ? { files: stashedFiles } : {}),
        droppedImageNames: [],
        unreadableImageNames: [],
        pendingImageCount: images.length,
        ...(stashedRecords.length > 0 ? { records: stashedRecords } : {}),
      });

      // A full or rejected write kept nothing, so leave the composer untouched.
      if (full) {
        toastManager.add({
          type: "warning",
          title: m(msg("Stash is full")),
          description: m(
            msg`The stash holds ${{ max: MAX_STASH_ENTRIES }} prompts. Restore or delete one to make room; the composer was left as-is.`,
          ),
          data: { hideCopyButton: true },
        });
        return;
      }
      if (!written) {
        toastManager.add({
          type: "error",
          title: m(msg("Could not stash this prompt")),
          description: m(
            msg(
              "Browser storage rejected the write, so the composer was left as-is. Free up site data and try again.",
            ),
          ),
          data: { hideCopyButton: true },
        });
        return;
      }
      if (!durable) {
        toastManager.add({
          type: "warning",
          title: m(msg("Stashed prompt will not survive a reload")),
          description: m(
            msg(
              "Browser storage is unavailable, so this stash is kept in memory only for this session.",
            ),
          ),
          data: { hideCopyButton: true },
        });
      }

      // A queued edit's cancel can settle after the user switched threads; the live refs then
      // belong to the thread on screen.
      const clearComposer = () => {
        const targetOpen =
          composerMountedRef.current &&
          composerTargetKey(stashTarget) === composerDraftTargetKeyRef.current;
        if (targetOpen) promptRef.current = "";
        clearComposerDraftPromptAndImages(stashTarget);
        clearComposerDraftTerminalContexts(stashTarget);
        setComposerDraftReferenceContexts(stashTarget, []);
        setComposerDraftReplyTo(stashTarget, null);
        for (const comment of composerReviewComments) {
          removeComposerDraftReviewComment(stashTarget, comment.id);
        }
        for (const annotation of composerPreviewAnnotations) {
          releaseAttachmentUpload(annotation.id);
          removeComposerDraftPreviewAnnotation(stashTarget, annotation.id);
        }
        setComposerDraftPrompt(stashTarget, "");
        for (const image of images) {
          releaseAttachmentUpload(image.id);
        }
        if (targetOpen) {
          setComposerCursor(0);
          setComposerTrigger(null);
        }
      };
      if (movedQueuedMessage) {
        // Written before the cancel so a failed write leaves the message queued; a refused
        // cancel takes the entry back out.
        const moved = await movedQueuedMessage.onMovedToStash({
          unstash: () => takeStashEntry(entryId),
          clearComposer,
        });
        if (!moved) return;
      } else {
        clearComposer();
      }
      pulseStashBadge();

      // Images are re-encoded for the stash rather than stored verbatim: the
      // composer allows up to 10MB per image, but localStorage gives the whole
      // origin ~5MB.
      const candidateAttachments: PersistedComposerImageAttachment[] = [];
      const oversizedImageNames: string[] = [];
      const unreadableImageNames: string[] = [];
      for (const image of images) {
        const result = await compressImageForStash(image.file, undefined, {
          resize: readResizeImageAttachments(),
        });
        if (!result.ok) {
          (result.reason === "too-large" ? oversizedImageNames : unreadableImageNames).push(
            image.name,
          );
          continue;
        }
        candidateAttachments.push({
          id: image.id,
          name: image.name,
          mimeType: result.image.mimeType,
          sizeBytes: result.image.sizeBytes,
          dataUrl: result.image.dataUrl,
        });
      }
      const { kept, droppedNames } = partitionStashAttachments(candidateAttachments);

      const { attached, durable: imagesDurable } = finalizeStashEntryImages(entryId, {
        sourceImageIds: images.map((image) => image.id),
        attachments: kept,
        droppedImageNames: [...oversizedImageNames, ...droppedNames],
        unreadableImageNames,
      });
      if (attached) {
        if (!imagesDurable && durable && images.length > 0) {
          toastManager.add({
            type: "warning",
            title: m(msg("Stashed images were not saved")),
            description: m(
              msg(
                "The prompt was stashed, but browser storage rejected its images. They will be missing if you reload.",
              ),
            ),
            data: { hideCopyButton: true },
          });
        }
      } else if (kept.length > 0) {
        toastManager.add({
          type: "warning",
          title: m(msg("Stashed images did not attach")),
          description: m(
            msg`${plural(
              { count: kept.length },
              {
                one: part`That prompt was restored or deleted before ${{ count: kept.length }} image finished saving. Re-attach it if you still need it.`,
                other: part`That prompt was restored or deleted before ${{ count: kept.length }} images finished saving. Re-attach them if you still need them.`,
              },
            )}`,
          ),
          data: { hideCopyButton: true },
        });
      }
    };
    await persistStash().finally(() => {
      stashInFlightRef.current.delete(snapshotKey);
    });
  };
  const stashCurrentPromptStable = useStableCallback(stashCurrentPrompt);

  const toggleStashMenu = () => {
    if (isComposerCollapsedMobile) {
      expandMobileComposer();
      setOpenMenuAnchor(menuAnchor);
      return;
    }
    toggleOpen();
  };
  const toggleStashMenuStable = useStableCallback(toggleStashMenu);

  const view = useOwnerWindow();
  const canStash =
    !isRevertingCheckpoint &&
    !projectSelectionRequired &&
    pendingUserInputs.length === 0 &&
    activePendingProgress === null &&
    (!editingQueuedMessage || editingQueuedMessage.canMoveToStash);
  const handleStashShortcut = useStableCallback(({ event, repeat }: CommandInvocation) => {
    // Always claim the shortcut so the browser save dialog never opens,
    // even when the composer is in a state that can't stash.
    if (repeat) return;
    if (isCommandPaletteOpen(view) || isRevertingCheckpoint || isModalLayerOpen(view)) return;
    if (
      event?.target instanceof Element &&
      isEditableFocused(event.target) &&
      event.target.closest('[data-testid="composer-editor"]') === null &&
      !isInsideRestingComposerControlScope(event.target)
    ) {
      return;
    }
    if (pendingUserInputs.length > 0) {
      toggleOpen();
      return;
    }
    if (canStash) void stashCurrentPromptStable();
  });
  const stashContext = { terminalOpen, modelPickerOpen: isComposerModelPickerOpen };
  const readShortcutContext = useStableCallback(() => ({
    ...stashContext,
    terminalFocus: getTerminalFocusOwner(view.document.activeElement) !== null,
  }));
  const readKeybindings = useStableCallback(() => keybindings);
  const ownsPaneInput = useStableCallback(() => isPaneInputOwner());

  const backgroundThread = use(BackgroundThreadContext);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers the stash shortcut with the dispatcher while this composer owns pane input
  useEffect(() => {
    if (backgroundThread) return;
    return registerCommands(
      { "composer.stash": handleStashShortcut },
      {
        capture: true,
        view,
        when: ownsPaneInput,
        context: readShortcutContext,
        keybindings: readKeybindings,
      },
    );
  }, [
    backgroundThread,
    handleStashShortcut,
    ownsPaneInput,
    readKeybindings,
    readShortcutContext,
    view,
  ]);

  return {
    stashShortcut: shortcutLabelForCommand(keybindings, "composer.stash", {
      context: stashContext,
    }),
    stashDraft:
      canStash && !isEditingQueuedMessage && !composerMenuOpen && stashQueue.length === 0
        ? stashCurrentPromptStable
        : null,
    stashQueue,
    isStashMenuOpen: openMenuAnchor !== null,
    closeStashMenu,
    stashPulseKey,
    stashSendAllBlockedReason,
    restoreStashEntryStable,
    deleteStashEntryStable,
    sendAllStashEntriesStable,
    toggleStashMenuStable,
  };
}
