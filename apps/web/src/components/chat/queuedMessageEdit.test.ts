import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  modelContextRecord,
  threadContextRecord,
} from "@supaterm/shared/composerContextReferences";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  composerTargetKey,
  DraftId,
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
} from "../../composerDraftStore";
import { readAttachmentUpload, useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import { responseContextRecord } from "../../lib/composerContextRecords";
import {
  addPreparingComposerImages,
  cancelPreparingComposerImages,
  getPreparingComposerImages,
  movedPreparingImageThread,
} from "./preparingComposerImages";
import { prepareQueuedEditAttachments, recoverQueuedMessageEdit } from "./queuedMessageEdit";

const environmentId = EnvironmentId.make("remote-environment");
const threadTarget = scopeThreadRef(environmentId, ThreadId.make("thread:edit"));
const editTarget = DraftId.make("queued-edit:test");
const originalMessage = { editTarget, threadTarget, originalText: "Original message" };
const originalModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "original-model",
};
const changedModelSelection = { ...originalModelSelection, model: "changed-model" };
const file: ComposerFileAttachment = {
  type: "file",
  id: "file:report",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 6,
  file: new File(["report"], "report.pdf", { type: "application/pdf" }),
};
const image: ComposerImageAttachment = {
  type: "image",
  id: "image:screen",
  name: "screen.png",
  mimeType: "image/png",
  sizeBytes: 5,
  file: new File(["image"], "screen.png", { type: "image/png" }),
  previewUrl: "blob:screen",
};
const reply = (messageId: string) =>
  responseContextRecord({
    citation: {
      version: 1,
      environmentId,
      threadId: threadTarget.threadId,
      messageId: MessageId.make(messageId),
      text: "Done. I added clamp next to sum.",
      start: 0,
      end: 32,
      prefix: "",
      suffix: "",
    },
    itemId: TurnItemId.make(`item:${messageId}`),
    subagents: [],
  });
const uploadedFile = {
  type: "file" as const,
  id: "upload:report",
  name: file.name,
  mimeType: file.mimeType,
  sizeBytes: file.sizeBytes,
};

describe("queued message file edits", () => {
  beforeEach(() => {
    useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
    cancelPreparingComposerImages(composerTargetKey(editTarget));
    cancelPreparingComposerImages(composerTargetKey(threadTarget));
  });

  it.each([{ images: [image], label: "mixed" }])(
    "preserves a generic file in a $label save",
    async ({ images }) => {
      const attachments = await prepareQueuedEditAttachments({
        existingAttachments: [],
        images,
        files: [file],
        uploadFiles: async () => [uploadedFile],
        readImage: async () => "data:image/png;base64,aW1hZ2U=",
      });
      expect(attachments.at(-1)).toEqual(uploadedFile);
      expect(attachments.length).toBe(images.length + 1);
      if (images.length > 0)
        expect(attachments[0]).toMatchObject({
          type: "image",
          dataUrl: "data:image/png;base64,aW1hZ2U=",
        });
    },
  );

  it("keeps the mentions of a kept edit in the thread draft", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(editTarget, "Edited message");
    const thread = threadContextRecord(
      scopeThreadRef(environmentId, ThreadId.make("thread:other")),
      "Other",
    );
    const model = modelContextRecord({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      model: "gpt-5.5",
      name: "GPT-5.5",
      providerName: "Codex",
    });
    store.setReferenceContexts(editTarget, [thread, model]);
    const editedPrompt = store.getComposerDraft(editTarget)!.prompt;
    expect(
      recoverQueuedMessageEdit({ editTarget, threadTarget, originalText: "Original message" }),
    ).toBe("kept");
    expect(store.getComposerDraft(editTarget)).toBeNull();
    expect(store.getComposerDraft(threadTarget)).toMatchObject({
      prompt: editedPrompt,
      referenceContexts: [thread, model],
    });
  });

  it("reports a cancelled or changed reply as an edit when the run leaves", () => {
    const store = useComposerDraftStore.getState();
    const originalReply = reply("message:first");
    store.setPrompt(editTarget, "Original message");
    expect(
      recoverQueuedMessageEdit({
        editTarget,
        threadTarget,
        originalText: "Original message",
        originalReply,
      }),
    ).toBe("kept");
    expect(store.getComposerDraft(threadTarget)).toMatchObject({
      prompt: "Original message",
      replyTo: null,
    });
    store.clearComposerContent(threadTarget);
    const changedReply = reply("message:second");
    store.setPrompt(editTarget, "Original message");
    store.setReplyTo(editTarget, changedReply);
    expect(
      recoverQueuedMessageEdit({
        editTarget,
        threadTarget,
        originalText: "Original message",
        originalReply,
      }),
    ).toBe("kept");
    expect(store.getComposerDraft(threadTarget)?.replyTo).toEqual(changedReply);
    store.clearComposerContent(threadTarget);
    store.setPrompt(editTarget, "Original message");
    store.setReplyTo(editTarget, originalReply);
    expect(
      recoverQueuedMessageEdit({
        editTarget,
        threadTarget,
        originalText: "Original message",
        originalReply,
      }),
    ).toBe("clean");
  });

  it.each([
    { edit: "changed", modelSelection: changedModelSelection, result: "kept" },
    { edit: "unchanged", modelSelection: originalModelSelection, result: "clean" },
  ])("reports a $edit model as an edit when the run leaves", ({ modelSelection, result }) => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(editTarget, "Original message");
    store.setModelSelection(editTarget, modelSelection, { explicit: true });
    expect(
      recoverQueuedMessageEdit({
        editTarget,
        threadTarget,
        originalText: "Original message",
        originalModelSelection,
      }),
    ).toBe(result);
    if (result === "kept") {
      expect(
        store.getComposerDraft(threadTarget)?.modelSelectionByProvider[modelSelection.instanceId],
      ).toEqual(modelSelection);
    }
  });

  it("does not overwrite a separate draft when the queued run leaves", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(threadTarget, "Separate draft");
    store.addFiles(editTarget, [file]);
    useAttachmentUploadStore.setState({
      uploadsByImageId: {
        [file.id]: { status: "ready", environmentId, attachmentId: uploadedFile.id },
      },
    });
    expect(recoverQueuedMessageEdit({ editTarget, threadTarget, originalText: "" })).toBe(
      "discarded",
    );
    expect(store.getComposerDraft(threadTarget)?.prompt).toBe("Separate draft");
    expect(store.getComposerDraft(editTarget)).toBeNull();
    expect(readAttachmentUpload(file.id)).toBeUndefined();
  });

  it.each([
    { edit: "changed text", prompt: "Edited message" },
    { edit: "only a screenshot", prompt: originalMessage.originalText },
  ])("keeps a screenshot still preparing in a queued edit with $edit", ({ prompt }) => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(editTarget, prompt);
    const preparing = { id: "image:preparing", name: "shot.png", file: image.file, hidden: false };
    addPreparingComposerImages(composerTargetKey(editTarget), [preparing]);
    expect(recoverQueuedMessageEdit(originalMessage)).toBe("kept");
    expect(store.getComposerDraft(threadTarget)?.prompt).toBe(prompt);
    expect(getPreparingComposerImages(composerTargetKey(editTarget))).toEqual([]);
    expect(getPreparingComposerImages(composerTargetKey(threadTarget))).toEqual([preparing]);
    expect(movedPreparingImageThread(preparing)).toEqual(threadTarget);
  });

  it("does not move an edit onto a thread draft holding only a preparing screenshot", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(editTarget, "Edited message");
    const preparing = { id: "image:thread", name: "shot.png", file: image.file, hidden: false };
    addPreparingComposerImages(composerTargetKey(threadTarget), [preparing]);
    expect(recoverQueuedMessageEdit(originalMessage)).toBe("discarded");
    expect(store.getComposerDraft(threadTarget)).toBeNull();
    expect(getPreparingComposerImages(composerTargetKey(threadTarget))).toEqual([preparing]);
  });
});
