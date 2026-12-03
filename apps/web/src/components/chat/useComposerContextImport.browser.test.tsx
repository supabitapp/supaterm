import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  threadContextRecord,
  toKindScopedComposerContextId,
} from "@supaterm/shared/composerContextReferences";
import { useEffect } from "react";
import {
  type ComposerContextRecord,
  ComposerContextId,
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  ThreadId,
} from "@supaterm/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render, stubGlobal } from "../../../test/render";
import { composerTargetKey, DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { formatInlineContextReference } from "../../lib/composerContextReferences";
import { rememberCopiedComposerAttachments } from "../../lib/copiedComposerAttachments";
import { toastManager } from "../ui/toast";
import { pendingDraftWork } from "./pendingDraftWork";
import {
  addPreparingComposerImages,
  cancelPreparingComposerImages,
  countPreparingComposerImages,
} from "./preparingComposerImages";
import { useComposerContextImport } from "./useComposerContextImport";

vi.mock("~/state/use-atom-query-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/use-atom-query-runner")>()),
  useAtomQueryRunner: () => async () => ({ _tag: "Success", value: { relativeUrl: "/file" } }),
}));
vi.mock("../../state/use-atom-command", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: () => () => {},
}));
vi.mock("~/state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/session")>()),
  readPreparedConnection: () => ({ httpBaseUrl: "http://localhost" }),
}));

type ImportInput = Parameters<typeof useComposerContextImport>[0];
type Importer = ReturnType<typeof useComposerContextImport>;

function Harness({ input, ready }: { input: ImportInput; ready: (value: Importer) => void }) {
  const importer = useComposerContextImport(input);
  useEffect(() => ready(importer));
  return null;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

it.each([
  { kind: "file", edit: "delete" },
  { kind: "image", edit: "delete" },
  { kind: "image", edit: "retain" },
  { kind: "file", edit: "undo" },
  { kind: "file", edit: "retain" },
  { kind: "file", edit: "switch" },
  { kind: "file", edit: "cached" },
  { kind: "file", edit: "marker" },
  { kind: "file", edit: "question" },
  { kind: "image", edit: "question" },
  { kind: "image", edit: "annotation" },
  { kind: "image", edit: "delete-annotation" },
] as const)("settles a delayed $kind import after $edit", async ({ kind, edit }) => {
  const target = DraftId.make(`clipboard-${kind}-${edit}`);
  const store = useComposerDraftStore.getState();
  using _draft = { [Symbol.dispose]: () => store.clearComposerContent(target) };
  const sourceEnvironmentId = EnvironmentId.make("clipboard-source");
  rememberCopiedComposerAttachments(
    sourceEnvironmentId,
    edit === "cached"
      ? new Map([["source-attachment", new File(["notes"], "notes.txt")]])
      : new Map(),
  );
  using _copy = {
    [Symbol.dispose]: () => rememberCopiedComposerAttachments(sourceEnvironmentId, new Map()),
  };
  if (edit === "marker") {
    store.addFiles(target, [
      {
        type: "file",
        id: "marker",
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 5,
        file: null,
      },
    ]);
  }
  using toast = vi.spyOn(toastManager, "add");
  const promptRef = { current: "" };
  const downloaded = deferred<Response>();
  const requested = deferred<void>();
  const settled = deferred<void>();
  const input = {
    environmentId: EnvironmentId.make("clipboard-target"),
    linkedEnvironments: new Map(),
    activeThread: undefined,
    activeThreadId: null,
    composerDraftTarget: target,
    attachmentDraftTarget: target,
    attachmentTargetKey: target,
    attachmentTargetKeyRef: { current: target },
    questionAttachmentTarget: edit === "question" ? target : null,
    pendingUserInputs: [],
    composerContextRecords: new Map(),
    composerImages: [],
    composerFilesRef: { current: [] },
    pendingThreadImportsRef: { current: new Map() },
    promptRef,
    addComposerFilesToDraft: (files: Parameters<typeof store.addFiles>[1]) =>
      store.addFiles(target, files, { appendReference: edit !== "question" }),
  } satisfies ImportInput & { promptRef: { current: string } };
  let importer!: Importer;
  await using _screen = await render(
    <Harness
      input={input}
      ready={(value) => {
        importer = value;
      }}
    />,
  );
  const end = pendingDraftWork.end.bind(pendingDraftWork);
  using _settled = vi.spyOn(pendingDraftWork, "end").mockImplementation((key) => {
    end(key);
    settled.resolve();
  });
  using _fetch = stubGlobal("fetch", () => {
    requested.resolve();
    return downloaded.promise;
  });
  const contextId = ComposerContextId.make(`${kind}_source`);
  const attachmentFields = {
    version: 1 as const,
    contextId,
    label: "notes.txt",
    attachmentId: "source-attachment",
    name: "notes.txt",
    mimeType: kind === "file" ? "text/plain" : "image/png",
    sizeBytes: 5,
  };
  const attachment = (
    kind === "file"
      ? { ...attachmentFields, kind: "file" as const }
      : {
          ...attachmentFields,
          kind: "image" as const,
          source: {
            kind: "snap-shot" as const,
            appName: "Finder",
            windowTitle: "Downloads",
            capturedAt: "2026-01-01T00:00:00.000Z",
            accessibleText: "Downloads",
          },
        }
  ) satisfies ComposerContextRecord;
  const annotation = {
    version: 1,
    kind: "preview-annotation",
    contextId: ComposerContextId.make("preview-annotation_source"),
    label: "Page annotation",
    annotationId: "source",
    pageUrl: "http://localhost/page",
    pageTitle: "Page",
    comment: "Check this",
    targetSummary: "Page",
    styleChanges: [],
    screenshotContextId: contextId,
  } satisfies ComposerContextRecord;
  const annotated = edit === "annotation" || edit === "delete-annotation";
  let pastedPrompt = "";
  let pastedContextId: string | undefined;
  await act(async () => {
    const remapped = importer.importContextRecords(
      annotated ? [attachment, annotation] : [attachment],
      sourceEnvironmentId,
    );
    pastedContextId = remapped.get(contextId);
    pastedPrompt = formatInlineContextReference({
      kind: annotated ? "preview-annotation" : kind,
      contextId: remapped.get(annotated ? annotation.contextId : contextId)!,
      label: annotated ? "Page annotation" : "notes.txt",
    });
    if (edit === "question") pastedPrompt = "Question answer";
    promptRef.current = pastedPrompt;
    store.setPrompt(target, pastedPrompt);
    if (edit !== "cached") await requested.promise;
  });
  if (edit !== "cached") expect(pendingDraftWork.has(target)).toBe(true);
  await act(() => {
    if (
      edit !== "annotation" &&
      edit !== "retain" &&
      edit !== "cached" &&
      edit !== "marker" &&
      edit !== "question" &&
      edit !== "switch"
    ) {
      promptRef.current = "Keep this edit";
      store.setPrompt(target, promptRef.current);
    }
    if (edit === "undo") {
      promptRef.current = pastedPrompt;
      store.setPrompt(target, pastedPrompt);
    }
    if (edit === "switch") input.attachmentTargetKeyRef.current = DraftId.make("other-draft");
  });
  await act(async () => {
    downloaded.resolve(new Response("notes", { headers: { "Content-Type": attachment.mimeType } }));
    await settled.promise;
  });
  expect(pendingDraftWork.has(target)).toBe(false);
  expect(toast).not.toHaveBeenCalled();
  const draft = store.getComposerDraft(target)!;
  expect(draft.prompt).toBe(promptRef.current);
  const attachments = kind === "file" ? draft.files : draft.images;
  if (edit === "marker") {
    expect(draft.files.map((file) => toKindScopedComposerContextId("file", file.id))).toEqual([
      pastedContextId,
    ]);
    expect(await draft.files[0]?.file?.text()).toBe("notes");
  }
  if (kind === "image" && edit === "retain")
    expect(draft.images[0]?.source).toEqual(
      attachment.kind === "image" ? attachment.source : undefined,
    );
  expect(attachments.map((file) => file.name)).toEqual(
    edit === "undo" ||
      edit === "retain" ||
      edit === "annotation" ||
      edit === "cached" ||
      edit === "marker" ||
      edit === "question"
      ? ["notes.txt"]
      : [],
  );
});

it.each(["same", "other-environment"] as const)(
  "preserves thread identity across repeated pastes: %s",
  async (variant) => {
    const otherEnvironment = variant === "other-environment";
    const target = DraftId.make(`thread-collision-${variant}`);
    const store = useComposerDraftStore.getState();
    using _draft = { [Symbol.dispose]: () => store.clearComposerContent(target) };
    const environmentId = EnvironmentId.make("thread-source");
    const otherEnvironmentId = EnvironmentId.make("other-thread-source");
    const first = threadContextRecord(
      { environmentId, threadId: ThreadId.make("same-id") },
      "First",
    );
    // A thread on a linked machine is one the agent can read, so it pastes as its own record.
    const pasted = otherEnvironment
      ? threadContextRecord(
          { environmentId: otherEnvironmentId, threadId: first.threadId },
          "Second",
        )
      : first;
    store.addReferenceContexts(target, [first], { appendReference: false });
    let importer!: Importer;
    await using _screen = await render(
      <Harness
        input={{
          environmentId,
          linkedEnvironments: new Map([[otherEnvironmentId, "Other machine"]]),
          activeThread: undefined,
          activeThreadId: null,
          composerDraftTarget: target,
          attachmentDraftTarget: target,
          attachmentTargetKey: target,
          attachmentTargetKeyRef: { current: target },
          questionAttachmentTarget: null,
          pendingUserInputs: [],
          composerContextRecords: new Map([[first.contextId, { kind: "thread", record: first }]]),
          composerImages: [],
          composerFilesRef: { current: [] },
          pendingThreadImportsRef: { current: new Map() },
          promptRef: { current: "" },
          addComposerFilesToDraft: () => ({ committedIds: [] }),
        }}
        ready={(value) => {
          importer = value;
        }}
      />,
    );
    let importedId: string | undefined;
    await act(() => {
      importedId = importer
        .importContextRecords([pasted], pasted.environmentId, target)
        .get(pasted.contextId);
    });
    const records = store.getComposerDraft(target)!.referenceContexts;
    expect(records.find((record) => record.contextId === importedId)).toMatchObject({
      environmentId: pasted.environmentId,
      threadId: pasted.threadId,
    });
    expect(records).toHaveLength(otherEnvironment ? 2 : 1);
    expect(records[0]).toEqual(first);
    await act(() => {
      const repeated = importer.importContextRecords([pasted], pasted.environmentId, target);
      expect(repeated.get(pasted.contextId)).toBe(importedId);
    });
    expect(store.getComposerDraft(target)!.referenceContexts).toHaveLength(
      otherEnvironment ? 2 : 1,
    );
  },
);

it("points a pasted terminal excerpt at the draft's own chip when the same rows are already attached", async () => {
  const thread = scopeThreadRef(
    EnvironmentId.make("clipboard-target"),
    ThreadId.make("clipboard-terminal-same-rows"),
  );
  const store = useComposerDraftStore.getState();
  using _draft = { [Symbol.dispose]: () => store.clearComposerContent(thread) };
  const selection = {
    threadId: thread.threadId,
    createdAt: "2026-01-01T00:00:00.000Z",
    terminalId: "default",
    terminalLabel: "Terminal 1",
    lineStart: 5,
    lineEnd: 7,
    text: "error: build failed",
  };
  store.addTerminalContexts(
    thread,
    [
      { ...selection, id: "earlier", text: "warning: retrying" },
      { ...selection, id: "held" },
    ],
    { appendReference: true },
  );
  const pasted = {
    version: 1 as const,
    contextId: ComposerContextId.make("terminal_pasted"),
    kind: "terminal" as const,
    label: "Terminal 1 lines 5-7",
    terminalId: selection.terminalId,
    terminalLabel: selection.terminalLabel,
    lineStart: selection.lineStart,
    lineEnd: selection.lineEnd,
    text: selection.text,
  };
  let importer!: Importer;
  await using _screen = await render(
    <Harness
      input={{
        environmentId: thread.environmentId,
        linkedEnvironments: new Map(),
        activeThread: undefined,
        activeThreadId: thread.threadId,
        composerDraftTarget: thread,
        attachmentDraftTarget: thread,
        attachmentTargetKey: composerTargetKey(thread),
        attachmentTargetKeyRef: { current: composerTargetKey(thread) },
        questionAttachmentTarget: null,
        pendingUserInputs: [],
        composerContextRecords: new Map(),
        composerImages: [],
        composerFilesRef: { current: [] },
        pendingThreadImportsRef: { current: new Map() },
        promptRef: { current: "" },
        addComposerFilesToDraft: () => ({ committedIds: [] }),
      }}
      ready={(value) => {
        importer = value;
      }}
    />,
  );
  let importedId: string | undefined;
  await act(() => {
    importedId = importer.importContextRecords([pasted], null, thread).get(pasted.contextId);
  });
  expect(importedId).toBe("terminal_held");
  expect(store.getComposerDraft(thread)!.terminalContexts.map((c) => c.id)).toEqual([
    "earlier",
    "held",
  ]);
});

it.each([
  { kind: "file", copy: "cached" },
  { kind: "image", copy: "download" },
] as const)(
  "keeps the last slot for a preparing image when a $copy copied $kind is pasted",
  async ({ kind, copy }) => {
    const target = DraftId.make(`clipboard-preparing-${kind}-${copy}`);
    const store = useComposerDraftStore.getState();
    const sourceEnvironmentId = EnvironmentId.make("clipboard-source");
    using _draft = {
      [Symbol.dispose]: () => {
        store.clearComposerContent(target);
        cancelPreparingComposerImages(target);
        rememberCopiedComposerAttachments(sourceEnvironmentId, new Map());
      },
    };
    store.addFiles(
      target,
      Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1 }, (_, index) => ({
        type: "file" as const,
        id: `held-${index}`,
        name: `file-${index}.txt`,
        mimeType: "text/plain",
        sizeBytes: 1,
        file: new File([`${index}`], `file-${index}.txt`, { type: "text/plain" }),
      })),
    );
    addPreparingComposerImages(target, [
      {
        id: "screenshot",
        name: "screenshot.png",
        file: new File(["png"], "screenshot.png", { type: "image/png" }),
        hidden: false,
      },
    ]);
    const mimeType = kind === "file" ? "text/plain" : "image/png";
    rememberCopiedComposerAttachments(
      sourceEnvironmentId,
      copy === "cached"
        ? new Map([["source-attachment", new File(["notes"], "notes.txt", { type: mimeType })]])
        : new Map(),
    );
    const downloaded = deferred<Response>();
    using _fetch = stubGlobal("fetch", () => downloaded.promise);
    using toast = vi.spyOn(toastManager, "add");
    const settled = deferred<void>();
    const end = pendingDraftWork.end.bind(pendingDraftWork);
    using _settled = vi.spyOn(pendingDraftWork, "end").mockImplementation((key) => {
      end(key);
      settled.resolve();
    });
    const promptRef = { current: "" };
    let importer!: Importer;
    await using _screen = await render(
      <Harness
        input={{
          environmentId: EnvironmentId.make("clipboard-target"),
          linkedEnvironments: new Map(),
          activeThread: undefined,
          activeThreadId: null,
          composerDraftTarget: target,
          attachmentDraftTarget: target,
          attachmentTargetKey: target,
          attachmentTargetKeyRef: { current: target },
          questionAttachmentTarget: null,
          pendingUserInputs: [],
          composerContextRecords: new Map(),
          composerImages: [],
          composerFilesRef: { current: [] },
          pendingThreadImportsRef: { current: new Map() },
          promptRef,
          addComposerFilesToDraft: (files) => store.addFiles(target, files),
        }}
        ready={(value) => {
          importer = value;
        }}
      />,
    );
    await act(async () => {
      const contextId = ComposerContextId.make(`${kind}_source`);
      const fields = {
        version: 1 as const,
        contextId,
        label: "notes.txt",
        attachmentId: "source-attachment",
        name: "notes.txt",
        mimeType,
        sizeBytes: 5,
      };
      const remapped = importer.importContextRecords(
        [kind === "file" ? { ...fields, kind } : { ...fields, kind }],
        sourceEnvironmentId,
      );
      promptRef.current = formatInlineContextReference({
        kind,
        contextId: remapped.get(contextId)!,
        label: "notes.txt",
      });
      store.setPrompt(target, promptRef.current);
      downloaded.resolve(new Response("notes", { headers: { "Content-Type": mimeType } }));
      await settled.promise;
    });
    const draft = store.getComposerDraft(target)!;
    expect(draft.files.length + draft.images.length).toBe(PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1);
    expect(countPreparingComposerImages(target)).toBe(1);
    expect(toast).toHaveBeenCalledOnce();
  },
);
