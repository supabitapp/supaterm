import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  pick: Promise.withResolvers<
    ReadonlyArray<{ id: string; fileUri: string; type?: "file"; name?: string; sizeBytes?: number }>
  >(),
  appended: [] as string[],
  attached: [] as string[],
  removed: [] as string[],
}));

vi.mock("./preferences", () => ({ loadResizeImageAttachments: async () => true }));
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  const environment = { capabilities: { fileAttachments: { maxUploadBytes: 10 } } };
  return { environmentServerConfigsAtom: Atom.make(new Map([["small", { environment }]])) };
});
vi.mock("./thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return { threadOutboxManager: { queuedMessagesByThreadKeyAtom: Atom.make({}) } };
});
vi.mock("../lib/composerImageFit", () => ({}));
vi.mock("../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../lib/composerImages", () => ({
  pickComposerMedia: async (input: { acceptSelection: () => boolean }) => {
    input.acceptSelection();
    return { attachments: await harness.pick.promise, error: null };
  },
  pickComposerFiles: async () => ({ files: [], error: null }),
  convertPastedImagesToAttachments: async () => [],
  createPastedTextComposerAttachment: async () => ({}),
  removePersistedComposerAttachmentFile: async (uri: string) => {
    harness.removed.push(uri);
  },
  skippedDuplicateAttachmentsMessage: () => null,
}));
vi.mock("./use-composer-drafts", () => ({
  captureComposerDraftInsertion: () => ({ text: "", start: 0, end: 0 }),
  countComposerDraftAttachmentsAfterSelection: () => 0,
  getComposerDraftSnapshot: () => ({ text: "", attachments: [] }),
  appendComposerDraftAttachments: (key: string, attachments: ReadonlyArray<{ id: string }>) => {
    harness.appended.push(key);
    harness.attached.push(...attachments.map(({ id }) => id));
    return { rejected: 0, duplicates: [] };
  },
}));

import {
  abortComposerDraftOperations,
  hasComposerAttachmentImports,
  moveComposerAttachmentImports,
} from "./composerDraftOperations";
import { useComposerAttachmentActions } from "./use-composer-attachment-actions";

let root: Root | null = null;
let latest: ReturnType<typeof useComposerAttachmentActions> | null = null;

function Probe(props: { readonly draftKey: string | null }) {
  const actions = useComposerAttachmentActions({ draftKey: props.draftKey, serverConfig: null });
  useLayoutEffect(() => {
    latest = actions;
  });
  return null;
}

function render(draftKey: string | null) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root ??= createRoot(document.createElement("div"));
  act(() => root!.render(<Probe draftKey={draftKey} />));
}

beforeEach(() => {
  harness.pick = Promise.withResolvers();
  harness.appended = [];
  harness.attached = [];
  harness.removed = [];
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  latest = null;
});

describe("useComposerAttachmentActions", () => {
  it("appends a picked file to the draft that is still open", async () => {
    render("draft-a");
    const pick = latest!.onPickDraftMedia("library");
    harness.pick.resolve([{ id: "photo", fileUri: "file:///photo.jpg" }]);
    await act(() => pick);
    expect(harness.appended).toEqual(["draft-a"]);
    expect(harness.removed).toEqual([]);
  });

  it("keeps a picker result for its own draft after the composer moves to another one", async () => {
    render("draft-a");
    const pick = latest!.onPickDraftMedia("library");
    render("draft-b");
    harness.pick.resolve([{ id: "photo", fileUri: "file:///photo.jpg" }]);
    await act(() => pick);
    expect(harness.appended).toEqual(["draft-a"]);
    expect(harness.removed).toEqual([]);
  });

  it("leaves out a picked file the draft's server no longer takes", async () => {
    render("large:thread");
    const pick = latest!.onPickDraftMedia("library");
    await vi.waitFor(() => expect(hasComposerAttachmentImports("large:thread")).toBe(true));
    moveComposerAttachmentImports("large:thread", "small:thread");
    harness.pick.resolve([
      { id: "small", fileUri: "file:///small.mp4", type: "file", name: "small.mp4", sizeBytes: 5 },
      { id: "large", fileUri: "file:///large.mp4", type: "file", name: "large.mp4", sizeBytes: 50 },
    ]);
    await act(() => pick);
    expect(harness.appended).toEqual(["small:thread"]);
    expect(harness.attached).toEqual(["small"]);
    expect(harness.removed).toEqual(["file:///large.mp4"]);
  });

  it("discards a picker result whose draft was discarded while it ran", async () => {
    render("draft-a");
    const pick = latest!.onPickDraftMedia("library");
    abortComposerDraftOperations("draft-a");
    harness.pick.resolve([{ id: "photo", fileUri: "file:///photo.jpg" }]);
    await act(() => pick);
    expect(harness.appended).toEqual([]);
    expect(harness.removed).toEqual(["file:///photo.jpg"]);
  });
});
