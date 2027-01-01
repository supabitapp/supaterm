import * as Dialog from "../components/ui/Dialog";
import { useRef } from "react";

import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@supaterm/contracts/chatAttachment";
import type { ServerConfig } from "@supaterm/contracts/server";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { clampFileAttachmentUploadBytes } from "@supaterm/client-runtime/state/attachments";
import { nextPastedTextFileName } from "@supaterm/client-runtime/text-paste";
import { imageMimeType, isHeicImage } from "@supaterm/shared/image";
import type { ComposerTextPaste } from "../native/SupatermComposerEditor.types";
import {
  convertPastedFilesToAttachments,
  convertPastedImagesToAttachments,
  createComposerFileAttachment,
  createPastedTextComposerAttachment,
  isPastedFileUri,
  pickComposerFiles,
  pickComposerMedia,
  type ComposerMediaSource,
  removePersistedComposerAttachmentFile,
  skippedDuplicateAttachmentsMessage,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import {
  appendComposerDraftAttachments,
  type ComposerDraftAttachmentsAppend,
  captureComposerDraftInsertion,
  countComposerDraftAttachmentsAfterSelection,
  getComposerDraftAfterSelection,
  getComposerDraftSnapshot,
  type ComposerDraftInsertion,
} from "./use-composer-drafts";
import { selectDraftServerAttachments } from "./composerAttachmentLimits";
import { startComposerDraftOperation } from "./composerDraftOperations";
import { getQueuedRunEdit, keptQueuedEditAttachments } from "./queued-run-edit";
import { msg, useGT, useMessages } from "gt-react-native";
import { loadResizeImageAttachments } from "./preferences";
import type { AttachPreviewFile } from "../lib/mediaActionsSource";

type ComposerDraftOperationHandle = ReturnType<typeof startComposerDraftOperation>;

export function useComposerAttachmentActions(props: {
  readonly draftKey: string | null;
  readonly serverConfig: ServerConfig | null | undefined;
  readonly locked?: boolean;
  /** A queued message being edited keeps its attachments outside the draft. */
  readonly queuedEditThreadKey?: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const reservedNames = useRef(new Map<string, Set<string>>());
  const maxUploadBytes =
    props.serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
  const readEdit = () =>
    props.queuedEditThreadKey ? getQueuedRunEdit(props.queuedEditThreadKey) : null;
  const countAfterSelection = (key: string, insertion: ComposerDraftInsertion) => {
    const edit = readEdit();
    if (edit === null) return countComposerDraftAttachmentsAfterSelection(key, insertion);
    const retained = getComposerDraftAfterSelection(key, insertion);
    return retained.attachments.length + keptQueuedEditAttachments(edit, retained.context).length;
  };
  const removeFiles = (attachments: ReadonlyArray<DraftComposerAttachment>) =>
    Promise.all(
      attachments.flatMap((item) =>
        item.fileUri ? [removePersistedComposerAttachmentFile(item.fileUri)] : [],
      ),
    );
  const append = async (
    key: string,
    operation: ComposerDraftOperationHandle,
    prepared: ReadonlyArray<DraftComposerAttachment>,
    insertion: ComposerDraftInsertion,
  ): Promise<ComposerDraftAttachmentsAppend & { readonly problems: ReadonlyArray<string> }> => {
    if (operation.signal.aborted) {
      await removeFiles(prepared);
      return { rejected: 0, duplicates: [], problems: [] };
    }
    const target = operation.draftKey();
    const { attachments, warnings } = selectDraftServerAttachments(target, prepared, m);
    const moved = target !== key;
    const edit = moved ? null : readEdit();
    const { text } = getComposerDraftSnapshot(target);
    const appended = appendComposerDraftAttachments(target, attachments, {
      appendReference: true,
      skipImageReferencesWithoutText: true,
      addition: operation.addition,
      // The selection was in the draft this left, so chips go after the new draft's text.
      insertion: moved ? { text, start: text.length, end: text.length } : insertion,
      maxAttachments:
        edit === null
          ? PROVIDER_SEND_TURN_MAX_ATTACHMENTS
          : (retained) =>
              PROVIDER_SEND_TURN_MAX_ATTACHMENTS -
              keptQueuedEditAttachments(edit, retained.context).length,
    });
    await removeFiles(prepared.filter((attachment) => !attachments.includes(attachment)));
    return { ...appended, problems: warnings };
  };
  // A picker may finish after its draft was discarded or the composer moved off it.
  const withDraftOperation = async <T>(
    key: string,
    work: (operation: ComposerDraftOperationHandle) => Promise<T>,
  ) => {
    const operation = startComposerDraftOperation(key);
    return work(operation).finally(operation.finish);
  };
  const importOnSelection = (operation: ComposerDraftOperationHandle) => () => {
    operation.startAttachmentImport();
    return true;
  };
  const countAccepted =
    (operation: ComposerDraftOperationHandle) =>
    (prepared: ReadonlyArray<DraftComposerAttachment>) =>
      selectDraftServerAttachments(operation.draftKey(), prepared, m).attachments.length;
  const report = (
    title: string,
    error: string | null | undefined,
    { rejected, duplicates, problems: refused }: Awaited<ReturnType<typeof append>>,
  ) => {
    const skipped = skippedDuplicateAttachmentsMessage(duplicates, m);
    const problems = [
      ...(error ? [error] : []),
      ...refused,
      ...(rejected
        ? [
            gt`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments per message.`,
          ]
        : []),
      ...(skipped ? [skipped] : []),
    ];
    if (problems.length) Dialog.alert(title, problems.join("\n\n"));
  };
  const onPickDraftMedia = async (source: ComposerMediaSource) => {
    const key = props.draftKey;
    if (!key || props.locked) return;
    const insertion = captureComposerDraftInsertion(key);
    await withDraftOperation(key, async (operation) => {
      const result = await pickComposerMedia({
        acceptSelection: importOnSelection(operation),
        countAccepted: countAccepted(operation),
        existingCount: countAfterSelection(key, insertion),
        source,
        // The draft may move to a server that takes more, so only a recording stops at this limit.
        maxVideoBytes:
          source === "library" && maxUploadBytes !== undefined
            ? PROVIDER_SEND_TURN_MAX_FILE_BYTES
            : maxUploadBytes,
        resizeImages: await loadResizeImageAttachments(),
      });
      report(
        m(msg("Could not attach photo or video")),
        result.error,
        await append(key, operation, result.attachments, insertion),
      );
    });
  };
  const onPickDraftFiles = async () => {
    const key = props.draftKey;
    if (!key || props.locked) return;
    if (maxUploadBytes === undefined) {
      Dialog.alert(
        m(msg("Could not attach file")),
        m(msg("This server does not support file attachments.")),
      );
      return;
    }
    const insertion = captureComposerDraftInsertion(key);
    await withDraftOperation(key, async (operation) => {
      const result = await pickComposerFiles({
        acceptSelection: importOnSelection(operation),
        countAccepted: countAccepted(operation),
        existingCount: countAfterSelection(key, insertion),
        maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
        resizeImages: await loadResizeImageAttachments(),
      });
      report(
        m(msg("Could not attach file")),
        result.error,
        await append(key, operation, result.files, insertion),
      );
    });
  };
  const onNativePasteImages = async (uris: ReadonlyArray<string>) => {
    const key = props.draftKey;
    if (!key || props.locked || !uris.length) return false;
    const insertion = captureComposerDraftInsertion(key);
    const fileUris = uris.filter(isPastedFileUri);
    const maxBytes = maxUploadBytes === undefined ? undefined : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
    const failureTitle = fileUris.length
      ? m(msg("Could not attach file"))
      : m(msg("Could not paste images"));
    return withDraftOperation(key, async (operation) => {
      const { signal } = operation;
      operation.startAttachmentImport();
      try {
        const images = await convertPastedImagesToAttachments({
          uris: uris.filter((uri) => !isPastedFileUri(uri)),
          resizeImages: await loadResizeImageAttachments(),
        });
        const files = await convertPastedFilesToAttachments({
          uris: fileUris,
          maxBytes,
        });
        const attachments = [...images.attachments, ...files.attachments];
        const problems = [images.error, files.error].filter((problem) => problem !== null);
        const appended = await append(key, operation, attachments, insertion);
        report(failureTitle, problems.join("\n\n"), appended);
        if (signal.aborted) return false;
        if (problems.length > 0) return false;
        if (appended.problems.length > 0) return false;
        if (appended.rejected > 0) return false;
        return attachments.length > 0;
      } catch (error) {
        Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
        return false;
      }
    });
  };
  const onAttachPreviewFile: AttachPreviewFile = async (loadFile) => {
    const key = props.draftKey;
    if (!key || props.locked) return;
    const insertion = captureComposerDraftInsertion(key);
    await withDraftOperation(key, async (operation) => {
      const { signal } = operation;
      operation.startAttachmentImport();
      const file = await loadFile(signal);
      if (!file) return;
      if (signal.aborted) {
        file.dispose();
        return;
      }
      if (
        !file.mimeType.startsWith("image/") &&
        imageMimeType(file) === null &&
        !isHeicImage(file)
      ) {
        // Videos, PDFs and other files take the file picker's path.
        if (maxUploadBytes === undefined) {
          file.dispose();
          throw new Error(m(msg("This server does not support file attachments.")));
        }
        const attachment = await createComposerFileAttachment({
          uri: file.uri,
          name: file.name,
          mimeType: file.mimeType || "application/octet-stream",
          sizeBytes: null,
          maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
        }).finally(file.dispose);
        const appended = await append(key, operation, [attachment], insertion);
        if (appended.rejected) await removePersistedComposerAttachmentFile(attachment.fileUri);
        if (!signal.aborted) report(m(msg("Could not attach file")), null, appended);
        return;
      }
      const result = await convertPastedImagesToAttachments({
        uris: [file.uri],
        previewNames: [file.name],
        resizeImages: await loadResizeImageAttachments(),
      }).finally(file.dispose);
      const appended = await append(key, operation, result.attachments, insertion);
      if (!signal.aborted)
        report(m(msg("Could not attach photo or video")), result.error, appended);
    });
  };
  const onNativePasteText = async (paste: ComposerTextPaste) => {
    const key = props.draftKey;
    if (!key || props.locked || maxUploadBytes === undefined) return false;
    const names = reservedNames.current.get(key) ?? new Set<string>();
    reservedNames.current.set(key, names);
    const name = nextPastedTextFileName([
      ...names,
      ...(readEdit()?.existingAttachments.map(({ name }) => name) ?? []),
      ...getComposerDraftSnapshot(key).attachments.map((attachment) => attachment.name),
    ]);
    names.add(name);
    return withDraftOperation(key, async (operation) => {
      const { signal } = operation;
      operation.startAttachmentImport();
      try {
        const attachment = await createPastedTextComposerAttachment({
          text: paste.text,
          name,
          maxBytes: clampFileAttachmentUploadBytes(maxUploadBytes),
        });
        const appended = await append(key, operation, [attachment], {
          text: paste.value,
          ...paste.selection,
        });
        if (appended.rejected) await removePersistedComposerAttachmentFile(attachment.fileUri);
        report(gt`Could not attach pasted text`, null, appended);
        if (appended.rejected) return false;
        if (appended.problems.length > 0) return false;
        return !signal.aborted;
      } catch (error) {
        Dialog.alert(
          m(msg("Could not attach pasted text")),
          errorDisplayMessage(error, m) ?? m(msg("Try again.")),
        );
        return false;
      }
    }).finally(() => names.delete(name));
  };
  return {
    onPickDraftMedia,
    onPickDraftFiles,
    onNativePasteImages,
    onNativePasteText,
    onAttachPreviewFile,
  };
}
