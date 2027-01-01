import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  ChatAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@supaterm/contracts/chatAttachment";
import type { OrchestrationMessageContext } from "@supaterm/contracts/composerContext";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  collectComposerContextReferences,
} from "@supaterm/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { shallow } from "zustand/vanilla/shallow";
import { useEffect, useState, useSyncExternalStore } from "react";

import {
  DraftId,
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
} from "../composerDraftStore";
import { isFileAttachment, isVideoAttachment } from "../types";
import { removeInlineContextReference } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { takeReplyFromText } from "../lib/composerContextRecords";
import { getUploadedAttachments, releaseDraftAttachments } from "../lib/attachmentUploadQueue";
import { replaceThreadOutboxTurn, webThreadOutbox, type PendingThreadTurn } from "./threadOutbox";
import type { OutboxAttachment, OutboxTurn } from "./threadOutboxSchema";

const decodeAttachment = Schema.decodeUnknownSync(ChatAttachment);
function inputAttachmentId(entry: PendingThreadTurn, index: number) {
  return entry.payload.input.message.attachments[index]!.id ?? `outbox:${entry.id}:${index}`;
}

function threadOutboxEditAttachments(entry: PendingThreadTurn) {
  return [
    ...entry.payload.localAttachments.map((attachment) => ({
      attachment: decodeAttachment({ ...attachment, id: attachment.id }),
      bytes: attachment.bytes,
      url: null as string | null,
    })),
    ...entry.payload.input.message.attachments.map((attachment, index) => ({
      attachment: decodeAttachment({ ...attachment, id: inputAttachmentId(entry, index) }),
      bytes: null,
      url: "dataUrl" in attachment ? attachment.dataUrl : null,
    })),
  ];
}

/**
 * The outbox owns its own bytes; an attachment without them must already be uploaded. A file too
 * large to send inline goes only through its finished upload, so the outbox never copies it.
 */
export function captureOutboxAttachments(
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>,
) {
  return attachments.map((attachment): typeof OutboxAttachment.Type => {
    const large = attachment.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES;
    const uploaded =
      attachment.file === null || large
        ? getUploadedAttachments({ environmentId, images: [attachment] })?.[0]
        : undefined;
    if (attachment.file === null && uploaded === undefined)
      throw new Error(`Attach '${attachment.name}' again before sending.`);
    if (uploaded === undefined && large)
      throw new Error(`Wait for '${attachment.name}' to finish uploading before sending.`);
    const common = {
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      bytes: large ? null : attachment.file,
      ...(uploaded ? { uploaded } : {}),
    };
    return attachment.type === "file"
      ? { ...common, type: "file", ...(attachment.source ? { source: attachment.source } : {}) }
      : { ...common, type: "image" };
  });
}

const sameIds = (
  left: ReadonlyArray<{ readonly id: string }>,
  right: ReadonlyArray<{ readonly id: string }>,
) => left.length === right.length && left.every((item, index) => item.id === right[index]?.id);

const sameItems = <A>(left: ReadonlyArray<A>, right: ReadonlyArray<A>) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

// Uploads, saving images for reload, and model or mode changes replace the draft object without
// touching what the user wrote.
function sameComposerContent(
  current: ComposerThreadDraftState | null,
  sent: ComposerThreadDraftState | null,
): boolean {
  if (current === sent) return true;
  if (current === null || sent === null) return false;
  return (
    current.triagePrompt === sent.triagePrompt &&
    current.prompt === sent.prompt &&
    sameIds(current.images, sent.images) &&
    sameIds(current.files, sent.files) &&
    sameItems(current.terminalContexts, sent.terminalContexts) &&
    sameItems(current.previewAnnotations, sent.previewAnnotations) &&
    sameItems(current.reviewComments, sent.reviewComments) &&
    sameItems(current.referenceContexts, sent.referenceContexts) &&
    current.replyTo === sent.replyTo
  );
}

/**
 * Hands a queued turn's content to the outbox: clears `target` unless it changed after `sent` was
 * read, and releases the bytes the outbox copied. Returns whether it cleared.
 */
export function releaseSentComposerDraft(input: {
  readonly target: ComposerThreadTarget;
  readonly sent: ComposerThreadDraftState | null;
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
}) {
  const store = useComposerDraftStore.getState();
  const unchanged = sameComposerContent(store.getComposerDraft(input.target), input.sent);
  if (unchanged) store.clearComposerContent(input.target);
  // References recovered without bytes stay owned until delivery.
  releaseDraftAttachments(input.attachments.filter((attachment) => attachment.file !== null));
  return unchanged;
}

/** Keep saved context and bytes while applying the composer's attachment edits. */
export function buildEditedThreadOutboxTurn(input: {
  readonly entry: PendingThreadTurn;
  readonly text: string;
  readonly keptAttachmentIds: ReadonlyArray<string>;
  readonly addedAttachments: OutboxTurn["localAttachments"];
  readonly context?: OrchestrationMessageContext | undefined;
}) {
  const { voice, ...turn } = input.entry.payload;
  // A recording that could not be transcribed would fail again, so its text goes without it.
  const payload = { ...turn, ...(voice && input.entry.status !== "failed" ? { voice } : {}) };
  const kept = new Set(input.keptAttachmentIds);
  const localAttachments = [
    ...payload.localAttachments.filter((attachment) => kept.has(attachment.id)),
    ...input.addedAttachments,
  ];
  const attachments = payload.input.message.attachments.filter((_attachment, index) =>
    kept.has(inputAttachmentId(input.entry, index)),
  );
  const count = localAttachments.length + attachments.length;
  if (count > PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
    throw new Error(
      `A message can have at most ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} attachments.`,
    );
  const attachmentIds = new Set([
    ...localAttachments.flatMap((attachment) => [attachment.id, attachment.uploaded?.id]),
    ...attachments.map((attachment) => attachment.id),
  ]);
  let text = input.text.trim();
  for (const record of payload.input.message.context?.records ?? []) {
    if ("attachmentId" in record && !attachmentIds.has(record.attachmentId))
      text = removeInlineContextReference(text, record.contextId).prompt;
  }
  if (!text && count === 0 && !payload.voice)
    throw new Error("Enter a message or keep an attachment.");
  const references = new Set(
    collectComposerContextReferences(text).map((reference) => reference.contextId),
  );
  const records = [
    ...new Map(
      [
        ...(payload.input.message.context?.records ?? []).filter((record) =>
          references.has(record.contextId),
        ),
        ...(input.context?.records ?? []),
      ].map((record) => [record.contextId, record] as const),
    ).values(),
  ];
  const { context: _, ...message } = payload.input.message;
  return {
    ...payload,
    localAttachments,
    input: {
      ...payload.input,
      message: {
        ...message,
        text: text || (payload.voice ? "" : ATTACHMENT_ONLY_BOOTSTRAP_PROMPT),
        attachments,
        ...(records.length > 0 ? { context: { version: 1 as const, records } } : {}),
      },
    },
  };
}

/** An isolated composer draft leaves the user's normal draft untouched. */
export function createThreadOutboxEditor(routeKey: string) {
  let editing: {
    readonly entry: PendingThreadTurn;
    readonly draftTarget: DraftId;
    readonly keptAttachmentIds: ReadonlyArray<string>;
  } | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) listener();
  };
  function finish(saved: boolean) {
    generation += 1;
    if (!editing) return;
    const { entry, draftTarget } = editing;
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(draftTarget);
    if (draft)
      releaseDraftAttachments(
        [...draft.images, ...draft.files].filter(
          (attachment) => !saved || attachment.file !== null,
        ),
      );
    store.clearDraftThread(draftTarget);
    editing = null;
    publish();
    void webThreadOutbox.pause(entry.id, false).catch(console.error);
  }
  const cancel = () => finish(false);
  return {
    getSnapshot: () => editing,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin: async (entry: PendingThreadTurn) => {
      const request = ++generation;
      if (!(await webThreadOutbox.pause(entry.id, true)))
        throw new Error("Delivery has already started.");
      if (generation !== request) {
        await webThreadOutbox.pause(entry.id, false);
        return;
      }
      cancel();
      const draftTarget = DraftId.make(`outbox-edit:${routeKey}:${entry.id}`);
      const store = useComposerDraftStore.getState();
      store.clearDraftThread(draftTarget);
      const { text, reply } = takeReplyFromText(
        entry.payload.input.message.text,
        entry.payload.input.message.context?.records ?? [],
      );
      store.setPrompt(draftTarget, text);
      if (entry.payload.triagePrompt)
        store.setTriagePrompt(draftTarget, entry.payload.triagePrompt);
      if (reply) store.setReplyTo(draftTarget, reply);
      store.setModelSelection(draftTarget, entry.payload.input.modelSelection, {
        replaceOptions: true,
      });
      store.setRuntimeMode(draftTarget, entry.payload.input.runtimeMode);
      editing = {
        entry,
        draftTarget,
        keptAttachmentIds: threadOutboxEditAttachments(entry).map(
          ({ attachment }) => attachment.id,
        ),
      };
      publish();
    },
    removeAttachment: (id: string) => {
      if (!editing) return;
      editing = {
        ...editing,
        keptAttachmentIds: editing.keptAttachmentIds.filter((candidate) => candidate !== id),
      };
      const store = useComposerDraftStore.getState();
      let prompt = store.getComposerDraft(editing.draftTarget)?.prompt ?? "";
      const local = editing.entry.payload.localAttachments.find(
        (attachment) => attachment.id === id,
      );
      for (const record of editing.entry.payload.input.message.context?.records ?? []) {
        if (
          "attachmentId" in record &&
          (record.attachmentId === id || record.attachmentId === local?.uploaded?.id)
        )
          prompt = removeInlineContextReference(prompt, record.contextId).prompt;
      }
      store.setPrompt(editing.draftTarget, prompt);
      publish();
    },
    save: async (payload: OutboxTurn) => {
      const current = editing;
      if (!current) return null;
      const threadRef = await replaceThreadOutboxTurn(current.entry, payload);
      if (editing === current) finish(true);
      return threadRef;
    },
    cancel,
  };
}

export function useThreadOutboxEditor(routeKey: string) {
  // The editor holds the edit session, so it is replaced only when the route changes.
  const [current, setCurrent] = useState(() => ({
    routeKey,
    editor: createThreadOutboxEditor(routeKey),
  }));
  let editor = current.editor;
  if (current.routeKey !== routeKey) {
    editor = createThreadOutboxEditor(routeKey);
    setCurrent({ routeKey, editor });
  }
  const editing = useSyncExternalStore(editor.subscribe, editor.getSnapshot);
  const entry = editing?.entry;
  const editingId = entry?.id;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the edit session on unmount or route change, which releases the outbox entry's pause
  useEffect(() => () => editor.cancel(), [editor]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- renews the edited outbox entry's pause lease every 20 seconds and stops on cleanup
  useEffect(() => {
    if (!editingId) return;
    const timer = setInterval(() => {
      void webThreadOutbox.pause(editingId, true).catch(console.error);
    }, 20_000);
    return () => clearInterval(timer);
  }, [editingId]);
  const previews = useThreadOutboxAttachments(entry ? [entry] : [])[0]?.attachments ?? [];
  const attachments = editing
    ? previews.filter(({ attachment }) => editing.keptAttachmentIds.includes(attachment.id))
    : null;
  return { editor, editing, attachments };
}

function threadOutboxAttachmentPreviews(entry: PendingThreadTurn) {
  return {
    entry,
    attachments: threadOutboxEditAttachments(entry).map((item) => ({
      attachment: item.attachment,
      url:
        item.bytes &&
        (item.attachment.type === "image" ||
          (isFileAttachment(item.attachment) && isVideoAttachment(item.attachment)))
          ? URL.createObjectURL(item.bytes)
          : item.url,
    })),
  };
}

export function useThreadOutboxAttachments(entries: ReadonlyArray<PendingThreadTurn>) {
  const [current, setCurrent] = useState(() => ({
    entries,
    previews: entries.map(threadOutboxAttachmentPreviews),
  }));
  let previews = current.previews;
  if (!shallow(current.entries, entries)) {
    previews = entries.map(threadOutboxAttachmentPreviews);
    setCurrent({ entries, previews });
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- revokes the replaced or unmounted preview set's blob object URLs
  useEffect(
    () => () => {
      for (const { attachments } of previews) {
        for (const item of attachments)
          if (item.url?.startsWith("blob:")) URL.revokeObjectURL(item.url);
      }
    },
    [previews],
  );
  return previews;
}
