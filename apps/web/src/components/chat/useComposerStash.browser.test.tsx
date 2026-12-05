import {
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  RuntimeRequestId,
} from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS, isMacPlatform } from "@supaterm/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  DraftId,
  hydrateImagesFromPersisted,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { dismissContextMenu, showContextMenuFallback } from "../../contextMenuFallback";
import { useAttachmentUploadStore } from "../../lib/attachmentUploadQueue";
import {
  MAX_STASH_ENTRIES,
  usePromptStashStore,
  writePromptStashStorageForTest,
} from "../../promptStashStore";
import {
  addPreparingComposerImages,
  countPreparingComposerImages,
  removePreparingComposerImages,
} from "./preparingComposerImages";
import { type QueuedMessageStashMove, useComposerStash } from "./useComposerStash";
import { ToastProvider, toastManager } from "../ui/toast";
import { fileContextReference } from "../../lib/composerContextRecords";
import {
  collectInlineContextIds,
  formatInlineContextReference,
} from "../../lib/composerContextReferences";

vi.mock(import("../../lib/attachmentUploadQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  verifyStashedAttachmentUpload: async ({ attachmentId }: { attachmentId: string }) =>
    attachmentId.startsWith("expired-")
      ? { status: "missing" as const }
      : { status: "verified" as const },
}));

type StashInput = Parameters<typeof useComposerStash>[0];

function Harness({ input }: { input: StashInput }) {
  useComposerStash(input);
  return null;
}

function pressStashShortcut() {
  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
  );
}

function RestoreHarness({ input }: { input: StashInput }) {
  const { restoreStashEntryStable, stashQueue } = useComposerStash(input);
  return (
    <button type="button" onClick={() => void restoreStashEntryStable(stashQueue[0]!)}>
      Restore
    </button>
  );
}

function stashInput(
  target: DraftId,
  promptRef: { current: string },
  overrides: Partial<StashInput> = {},
): StashInput {
  const environmentId = EnvironmentId.make("stash-env");
  return {
    environmentId,
    composerDraftTarget: target,
    attachmentDraftTarget: target,
    composerDraft: {
      prompt: promptRef.current,
      images: [],
      files: [],
      nonPersistedImageIds: [],
      persistedAttachments: [],
      terminalContexts: [],
      previewAnnotations: [],
      reviewComments: [],
      referenceContexts: [],
      replyTo: null,
      modelSelectionByProvider: {},
      activeProvider: null,
      runtimeMode: null,
      interactionMode: null,
    },
    promptRef,
    composerImagesRef: { current: [] },
    composerFilesRef: { current: [] },
    composerTerminalContextsRef: { current: [] },
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    terminalOpen: false,
    isPaneInputOwner: () => true,
    routeKind: "draft",
    projectSelectionRequired: false,
    isRevertingCheckpoint: false,
    isEditingQueuedMessage: false,
    pendingUserInputs: [],
    activePendingProgress: null,
    canQueueMessage: false,
    canQueueSelectedProvider: false,
    isSendBusy: false,
    sendDisabledReason: null,
    prompt: promptRef.current,
    composerMenuOpen: false,
    isComposerModelPickerOpen: false,
    isComposerCollapsedMobile: false,
    composerPreviewAnnotations: [],
    composerReviewComments: [],
    composerReferenceContexts: [],
    attachmentTargetKeyRef: { current: target },
    composerDraftTargetKeyRef: { current: target },
    composerEditorRef: { current: null },
    isRevertingCheckpointRef: { current: false },
    pendingThreadImportsRef: { current: new Map() },
    setComposerCursor: vi.fn(),
    setComposerTrigger: vi.fn(),
    importContextRecords: () => new Map(),
    expandMobileComposer: vi.fn(),
    submitComposer: () => null,
    ...overrides,
  };
}

it("keeps the draft when stashing while a pasted image is still compressing", async () => {
  const target = DraftId.make("stash-preparing-image");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  addPreparingComposerImages(target, [
    {
      id: "pasted",
      name: "shot.png",
      file: new File(["png"], "shot.png", { type: "image/png" }),
      hidden: false,
    },
  ]);
  using _preparing = {
    [Symbol.dispose]: () => removePreparingComposerImages(target, new Set(["pasted"])),
  };
  const promptRef = { current: "Describe this screenshot" };
  const input = stashInput(target, promptRef);
  await using _screen = await render(<Harness input={input} />);

  await act(pressStashShortcut);

  expect(usePromptStashStore.getState().entries).toEqual([]);
  expect(promptRef.current).toBe("Describe this screenshot");
  expect(countPreparingComposerImages(target)).toBe(1);
});

function queuedEditInput(
  target: DraftId,
  promptRef: { current: string },
  editingQueuedMessage: NonNullable<StashInput["editingQueuedMessage"]>,
): StashInput {
  return stashInput(target, promptRef, { isEditingQueuedMessage: true, editingQueuedMessage });
}

it("moves an edited queued message to the stash and ends the edit", async () => {
  const target = DraftId.make("stash-queued-edit");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const promptRef = { current: "Queued follow-up, edited" };
  const onMovedToStash = vi.fn(async (move: QueuedMessageStashMove) => {
    move.clearComposer();
    return true;
  });
  await using _screen = await render(
    <Harness
      input={queuedEditInput(target, promptRef, { canMoveToStash: true, onMovedToStash })}
    />,
  );

  await act(pressStashShortcut);

  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([
      "Queued follow-up, edited",
    ]);
  });
  await vi.waitFor(() => expect(promptRef.current).toBe(""));
  expect(onMovedToStash).toHaveBeenCalledTimes(1);
});

it("leaves the thread on screen alone when a queued edit's cancel settles after switching", async () => {
  const target = DraftId.make("stash-queued-edit-switched");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  useComposerDraftStore.getState().setPrompt(target, "Queued follow-up, edited");
  const promptRef = { current: "Queued follow-up, edited" };
  const composerDraftTargetKeyRef = { current: String(target) };
  const onMovedToStash = vi.fn(async (move: QueuedMessageStashMove) => {
    composerDraftTargetKeyRef.current = "stash-queued-edit-other";
    promptRef.current = "Another thread's draft";
    move.clearComposer();
    return true;
  });
  await using _screen = await render(
    <Harness
      input={{
        ...queuedEditInput(target, promptRef, { canMoveToStash: true, onMovedToStash }),
        composerDraftTargetKeyRef,
      }}
    />,
  );

  await act(pressStashShortcut);

  await vi.waitFor(() => expect(onMovedToStash).toHaveBeenCalledTimes(1));
  expect(promptRef.current).toBe("Another thread's draft");
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.prompt ?? "").toBe("");
});

it("leaves an edited queued message alone when the stash cannot hold all of it", async () => {
  const target = DraftId.make("stash-queued-edit-attachments");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const promptRef = { current: "Queued follow-up with a screenshot" };
  const onMovedToStash = vi.fn(async (move: QueuedMessageStashMove) => {
    move.clearComposer();
    return true;
  });
  await using _screen = await render(
    <Harness
      input={queuedEditInput(target, promptRef, { canMoveToStash: false, onMovedToStash })}
    />,
  );

  await act(pressStashShortcut);

  expect(usePromptStashStore.getState().entries).toEqual([]);
  expect(onMovedToStash).not.toHaveBeenCalled();
  expect(promptRef.current).toBe("Queued follow-up with a screenshot");
});

it("leaves an edited queued message queued when the stash is full", async () => {
  const target = DraftId.make("stash-queued-edit-full");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  for (let index = 0; index < MAX_STASH_ENTRIES; index++) {
    usePromptStashStore.getState().stashEntry({
      id: `full-${index}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      prompt: `Stashed ${index}`,
      attachments: [],
      droppedImageNames: [],
      unreadableImageNames: [],
      pendingImageCount: 0,
    });
  }
  const promptRef = { current: "Queued follow-up, edited" };
  const onMovedToStash = vi.fn(async () => true);
  await using _screen = await render(
    <Harness
      input={queuedEditInput(target, promptRef, { canMoveToStash: true, onMovedToStash })}
    />,
  );

  await act(pressStashShortcut);

  expect(onMovedToStash).not.toHaveBeenCalled();
  expect(promptRef.current).toBe("Queued follow-up, edited");
});

it("reports a failed file upload instead of asking to wait when stashing", async () => {
  const target = DraftId.make("stash-failed-upload");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  const environmentId = EnvironmentId.make("stash-env");
  const file = {
    id: "stash-failed-file",
    type: "file" as const,
    name: "notes.txt",
    mimeType: "text/plain",
    sizeBytes: 5,
    file: new File(["notes"], "notes.txt", { type: "text/plain" }),
  };
  const uploadingFile = { ...file, id: "stash-uploading-file" };
  const previousUploads = useAttachmentUploadStore.getState().uploadsByImageId;
  using _uploads = {
    [Symbol.dispose]: () =>
      useAttachmentUploadStore.setState({ uploadsByImageId: previousUploads }),
  };
  useAttachmentUploadStore.setState({
    uploadsByImageId: {
      [uploadingFile.id]: { status: "uploading", environmentId, progress: 0 },
      [file.id]: { status: "failed", environmentId, reason: "Upload failed" },
    },
  });
  const promptRef = { current: "Summarize these notes" };
  const input = stashInput(target, promptRef, {
    composerFilesRef: { current: [uploadingFile, file] },
  });
  await using _screen = await render(<Harness input={input} />);
  using toast = vi.spyOn(toastManager, "add").mockImplementation(() => "stash-toast");

  await act(pressStashShortcut);

  expect(toast).toHaveBeenCalledWith({
    type: "error",
    title: "Retry or remove failed file uploads before stashing this prompt",
  });
  expect(usePromptStashStore.getState().entries).toEqual([]);
  expect(promptRef.current).toBe("Summarize these notes");
});

it("restores a stashed code fragment with its first-line indentation", async () => {
  const target = DraftId.make("stash-leading-indent");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const original = '    if ready:\n        print("go")';
  const promptRef = { current: original };
  await using _screen = await render(<Harness input={stashInput(target, promptRef)} />);

  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([original]);
  });
  expect(promptRef.current).toBe("");

  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  expect(promptRef.current).toBe(original);
});

it.each(["dialog-popup", "sheet-popup", "context-menu", null] as const)(
  "stashes on Mod+S only when no dialog, sheet or context menu covers the composer: %s",
  async (layer) => {
    const target = DraftId.make(`stash-open-layer-${layer}`);
    using _draft = {
      [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
    };
    using _stash = {
      [Symbol.dispose]: () => writePromptStashStorageForTest(""),
    };
    using _contextMenu = { [Symbol.dispose]: () => dismissContextMenu(false) };
    const promptRef = { current: "Keep me" };
    await using _screen = await render(
      <>
        <Harness input={stashInput(target, promptRef)} />
        {layer === "dialog-popup" || layer === "sheet-popup" ? (
          <div role="dialog" data-slot={layer} data-open="" />
        ) : null}
      </>,
    );
    if (layer === "context-menu") void showContextMenuFallback([{ id: "close", label: "Close" }]);

    const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
    const event = new KeyboardEvent("keydown", {
      key: "s",
      ...mod,
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      window.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual(
        layer === null ? ["Keep me"] : [],
      ),
    );
  },
);

it("leaves the composer draft alone on Mod+S while a file editor outside the composer has focus", async () => {
  const target = DraftId.make("stash-outside-editor");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const promptRef = { current: "Draft in composer" };
  await using screen = await render(<Harness input={stashInput(target, promptRef)} />);
  // The file editor is a contenteditable inside a shadow root, so its key events target the host.
  const host = document.createElement("diffs-container");
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  host.attachShadow({ mode: "open" }).append(editor);
  screen.container.append(host);
  editor.focus();

  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const pressModS = (target: EventTarget) => {
    const event = new KeyboardEvent("keydown", {
      key: "s",
      ...mod,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    target.dispatchEvent(event);
    return event;
  };
  let event: KeyboardEvent | undefined;
  await act(() => {
    event = pressModS(editor);
  });
  expect(event?.defaultPrevented).toBe(true);
  expect(usePromptStashStore.getState().entries).toEqual([]);

  await act(() => {
    pressModS(window);
  });
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([
      "Draft in composer",
    ]);
  });
});

it("keeps a stashed prompt in the stash and preserves the thread draft while a question is open", async () => {
  const target = DraftId.make("stash-restore-during-question");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  useComposerDraftStore.getState().setPrompt(target, "Unsent draft before question");
  usePromptStashStore.getState().stashEntry({
    id: "stash-plain-during-question",
    createdAt: "2026-01-01T00:00:00.000Z",
    prompt: "Follow up after the question",
    attachments: [],
    droppedImageNames: [],
  });
  const promptRef = { current: "" };
  const input = stashInput(target, promptRef, {
    pendingUserInputs: [
      {
        requestId: RuntimeRequestId.make("request-stash-question"),
        createdAt: "2026-01-01T00:00:00.000Z",
        questions: [
          {
            id: "scope",
            header: "Scope",
            question: "Which file should change?",
            options: [{ label: "Strict", description: "Strict schema" }],
            multiSelect: false,
          },
        ],
        responseCapability: "live",
        dismissible: false,
      },
    ],
  });
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness input={input} />
    </ToastProvider>,
  );

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => {
    expect(document.body.textContent).toContain(
      "Restore this prompt after the agent's question is answered.",
    );
  });
  expect(usePromptStashStore.getState().entries.map((stashed) => stashed.prompt)).toEqual([
    "Follow up after the question",
  ]);
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.prompt).toBe(
    "Unsent draft before question",
  );
  expect(promptRef.current).toBe("");
});

it("keeps a stashed prompt in the stash until its images finish saving", async () => {
  const target = DraftId.make("stash-restore-while-saving");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const [screenshot] = hydrateImagesFromPersisted([
    {
      id: "stashed-screenshot",
      name: "screenshot.png",
      mimeType: "image/png",
      sizeBytes: 68,
      dataUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    },
  ]);
  const read = FileReader.prototype.readAsDataURL;
  const held = Promise.withResolvers<() => void>();
  FileReader.prototype.readAsDataURL = function (blob) {
    FileReader.prototype.readAsDataURL = read;
    held.resolve(() => read.call(this, blob));
  };
  using _reader = {
    [Symbol.dispose]: () => {
      FileReader.prototype.readAsDataURL = read;
    },
  };
  const promptRef = { current: "Look at this screenshot" };
  const composerImagesRef = { current: [screenshot!] };
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness input={stashInput(target, promptRef, { composerImagesRef })} />
    </ToastProvider>,
  );

  await act(pressStashShortcut);
  const finishReading = await held.promise;
  expect(promptRef.current).toBe("");
  composerImagesRef.current = [];

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  expect(usePromptStashStore.getState().entries.map((stashed) => stashed.prompt)).toEqual([
    "Look at this screenshot",
  ]);
  expect(promptRef.current).toBe("");
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("Restore this prompt once its images are saved.");
  });

  finishReading();
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries[0]?.attachments.map((image) => image.id)).toEqual(
      ["stashed-screenshot"],
    );
  });
  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  expect(promptRef.current).toBe("Look at this screenshot");
  expect(
    useComposerDraftStore
      .getState()
      .getComposerDraft(target)
      ?.images.map((image) => image.id),
  ).toEqual(["stashed-screenshot"]);
});

it("keeps the stash entry when Mod+S is pressed on an image-only draft that is still compressing", async () => {
  const target = DraftId.make("stash-preparing-image-only");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const promptRef = { current: "saved" };
  await using _screen = await render(<Harness input={stashInput(target, promptRef)} />);
  await act(pressStashShortcut);
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual(["saved"]);
  });
  expect(promptRef.current).toBe("");

  addPreparingComposerImages(target, [
    {
      id: "pasted",
      name: "shot.png",
      file: new File(["png"], "shot.png", { type: "image/png" }),
      hidden: false,
    },
  ]);
  using _preparing = {
    [Symbol.dispose]: () => removePreparingComposerImages(target, new Set(["pasted"])),
  };
  await act(pressStashShortcut);

  expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual(["saved"]);
  expect(promptRef.current).toBe("");
  expect(countPreparingComposerImages(target)).toBe(1);
});

const fileCases = [
  { state: "attached", expired: false },
  { state: "waiting to be reattached", expired: true },
];

it.each(fileCases)("leaves no dead chip when the file is $state", async ({ expired }) => {
  const target = DraftId.make("stash-restore-duplicate-file");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const environmentId = EnvironmentId.make("stash-env");
  const held = {
    type: "file" as const,
    id: "held-report",
    name: "report.pdf",
    mimeType: "application/pdf",
    sizeBytes: 4,
    file: expired ? null : new File(["%PDF"], "report.pdf", { type: "application/pdf" }),
  };
  useComposerDraftStore.getState().addFiles(target, [held], { appendReference: true });
  usePromptStashStore.getState().stashEntry({
    id: "stash-with-duplicate-file",
    createdAt: "2026-01-01T00:00:00.000Z",
    prompt: `Summarise ${formatInlineContextReference(
      fileContextReference({ ...held, id: "stashed-report", file: null }),
    )} please`,
    attachments: [],
    files: [
      {
        id: "stashed-report",
        name: "report.pdf",
        mimeType: "application/pdf",
        sizeBytes: 4,
        attachmentId: expired ? "expired-report" : "uploaded-report",
        environmentId,
      },
    ],
    droppedImageNames: [],
  });
  const promptRef = { current: useComposerDraftStore.getState().getComposerDraft(target)!.prompt };
  const input = stashInput(target, promptRef);
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness input={input} />
    </ToastProvider>,
  );

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  const draft = useComposerDraftStore.getState().getComposerDraft(target)!;
  const chipIds = collectInlineContextIds(draft.prompt);
  const fileIds = new Set(draft.files.map((file) => `file_${file.id}`));
  expect(chipIds.filter((id) => !fileIds.has(id))).toEqual([]);
});

const attachmentLimitCases = [
  { state: "attached images", preparing: 0, staleRefs: false },
  {
    state: "a just-finished paste the composer has yet to see and one still preparing",
    preparing: 1,
    staleRefs: true,
  },
];

it.each(attachmentLimitCases)(
  "restores the prompt without a broken image chip when $state fill the attachment limit",
  async ({ preparing, staleRefs }) => {
    const target = DraftId.make("stash-restore-overflow-image");
    const store = useComposerDraftStore.getState();
    using _draft = {
      [Symbol.dispose]: () => store.clearComposerContent(target),
    };
    using _stash = {
      [Symbol.dispose]: () => writePromptStashStorageForTest(""),
    };
    const image = {
      id: "stashed-screenshot",
      name: "screenshot.png",
      mimeType: "image/png",
      sizeBytes: 68,
      dataUrl:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    };
    store.addImages(
      target,
      hydrateImagesFromPersisted(
        Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - preparing }, (_, index) => ({
          ...image,
          id: `held-image-${index}`,
          name: `held-image-${index}.png`,
        })),
      ),
    );
    const preparingIds = new Set(
      Array.from({ length: preparing }, (_, index) => `pasted-${index}`),
    );
    addPreparingComposerImages(
      target,
      [...preparingIds].map((id) => ({
        id,
        name: `${id}.png`,
        file: new File(["png"], `${id}.png`, { type: "image/png" }),
        hidden: false,
      })),
    );
    using _preparing = {
      [Symbol.dispose]: () => removePreparingComposerImages(target, preparingIds),
    };
    usePromptStashStore.getState().stashEntry({
      id: "stash-with-overflow-image",
      createdAt: "2026-01-01T00:00:00.000Z",
      prompt: `Review ${formatInlineContextReference({
        kind: "image",
        contextId: `image_${image.id}`,
        label: image.name,
      })} please`,
      attachments: [image],
      droppedImageNames: [],
    });
    const images = store.getComposerDraft(target)!.images;
    const input = stashInput(
      target,
      { current: "" },
      { composerImagesRef: { current: staleRefs ? images.slice(0, -1) : images } },
    );
    await using screen = await render(
      <ToastProvider timeout={0}>
        <RestoreHarness input={input} />
      </ToastProvider>,
    );

    await act(() => {
      screen.container.querySelector("button")!.click();
    });
    await vi.waitFor(() => {
      expect(usePromptStashStore.getState().entries).toEqual([]);
    });
    const draft = store.getComposerDraft(target)!;
    expect(draft.images).toHaveLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS - preparing);
    expect(collectInlineContextIds(draft.prompt)).toEqual([]);
    expect(draft.prompt).toBe("Review please");
  },
);

it("restores a unique stashed image after a duplicate one at the attachment limit", async () => {
  const target = DraftId.make("stash-restore-duplicate-image-at-limit");
  const store = useComposerDraftStore.getState();
  using _draft = {
    [Symbol.dispose]: () => store.clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const image = {
    id: "stashed-screenshot",
    name: "screenshot.png",
    mimeType: "image/png",
    sizeBytes: 68,
    dataUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  };
  const heldCount = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 2;
  store.addImages(
    target,
    hydrateImagesFromPersisted(
      Array.from({ length: heldCount }, (_, index) => ({
        ...image,
        id: `held-image-${index}`,
        name: `held-image-${index}.png`,
      })),
    ),
  );
  const images = [
    image,
    { ...image, id: "duplicate-screenshot" },
    { ...image, id: "another-screenshot", name: "another.png" },
  ];
  usePromptStashStore.getState().stashEntry({
    id: "stash-with-duplicate-image",
    createdAt: "2026-01-01T00:00:00.000Z",
    prompt: `Review ${images
      .map((attachment) =>
        formatInlineContextReference({
          kind: "image",
          contextId: `image_${attachment.id}`,
          label: attachment.name,
        }),
      )
      .join(" ")} please`,
    attachments: images,
    droppedImageNames: [],
  });
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness input={stashInput(target, { current: "" })} />
    </ToastProvider>,
  );

  await act(() => {
    screen.container.querySelector("button")!.click();
  });
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  const draft = store.getComposerDraft(target)!;
  expect(draft.images.slice(heldCount).map(({ id }) => id)).toEqual([
    "stashed-screenshot",
    "another-screenshot",
  ]);
  expect(collectInlineContextIds(draft.prompt)).toEqual([
    "image_stashed-screenshot",
    "image_another-screenshot",
  ]);
});

it("leaves a preparing image its attachment slot when restoring a stashed file", async () => {
  const target = DraftId.make("stash-restore-file-beside-preparing-image");
  const store = useComposerDraftStore.getState();
  using _draft = {
    [Symbol.dispose]: () => store.clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  store.addImages(
    target,
    hydrateImagesFromPersisted(
      Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1 }, (_, index) => ({
        id: `held-image-${index}`,
        name: `held-image-${index}.png`,
        mimeType: "image/png",
        sizeBytes: 68,
        dataUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      })),
    ),
  );
  addPreparingComposerImages(target, [
    {
      id: "pasted",
      name: "shot.png",
      file: new File(["png"], "shot.png", { type: "image/png" }),
      hidden: false,
    },
  ]);
  using _preparing = {
    [Symbol.dispose]: () => removePreparingComposerImages(target, new Set(["pasted"])),
  };
  const environmentId = EnvironmentId.make("stash-env");
  usePromptStashStore.getState().stashEntry({
    id: "stash-with-file",
    createdAt: "2026-01-01T00:00:00.000Z",
    prompt: "Summarise",
    attachments: [],
    files: [
      {
        id: "stashed-report",
        name: "report.pdf",
        mimeType: "application/pdf",
        sizeBytes: 4,
        attachmentId: "uploaded-report",
        environmentId,
      },
    ],
    droppedImageNames: [],
  });
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness input={stashInput(target, { current: "" })} />
    </ToastProvider>,
  );

  await act(() => {
    screen.container.querySelector("button")!.click();
  });
  await vi.waitFor(() => {
    expect(usePromptStashStore.getState().entries).toEqual([]);
  });
  expect(store.getComposerDraft(target)!.files).toEqual([]);
});
