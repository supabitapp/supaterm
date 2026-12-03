import { EnvironmentId, PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS, isMacPlatform } from "@supaterm/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  DraftId,
  hydrateImagesFromPersisted,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { dismissContextMenu, showContextMenuFallback } from "../../contextMenuFallback";
import { usePromptStashStore, writePromptStashStorageForTest } from "../../promptStashStore";
import {
  addPreparingComposerImages,
  countPreparingComposerImages,
  removePreparingComposerImages,
} from "./preparingComposerImages";
import { useComposerStash } from "./useComposerStash";
import { ToastProvider } from "../ui/toast";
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
