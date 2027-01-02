import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
} from "@supaterm/contracts/assistantCitations";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@supaterm/contracts/chatAttachment";
import {
  collectAssistantCitations,
  serializeAssistantCitation,
} from "@supaterm/shared/assistantCitations";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

const navigation = vi.hoisted(() => ({ opened: [] as unknown[] }));

vi.mock("@react-navigation/native", () => ({
  StackActions: { push: (name: string, params: unknown) => ({ payload: { name, params } }) },
}));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    dispatch: (action: { readonly payload: { readonly params: unknown } }) => {
      navigation.opened.push(action.payload.params);
    },
  },
  whenRootNavigationReady: (navigate: () => void) => navigate(),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
    create() {}
    write() {}
    moveSync() {}
  },
  Paths: { document: { uri: "file:///documents" } },
}));

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { beginQueuedRunEdit, queuedEditDraftKey } from "../../state/queued-run-edit";
import {
  flushComposerDrafts,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  annotateAssistantText,
  saveAssistantAnnotation,
  type AssistantAnnotation,
} from "./annotateAssistantText";

function opened() {
  expect(navigation.opened).toHaveLength(1);
  return navigation.opened[0] as AssistantAnnotation;
}

async function setup(thread: string) {
  navigation.opened.length = 0;
  await waitForComposerDraftsLoaded();
  const source = {
    environmentId: EnvironmentId.make("env-annotate"),
    threadId: ThreadId.make(thread),
    messageId: MessageId.make("message"),
  };
  return {
    source,
    threadKey: scopedThreadKey(source.environmentId, source.threadId),
    comments: (draftKey: string) =>
      collectAssistantCitations(getComposerDraftSnapshot(draftKey).text).map(
        ({ citation }) => citation.comment,
      ),
  };
}

it("puts the quote in the thread's draft when the queued edit it was opened for has ended", async () => {
  const { source, threadKey, comments } = await setup("thread-edit-ended");
  const runId = RunId.make("run-1");
  const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
    { id: runId, status: "queued" },
  ]);
  beginQueuedRunEdit(
    threadKey,
    {
      runId,
      messageId: MessageId.make("queued"),
      originalText: "original",
      existingAttachments: [],
    },
    runs,
  );
  const editKey = queuedEditDraftKey(threadKey, runId);

  annotateAssistantText({ source, draftKey: editKey, selection: { text: "replay", start: 15 } });
  appAtomRegistry.set(runs, [{ id: runId, status: "running" }]);
  expect(saveAssistantAnnotation(opened(), "Explain it")).toBeNull();

  expect(getComposerDraftSnapshot(editKey).text).toBe("");
  expect(comments(threadKey)).toEqual(["Explain it"]);
});

it("saves a chip's edited comment wherever its queued edit was recovered to, or says the quote is gone", async () => {
  const citation = (source: Awaited<ReturnType<typeof setup>>["source"]) => ({
    version: 1 as const,
    ...source,
    text: "replay",
    start: 15,
    end: 21,
    prefix: "",
    suffix: "",
  });
  const editWithChip = (threadKey: string, token: string) => {
    const runId = RunId.make("run-1");
    const runs = Atom.make<ReadonlyArray<{ readonly id: RunId; readonly status: string }> | null>([
      { id: runId, status: "queued" },
    ]);
    beginQueuedRunEdit(
      threadKey,
      {
        runId,
        messageId: MessageId.make("queued"),
        originalText: "original",
        existingAttachments: [],
      },
      runs,
    );
    const editKey = queuedEditDraftKey(threadKey, runId);
    setComposerDraftText(editKey, `${token} `);
    return { editKey, start: () => appAtomRegistry.set(runs, [{ id: runId, status: "running" }]) };
  };

  // Recovery treats a whitespace-only thread draft as empty, yet merges behind it.
  const recovered = await setup("thread-edit-recovered");
  const kept = citation(recovered.source);
  const keptToken = serializeAssistantCitation(kept);
  setComposerDraftText(recovered.threadKey, " ");
  const keptEdit = editWithChip(recovered.threadKey, keptToken);
  keptEdit.start();
  await flushComposerDrafts();
  expect(
    saveAssistantAnnotation(
      {
        kind: "edit",
        draftKey: keptEdit.editKey,
        citation: kept,
        token: { source: keptToken, start: 0, end: keptToken.length },
        threadRef: null,
      },
      "Explain it",
    ),
  ).toBeNull();
  expect(getComposerDraftSnapshot(keptEdit.editKey).text).toBe("");
  expect(recovered.comments(recovered.threadKey)).toEqual(["Explain it"]);

  const discarded = await setup("thread-edit-discarded");
  const dropped = citation(discarded.source);
  const droppedToken = serializeAssistantCitation(dropped);
  setComposerDraftText(discarded.threadKey, "other work");
  const droppedEdit = editWithChip(discarded.threadKey, droppedToken);
  droppedEdit.start();
  expect(
    saveAssistantAnnotation(
      {
        kind: "edit",
        draftKey: droppedEdit.editKey,
        citation: dropped,
        token: { source: droppedToken, start: 0, end: droppedToken.length },
        threadRef: null,
      },
      "Explain it",
    ),
  ).toMatchObject({
    title: "Quote is no longer in the draft",
    retryable: false,
  });
  expect(getComposerDraftSnapshot(discarded.threadKey).text).toBe("other work");
});

it("rejects a comment over the length limit as retryable, then saves the shortened one", async () => {
  const { source, threadKey, comments } = await setup("thread-long-comment");
  const tooLong = "a".repeat(ASSISTANT_CITATION_MAX_COMMENT_LENGTH + 1);

  annotateAssistantText({ source, draftKey: threadKey, selection: { text: "replay", start: 15 } });
  const request = opened();
  expect(saveAssistantAnnotation(request, tooLong)).toMatchObject({
    title: "Comment is too long",
    retryable: true,
  });

  expect(getComposerDraftSnapshot(threadKey).text).toBe("");
  expect(saveAssistantAnnotation(request, "Shorter")).toBeNull();
  expect(comments(threadKey)).toEqual(["Shorter"]);
});

it("checks the draft the quote would produce against the send limit", async () => {
  const { source, threadKey, comments } = await setup("thread-over-limit");
  const filler = "x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 1000);
  const selection = { text: "引".repeat(ASSISTANT_CITATION_MAX_TEXT_LENGTH), start: 0 };
  setComposerDraftText(threadKey, filler);

  annotateAssistantText({ source, draftKey: threadKey, selection });
  const request = opened();
  expect(saveAssistantAnnotation(request, "Why this part")).toMatchObject({
    title: "Message is too long",
    retryable: true,
  });

  expect(getComposerDraftSnapshot(threadKey).text).toBe(filler);

  // The quote replaces the composer's selection, so that text does not count.
  rememberComposerDraftSelection(threadKey, filler, { start: 0, end: filler.length });
  expect(saveAssistantAnnotation(request, "Why this part")).toBeNull();
  expect(comments(threadKey)).toEqual(["Why this part"]);
  expect(getComposerDraftSnapshot(threadKey).text).not.toContain("xxxx");
});
