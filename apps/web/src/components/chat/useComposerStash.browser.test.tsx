import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { PROMPT_STASH_STORAGE_KEY } from "../../promptStashStore";
import { COMPOSER_DRAFT_STORAGE_KEY } from "../../composerDraftStore";
import { saveVoiceRecording } from "../../lib/voiceRecordingStore";
import { readVoiceRecording } from "../../lib/voiceRecordingStore";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@supaterm/contracts/chatAttachment";
import { toKindScopedComposerContextId } from "@supaterm/shared/composerContextReferences";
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
import { type QueuedMessageStashMove, useComposerStash } from "./useComposerStash";
import { ToastProvider } from "../ui/toast";

const releaseUpload = vi.hoisted(() => vi.fn());
vi.mock(import("../../lib/attachmentUploadQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  releasePersistedAttachmentUpload: releaseUpload,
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
    linkedEnvironments: new Map(),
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

it("keeps a stashed file that shares metadata with a draft file", async () => {
  const target = DraftId.make("stash-file-same-metadata");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  const environmentId = EnvironmentId.make("stash-env");
  const draftFile = {
    type: "file" as const,
    id: "draft-file",
    name: "same.log",
    mimeType: "text/plain",
    sizeBytes: 4,
    file: null,
    uploadedAttachmentId: "draft-upload",
    uploadEnvironmentId: environmentId,
  };
  const promptRef = { current: "" };
  useComposerDraftStore.getState().addFiles(target, [draftFile]);
  usePromptStashStore.getState().stashEntry({
    id: "stash-file-same-metadata",
    createdAt: "2026-12-19T00:00:00.000Z",
    prompt: "Stashed log",
    attachments: [],
    droppedImageNames: [],
    files: [
      {
        id: "stashed-file",
        name: draftFile.name,
        mimeType: draftFile.mimeType,
        sizeBytes: draftFile.sizeBytes,
        attachmentId: "stashed-upload",
        environmentId,
      },
    ],
  });
  await using screen = await render(<RestoreHarness input={queuedEditInput(target, promptRef)} />);

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => expect(usePromptStashStore.getState().entries).toEqual([]));
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.files).toEqual([
    draftFile,
    expect.objectContaining({ id: "stashed-file", uploadedAttachmentId: "stashed-upload" }),
  ]);
});

it("a full composer turns stashed recordings away without deleting what other drafts need", async () => {
  releaseUpload.mockReset();
  const target = DraftId.make("stash-files-needed-elsewhere");
  const sending = DraftId.make("stash-files-needed-by-send");
  const sent = Promise.withResolvers<void>();
  using _cleanup = {
    [Symbol.dispose]: () => {
      sent.resolve();
      useComposerDraftStore.getState().clearComposerContent(target);
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
      removeLocalStorageItem(COMPOSER_DRAFT_STORAGE_KEY);
    },
  };
  const environmentId = EnvironmentId.make("stash-env");
  const recording = new File([new Uint8Array([1, 2, 3, 4])], "recording-other-tab.wav", {
    type: "audio/wav",
  });
  const saved = { name: recording.name, sizeBytes: recording.size };
  saveVoiceRecording(recording);
  await vi.waitFor(async () => expect(await readVoiceRecording(saved)).not.toBeNull());
  const stashed = (id: string, name: string) => ({
    id,
    name,
    mimeType: recording.type,
    sizeBytes: recording.size,
    attachmentId: `${id}-upload`,
    environmentId,
  });
  const otherTabFile = stashed("other-tab", recording.name);
  const drafts = useComposerDraftStore.getState();
  drafts.addFiles(
    target,
    Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }, (_, index) => ({
      type: "file" as const,
      id: `full-${index}`,
      name: `${index}.log`,
      mimeType: "text/plain",
      sizeBytes: 4,
      file: null,
      uploadedAttachmentId: `full-${index}-upload`,
      uploadEnvironmentId: environmentId,
    })),
  );
  drafts.addFiles(sending, [
    {
      type: "file",
      id: "sending",
      name: "recording-sending.wav",
      mimeType: recording.type,
      sizeBytes: recording.size,
      file: null,
      uploadedAttachmentId: "sending-upload",
      uploadEnvironmentId: environmentId,
    },
  ]);
  drafts.clearComposerContent(sending, { keepSavedUntil: sent.promise });
  localStorage.setItem(
    COMPOSER_DRAFT_STORAGE_KEY,
    JSON.stringify({
      state: {
        draftsByThreadKey: {
          "other-tab-thread": { prompt: "", attachments: [], files: [otherTabFile] },
        },
        draftThreadsByThreadKey: {},
        logicalProjectDraftThreadKeyByLogicalProjectKey: {},
      },
      version: 9,
    }),
  );
  usePromptStashStore.getState().stashEntry({
    id: "stash-files-needed-elsewhere",
    createdAt: "2026-12-19T00:00:00.000Z",
    prompt: "",
    attachments: [],
    droppedImageNames: [],
    files: [
      otherTabFile,
      stashed("sending", "recording-sending.wav"),
      stashed("unneeded", "recording-unneeded.wav"),
    ],
  });
  await using screen = await render(
    <RestoreHarness input={queuedEditInput(target, { current: "" })} />,
  );

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => expect(usePromptStashStore.getState().entries).toEqual([]));
  expect(releaseUpload.mock.calls.map(([upload]) => upload.attachmentId)).toEqual([
    "unneeded-upload",
  ]);
  expect(await readVoiceRecording(saved)).not.toBeNull();
});

it("keeps a stashed thread mention from an unlinked environment in the stash", async () => {
  const target = DraftId.make("stash-restore-foreign-thread");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => writePromptStashStorageForTest(""),
  };
  const foreignThread = {
    version: 1 as const,
    kind: "thread" as const,
    contextId: toKindScopedComposerContextId("thread", "foreign"),
    label: "Foreign thread",
    title: "Foreign thread",
    environmentId: EnvironmentId.make("other-env"),
    threadId: ThreadId.make("foreign-thread"),
  };
  const promptRef = { current: "Compare with the other thread" };
  const importContextRecords = vi.fn(() => new Map());
  await using screen = await render(
    <ToastProvider timeout={0}>
      <RestoreHarness
        input={stashInput(target, promptRef, {
          composerReferenceContexts: [foreignThread],
          importContextRecords,
        })}
      />
    </ToastProvider>,
  );

  await act(pressStashShortcut);
  await vi.waitFor(() => expect(promptRef.current).toBe(""));

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => {
    expect(document.body.textContent).toContain(
      "Stashed thread mentions belong to another environment",
    );
  });
  expect(usePromptStashStore.getState().entries.map((stashed) => stashed.prompt)).toEqual([
    "Compare with the other thread",
  ]);
  expect(promptRef.current).toBe("");
  expect(importContextRecords).not.toHaveBeenCalled();
});
