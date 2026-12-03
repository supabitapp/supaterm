import { EnvironmentId } from "@supaterm/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS, isMacPlatform } from "@supaterm/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { dismissContextMenu, showContextMenuFallback } from "../../contextMenuFallback";
import { usePromptStashStore, writePromptStashStorageForTest } from "../../promptStashStore";
import {
  addPreparingComposerImages,
  countPreparingComposerImages,
  removePreparingComposerImages,
} from "./preparingComposerImages";
import { useComposerStash } from "./useComposerStash";

type StashInput = Parameters<typeof useComposerStash>[0];

function Harness({ input }: { input: StashInput }) {
  useComposerStash(input);
  return null;
}

function stashInput(target: DraftId, promptRef: { current: string }) {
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
  } satisfies StashInput;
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

  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
    );
  });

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
