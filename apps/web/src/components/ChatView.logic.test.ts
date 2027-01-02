import { responseContextRecord } from "../lib/composerContextRecords";
import { formatInlineContextReference } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { responseContextReference } from "../lib/composerContextRecords";
import { deriveRevertTurnCountByUserMessageId } from "../session-logic";
import { findRevertCheckpoint } from "@supaterm/client-runtime/state/thread-checkpoints";
import { rewindFileRestore } from "@supaterm/client-runtime/state/thread-repositories";
import { rewindToMessage } from "./chat/chatViewSend";
import * as session from "../state/session";
import {
  attachmentContextRecord,
  referenceContextReference,
  previewAnnotationContextRecord,
  previewAnnotationContextReference,
  previewAnnotationFromRecord,
  reviewCommentContextRecord,
  terminalContextRecord,
} from "../lib/composerContextRecords";
import {
  modelContextRecord,
  threadContextRecord,
} from "@supaterm/shared/composerContextReferences";
import {
  deriveAvailableRevertTurnCounts,
  hasThreadStartCheckpoint,
  planComposerTurn,
  deriveComposerSendTitle,
  snapshotComposerSend,
  resolveProactiveSubagentsOfferRevision,
  resolveProactiveTurnDiffRevision,
} from "./ChatView.logic";
import {
  deriveProactiveSubagentsKey,
  reconcileProjectedSubagent,
} from "./chat/threadSubagentsPanel.logic";
import {
  NodeId,
  TurnItemId,
  CheckpointId,
  CheckpointScopeId,
  ContextHandoffId,
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
  RunId,
} from "@supaterm/contracts/baseSchemas";
import { ChatAttachmentId } from "@supaterm/contracts/chatAttachment";
import { ComposerContextId } from "@supaterm/contracts/composerContext";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import * as DateTime from "effect/DateTime";
import { resolveThreadErrorBanner } from "./ChatView.logic";
import { deriveProviderInstanceEntries, NO_PROVIDER_MODEL_SELECTION } from "../providerInstances";
import { ensureInlineContextReferences } from "@supaterm/client-runtime/composer-editor/inline-context-references";
import { terminalContextReference } from "../lib/composerContextRecords";
import * as Option from "effect/Option";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails } from "../state/threads";

import type { Thread } from "../types";
import { useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture, makeThreadProjectionFixture } from "../test-fixtures";
import {
  getAntigravitySendBlockReason,
  resolveComposerProviderSelection,
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resetHeldThreadTimeline,
  resolveThreadSwitchTimeline,
  deriveComposerSendState,
  deriveLockedProvider,
  shouldRequireWorktreeBaseBranch,
  waitForRevertedMessage,
} from "./ChatView.logic";

const environmentId = EnvironmentId.make("environment-local");
const projectId = ProjectId.make("project-1");
const threadId = ThreadId.make("thread-1");
const now = "2026-03-29T00:00:00.000Z";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return makeThreadFixture({
    id: threadId,
    environmentId,
    projectId,
    title: "Thread",
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
    runtimeMode: "full-access",
    runtime: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    doneOverride: null,
    doneAt: null,
    deletedAt: null,
    latestRun: null,
    branch: null,
    worktreePath: null,
    ...overrides,
  });
}

const readySession = {
  status: "completed" as const,
  providerName: "codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-03-29T00:00:10.000Z",
};

describe("deriveComposerSendState", () => {
  it("treats expired terminal pills as non-sendable content", () => {
    const state = deriveComposerSendState({
      prompt: "[Terminal 1](supaterm-context://v1/terminal/ctx-expired)",
      imageCount: 0,
      terminalContexts: [
        {
          id: "ctx-expired",
          threadId,
          terminalId: "default",
          terminalLabel: "Terminal 1",
          lineStart: 4,
          lineEnd: 4,
          text: "",
          createdAt: now,
        },
      ],
    });

    expect(state.trimmedPrompt).toBe("");
    expect(state.sendableTerminalContexts).toEqual([]);
    expect(state.expiredTerminalContextCount).toBe(1);
    expect(state.hasSendableContent).toBe(false);
  });
});

describe("shouldRequireWorktreeBaseBranch", () => {
  const base = {
    shouldCreateWorktree: true,
    activeThreadBranch: null,
    refsSettled: true,
    environmentUnavailable: false,
  };

  it("lets the outbox resolve a base while refs are still loading", () => {
    expect(shouldRequireWorktreeBaseBranch({ ...base, refsSettled: false })).toBe(false);
  });

  it("blocks a connected send after refs settle without a usable base", () => {
    expect(shouldRequireWorktreeBaseBranch(base)).toBe(true);
  });

  it("does not block an explicit branch or an unavailable environment", () => {
    expect(shouldRequireWorktreeBaseBranch({ ...base, activeThreadBranch: "main" })).toBe(false);
    expect(shouldRequireWorktreeBaseBranch({ ...base, environmentUnavailable: true })).toBe(false);
  });
});

describe("resolveThreadSwitchTimeline", () => {
  afterEach(() => {
    resetHeldThreadTimeline();
  });

  const held = { threadKey: "env-1:thread-a", entries: ["a1", "a2"] };

  it("paints a remembered destination instead of the last-viewed thread", () => {
    rememberReadyThreadTimeline(held);
    rememberReadyThreadTimeline({ threadKey: "env-1:thread-b", entries: ["b1", "b2"] });
    expect(peekRememberedThreadTimeline<string[]>("env-1:thread-a")).toEqual(["a1", "a2"]);
    expect(
      resolveThreadSwitchTimeline({
        loading: true,
        activeThreadKey: "env-1:thread-a",
        nextEntries: [],
      }),
    ).toEqual(["a1", "a2"]);
  });
});

describe("resolveComposerProviderSelection", () => {
  const catalogModels: ServerProvider["models"] = [
    { slug: "gemini-pro", name: "Gemini Pro", isCustom: false, capabilities: null },
  ];

  function entry(driver: string, instanceId = driver, overrides: Partial<ServerProvider> = {}) {
    return deriveProviderInstanceEntries([
      {
        driver: ProviderDriverKind.make(driver),
        instanceId: ProviderInstanceId.make(instanceId),
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: now,
        models: [],
        slashCommands: [],
        skills: [],
        ...overrides,
      },
    ])[0]!;
  }

  function importedThread(instanceId: ProviderInstanceId) {
    return makeThread({
      modelSelection: { instanceId, model: "default" },
      itemCount: 1,
    });
  }

  it.each([true, false])(
    "follows provider selections only when the started thread supports handoff (%s)",
    (supportsProviderSwitchingViaHandoff) => {
      const original = entry("codex", "codex_work");
      const other = entry("claudeAgent", "claude_work");
      const entries = [original, other];
      const thread = makeThread({
        modelSelection: { instanceId: original.instanceId, model: "default" },
        runtime: {
          ...readySession,
          providerName: original.driverKind,
          providerInstanceId: original.instanceId,
        },
      });

      for (const selected of [other, original]) {
        const lockedProvider = deriveLockedProvider({
          thread,
          selectedProvider: selected.instanceId,
          threadProvider: original.instanceId,
          providers: entries.map((entry) => entry.snapshot),
          supportsProviderSwitchingViaHandoff,
        });
        const { selectedProviderEntry } = resolveComposerProviderSelection({
          entries,
          candidateInstanceIds: [selected.instanceId, thread.runtime?.providerInstanceId],
          lockedProvider,
          lockedInstanceId: thread.runtime?.providerInstanceId,
        });
        const expected = supportsProviderSwitchingViaHandoff ? selected : original;

        expect(selectedProviderEntry?.instanceId).toBe(expected.instanceId);
      }
    },
  );

  it.each([["claudeAgent", "claude_work"]])(
    "keeps imported %s history selectable through its custom instance",
    (driver, instanceId) => {
      const importedEntry = entry(driver, instanceId);
      const entries = [entry(driver === "codex" ? "claudeAgent" : "codex"), importedEntry];
      const thread = importedThread(importedEntry.instanceId);
      const lockedProvider = deriveLockedProvider({
        thread,
        selectedProvider: entries[0]!.instanceId,
        threadProvider: thread.modelSelection.instanceId,
        providers: entries.map((entry) => entry.snapshot),
      });

      expect(thread.runtime).toBeNull();
      expect(lockedProvider).toBe(driver);
      expect(
        resolveComposerProviderSelection({
          entries,
          candidateInstanceIds: [thread.modelSelection.instanceId],
          lockedProvider,
          lockedInstanceId: thread.modelSelection.instanceId,
        }).selectedProviderEntry?.instanceId,
      ).toBe(importedEntry.instanceId);
    },
  );

  it("keeps the session driver authoritative over instance and draft selections", () => {
    const selected = entry("claudeAgent", "claude_work");
    const sessionEntry = entry("ollama", "local_models");
    const thread = importedThread(selected.instanceId);

    expect(
      deriveLockedProvider({
        thread: {
          ...thread,
          runtime: {
            ...readySession,
            providerName: sessionEntry.driverKind,
            providerInstanceId: sessionEntry.instanceId,
          },
        },
        selectedProvider: selected.instanceId,
        threadProvider: thread.modelSelection.instanceId,
        providers: [selected.snapshot, sessionEntry.snapshot],
      }),
    ).toBe(sessionEntry.driverKind);
  });

  it("keeps the selected instance when it becomes temporarily unavailable", () => {
    const selected = entry("codex", "work", { availability: "unavailable" });
    const fallback = entry("codex");
    const selection = resolveComposerProviderSelection({
      entries: [fallback, selected],
      candidateInstanceIds: [selected.instanceId, fallback.instanceId],
      lockedProvider: null,
      lockedInstanceId: null,
    });
    expect(selection.selectedProviderEntry).toBe(selected);
    expect(selection.selectedProviderEntry?.isAvailable).toBe(false);
  });

  it.each(["missing", "disabled"] as const)(
    "keeps an explicit %s selection instead of sending with a default provider",
    (state) => {
      const selected = entry("codex", "work", { enabled: false });
      const fallback = entry("codex");
      const selection = resolveComposerProviderSelection({
        entries: state === "missing" ? [fallback] : [fallback, selected],
        candidateInstanceIds: [selected.instanceId, fallback.instanceId],
        lockedProvider: null,
        lockedInstanceId: null,
      });
      expect(selection.selectedProviderEntry).toBeUndefined();
      expect(selection.unavailableProviderInstanceId).toBe(selected.instanceId);
    },
  );

  it("still chooses a ready default for an untouched draft", () => {
    const fallback = entry("codex");
    expect(
      resolveComposerProviderSelection({
        entries: [fallback],
        candidateInstanceIds: [NO_PROVIDER_MODEL_SELECTION.instanceId],
        lockedProvider: null,
        lockedInstanceId: null,
      }).selectedProviderEntry,
    ).toBe(fallback);
  });

  it("keeps a signed-out selection instead of silently switching providers", () => {
    const signedOutEntry = entry("antigravity", "google_work", {
      status: "error",
      auth: { status: "unauthenticated" },
      models: catalogModels,
    });
    const selection = resolveComposerProviderSelection({
      entries: [entry("codex"), signedOutEntry],
      candidateInstanceIds: [signedOutEntry.instanceId],
      lockedProvider: null,
      lockedInstanceId: null,
    });

    expect(selection.selectedProviderEntry?.instanceId).toBe(signedOutEntry.instanceId);
    expect(
      getAntigravitySendBlockReason(selection.selectedProviderEntry?.snapshot, "gemini-pro"),
    ).toBe("Sign in to Antigravity in provider settings before sending.");
  });

  it("does not continue an existing Antigravity thread in another profile after deletion", () => {
    const missingInstanceId = ProviderInstanceId.make("google_work");
    const selection = resolveComposerProviderSelection({
      entries: [entry("antigravity")],
      candidateInstanceIds: [missingInstanceId],
      lockedProvider: ProviderDriverKind.make("antigravity"),
      lockedInstanceId: missingInstanceId,
    });

    expect(selection.selectedProviderEntry).toBeUndefined();
    expect(selection.unavailableProviderInstanceId).toBe(missingInstanceId);
  });
});

describe("waitForRevertedMessage", () => {
  const threadRef = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("t") };
  const messageId = MessageId.make("message-2");
  const requestId = CommandId.make("rollback-1");

  function projectionAtom() {
    const base = makeThreadProjectionFixture();
    const providerThreadId = ProviderThreadId.make("provider-thread");
    const projection = {
      ...base,
      thread: { ...base.thread, activeProviderThreadId: providerThreadId },
      providerThreads: [
        {
          id: providerThreadId,
          driver: "codex",
          providerInstanceId: base.thread.providerInstanceId,
          providerSessionId: ProviderSessionId.make("provider-session"),
          appThreadId: base.thread.id,
          ownerNodeId: null,
          nativeThreadRef: null,
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: 1,
          lastRunOrdinal: 4,
          handoffIds: [],
          forkedFrom: null,
          createdAt: base.updatedAt,
          updatedAt: base.updatedAt,
        },
      ],
      runs: [1, 2, 3, 4].map((ordinal) => ({
        id: RunId.make(`run-${ordinal}`),
        threadId: base.thread.id,
        ordinal,
        providerInstanceId: base.thread.providerInstanceId,
        modelSelection: base.thread.modelSelection,
        providerThreadId,
        userMessageId: MessageId.make(`message-${ordinal}`),
        rootNodeId: null,
        activeAttemptId: null,
        status: "completed",
        requestedAt: base.updatedAt,
        startedAt: base.updatedAt,
        completedAt: base.updatedAt,
        checkpointId: null,
        contextHandoffId: null,
      })),
      messages: [
        {
          id: messageId,
          threadId: base.thread.id,
          runId: RunId.make("run-2"),
          nodeId: null,
          role: "user",
          text: "second",
          attachments: [],
          streaming: false,
          createdAt: base.updatedAt,
          updatedAt: base.updatedAt,
        },
      ],
    } as unknown as ReturnType<typeof makeThreadProjectionFixture>;
    const state = Atom.make({ data: Option.some(projection) });
    vi.spyOn(environmentThreadDetails, "stateAtom").mockReturnValue(state as never);
    return { state, projection };
  }

  afterEach(() => vi.restoreAllMocks());

  it("restores the rewound message's context and reply beside the existing draft", async () => {
    const { state, projection } = projectionAtom();
    vi.spyOn(session, "readPreparedConnection").mockReturnValue({
      httpBaseUrl: "http://localhost",
    } as never);
    useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
    const thread = (id: string, title: string) =>
      threadContextRecord(
        { environmentId: threadRef.environmentId, threadId: ThreadId.make(id) },
        title,
      );
    const drafted = thread("drafted-thread", "Drafted thread");
    const mentioned = thread("referenced-thread", "Other thread");
    const model = modelContextRecord({
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      model: "gpt-5",
      name: "GPT-5",
      providerName: "Codex",
    });
    const excerpt = terminalContextRecord({
      id: "excerpt",
      threadId: threadRef.threadId,
      createdAt: "2026-03-29T00:00:00.000Z",
      terminalId: "default",
      terminalLabel: "Terminal 1",
      lineStart: 2,
      lineEnd: 3,
      text: "build failed\nmissing dependency",
    });
    const review = reviewCommentContextRecord({
      id: "review",
      sectionId: "working-tree",
      sectionTitle: "Working tree",
      filePath: "notes.txt",
      startIndex: 1,
      endIndex: 1,
      rangeLabel: "L2",
      text: "Verify the release date.",
      diff: "+New release note",
    });
    const annotation = previewAnnotationContextRecord(
      previewAnnotationFromRecord({
        version: 1,
        kind: "preview-annotation",
        contextId: ComposerContextId.make("preview-annotation_button"),
        label: "Button",
        annotationId: "button",
        pageUrl: "http://localhost:3000/",
        pageTitle: "Home",
        comment: "Make this button blue",
        targetSummary: "",
        styleChanges: [],
      }),
      { screenshotContextId: "button" },
    );
    const screenshot = {
      type: "image" as const,
      id: ChatAttachmentId.make("screenshot"),
      name: "preview-annotation-button.png",
      mimeType: "image/png",
      sizeBytes: 3,
    };
    const snapshot = {
      ...screenshot,
      id: ChatAttachmentId.make("snapshot"),
      name: "Editor.png",
      source: {
        kind: "snap-shot" as const,
        capturedAt: "2026-03-29T00:00:08.000Z",
        appName: "Editor",
        windowTitle: "notes.txt",
      },
    };
    const pasted = {
      type: "file" as const,
      id: ChatAttachmentId.make("pasted"),
      name: "paste.txt",
      mimeType: "text/plain",
      sizeBytes: 3,
      source: { _tag: "pasted-text" as const },
    };
    const reply = responseContextRecord({
      citation: {
        version: 1,
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        messageId: MessageId.make("sent-reply"),
        text: "Earlier response",
        start: 0,
        end: 16,
        prefix: "",
        suffix: "",
      },
      itemId: TurnItemId.make("item:sent-reply"),
      subagents: [],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    useComposerDraftStore.getState().addReferenceContexts(threadRef, [drafted]);
    const draftPrompt = useComposerDraftStore.getState().getComposerDraft(threadRef)!.prompt;
    const sentPrompt = ensureInlineContextReferences("Review", [
      referenceContextReference(mentioned),
      referenceContextReference(model),
      { kind: "terminal", contextId: excerpt.contextId, label: excerpt.label },
      { kind: "review-comment", contextId: review.contextId, label: review.label },
      previewAnnotationContextReference(previewAnnotationFromRecord(annotation)),
    ]).trim();

    const result = await rewindToMessage({
      message: {
        id: messageId,
        role: "user",
        runId: projection.messages[0]!.runId,
        streaming: false,
        createdAt: "2026-03-29T00:00:10.000Z",
        updatedAt: "2026-03-29T00:00:10.000Z",
        text: `${formatInlineContextReference(responseContextReference(reply))} ${sentPrompt}`,
        attachments: [screenshot, snapshot, pasted],
        context: {
          version: 1,
          records: [
            mentioned,
            model,
            excerpt,
            review,
            annotation,
            attachmentContextRecord({
              attachment: screenshot,
              attachmentId: screenshot.id,
              contextId: annotation.screenshotContextId!,
            }),
            reply,
          ],
        },
      },
      environmentId: threadRef.environmentId,
      routeThreadRef: threadRef,
      threadId: threadRef.threadId,
      turnCount: 1,
      restoreFiles: false,
      checkpoint: undefined,
      draftTarget: threadRef,
      composerHasPendingAttachments: false,
      createAssetUrl: async () =>
        AsyncResult.success({ relativeUrl: "/api/assets/screenshot", expiresAt: 0 }),
      revertThreadCheckpoint: async () => {
        appAtomRegistry.set(state, {
          data: Option.some({
            ...projection,
            providerThreads: projection.providerThreads.map((providerThread) => ({
              ...providerThread,
              lastRunOrdinal: 1,
            })),
            runs: projection.runs.map((run) =>
              run.ordinal > 1 ? { ...run, status: "rolled_back" as const } : run,
            ),
          }),
        });
        return AsyncResult.success(undefined);
      },
    });

    const prompt = `${draftPrompt}\n\n${sentPrompt}`;
    expect(result).toEqual({ error: null, prompt });
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)).toMatchObject({
      prompt,
      referenceContexts: [drafted, mentioned, model],
      terminalContexts: [{ id: "excerpt", terminalId: "default", text: excerpt.text }],
      reviewComments: [{ id: "review", filePath: "notes.txt", text: review.text }],
      previewAnnotations: [{ id: "button", comment: "Make this button blue" }],
      // The annotation finds its screenshot by this shared id.
      images: [
        { id: "button", name: "preview-annotation-button.png" },
        { name: snapshot.name, source: snapshot.source },
      ],
      files: [{ name: pasted.name, source: pasted.source }],
      replyTo: reply,
    });
  });

  it("rejects with the projected reason when the rollback fails for good", async () => {
    const { state, projection } = projectionAtom();
    const waiting = waitForRevertedMessage(threadRef, 1, requestId, async () => {});
    await Promise.resolve();
    appAtomRegistry.set(state, {
      data: Option.some({
        ...projection,
        thread: {
          ...projection.thread,
          rollbackFailure: { requestId, message: "The provider could not roll back." },
        },
      }),
    });

    await expect(waiting).rejects.toThrow("The provider could not roll back.");
  });

  it.each([
    ["same", "streamed", 0],
    ["replacement", "streamed", 0],
    ["replacement", "refetched", 0],
    ["replacement", "streamed", 1],
  ] as const)(
    "waits for the retained rollback suffix when the edited message and run are paged out (%s provider, %s, ordinal %d)",
    async (providerIdentity, projectionSource, turnCount) => {
      vi.useFakeTimers();
      const { state, projection } = projectionAtom();
      const latestRunId = RunId.make("latest-run-9");
      const latestRun = {
        ...projection.runs[3]!,
        id: latestRunId,
        ordinal: 9,
        userMessageId: MessageId.make("latest-message-9"),
        status: "cancelled" as const,
      };
      const bounded = {
        ...projection,
        messages: [],
        providerThreads: projection.providerThreads.map((thread) => ({
          ...thread,
          firstRunOrdinal: turnCount + 1,
          lastRunOrdinal: 9,
        })),
        runs: [
          {
            ...latestRun,
            id: RunId.make("old-rewound-run-3"),
            userMessageId: MessageId.make("old-rewound-message-3"),
            ordinal: 3,
            status: "rolled_back" as const,
          },
          latestRun,
        ],
      };
      const oldProviderThread = bounded.providerThreads[0]!;
      const completedProviderThread = {
        ...oldProviderThread,
        ...(providerIdentity === "replacement"
          ? { id: ProviderThreadId.make("replacement-provider-thread"), firstRunOrdinal: null }
          : {}),
        lastRunOrdinal: turnCount || null,
      };
      appAtomRegistry.set(state, { data: Option.some(bounded) });
      let outcome = "pending";
      const waiting = waitForRevertedMessage(threadRef, turnCount, requestId, async () => {}).then(
        () => {
          outcome = "reverted";
        },
        (error: Error) => {
          outcome = error.message;
        },
      );

      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(outcome).toBe("pending");

        appAtomRegistry.set(state, {
          data: Option.some({
            ...bounded,
            thread: {
              ...bounded.thread,
              activeProviderThreadId:
                projectionSource === "refetched"
                  ? completedProviderThread.id
                  : oldProviderThread.id,
            },
            providerThreads:
              providerIdentity === "replacement"
                ? [oldProviderThread, completedProviderThread]
                : [completedProviderThread],
            runs: bounded.runs.map((run) =>
              run.id === latestRunId ? { ...run, status: "rolled_back" as const } : run,
            ),
          }),
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(outcome).toBe("reverted");
        await waiting;
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
  );
});

describe("hasThreadStartCheckpoint", () => {
  function projection(forkTargetThreadId: ThreadId | null) {
    const base = makeThreadProjectionFixture();
    const marker = (targetThreadId: ThreadId) => ({
      visibility: "synthetic",
      sourceThreadId: ThreadId.make("parent"),
      sourceItemId: TurnItemId.make(`turn-item:fork:${targetThreadId}`),
      item: { type: "fork", targetThreadId },
    });
    return {
      ...base,
      checkpoints: [
        {
          id: CheckpointId.make("start"),
          scopeId: CheckpointScopeId.make("root"),
          runId: null,
          ordinalWithinScope: 0,
          appRunOrdinal: null,
          status: "ready",
        },
      ],
      visibleTurnItems: forkTargetThreadId === null ? [] : [marker(forkTargetThreadId)],
    } as unknown as ReturnType<typeof makeThreadProjectionFixture>;
  }

  it("treats the first local run as the thread start once this thread's fork marker is loaded", () => {
    const threadId = makeThreadProjectionFixture().thread.id;
    expect(hasThreadStartCheckpoint(projection(null), false)).toBe(true);
    expect(hasThreadStartCheckpoint(projection(threadId), true)).toBe(true);
    // Without our marker, or with only a parent's inherited marker, older local runs may be paged out.
    expect(hasThreadStartCheckpoint(projection(null), true)).toBe(false);
    expect(hasThreadStartCheckpoint(projection(ThreadId.make("parent")), true)).toBe(false);
    expect(hasThreadStartCheckpoint({ ...projection(threadId), checkpoints: [] }, true)).toBe(
      false,
    );
  });
});

describe("deriveAvailableRevertTurnCounts", () => {
  const providerThreadId = ProviderThreadId.make("provider-thread");
  const otherProviderThreadId = ProviderThreadId.make("other-provider-thread");

  function projection(input: { readonly providerSessionId: ProviderSessionId | null }) {
    const base = makeThreadProjectionFixture();
    const run = (ordinal: number) => ({
      id: RunId.make(`run-${ordinal}`),
      ordinal,
      activeAttemptId: `attempt-${ordinal}`,
    });
    const turn = (ordinal: number, attempt: number, threadId: ProviderThreadId) => ({
      id: `turn-${attempt}-${ordinal}`,
      runAttemptId: `attempt-${attempt}`,
      ordinal,
      providerThreadId: threadId,
    });
    return {
      ...base,
      thread: { ...base.thread, activeProviderThreadId: providerThreadId },
      providerThreads: [
        {
          id: providerThreadId,
          providerInstanceId: base.thread.modelSelection.instanceId,
          providerSessionId: input.providerSessionId,
        },
      ],
      runs: [run(1), run(2), run(3)],
      checkpoints: [1, 2, 3].map((ordinal) => ({
        runId: run(ordinal).id,
        appRunOrdinal: ordinal,
        status: "ready",
      })),
      attempts: [1, 2, 3].map((ordinal) => ({ id: `attempt-${ordinal}`, providerTurnId: null })),
      // Run 2's latest turn moved to another provider thread, so its checkpoint cannot restore
      // this conversation.
      providerTurns: [
        turn(1, 1, providerThreadId),
        turn(1, 2, providerThreadId),
        turn(2, 2, otherProviderThreadId),
        turn(1, 3, providerThreadId),
      ],
    } as unknown as ReturnType<typeof makeThreadProjectionFixture>;
  }

  it.each([
    [false, "inline"],
    [true, "inline"],
    [true, "injected"],
  ] as const)(
    "offers conversation-only edit after the failed source run (delivered=%s, handoff=%s)",
    (delivered, handoffDelivery) => {
      const base = projection({ providerSessionId: ProviderSessionId.make("session") });
      const [a, b, c] = [base.runs[0]!, base.runs[1]!, base.runs[2]!];
      const handoffId = ContextHandoffId.make("handoff");
      const state: typeof base = {
        ...base,
        providerThreads: base.providerThreads.map((pt) => ({ ...pt, firstRunOrdinal: 2 })),
        runs: [
          { ...a, status: "failed", checkpointId: null, providerThreadId: otherProviderThreadId },
          { ...b, status: "completed", contextHandoffId: handoffId },
          { ...c, status: "completed" },
        ],
        providerTurns: base.providerTurns
          .filter(
            (turn) =>
              turn.runAttemptId !== b.activeAttemptId || turn.providerThreadId === providerThreadId,
          )
          .flatMap((turn) =>
            turn.runAttemptId === a.activeAttemptId
              ? delivered
                ? [{ ...turn, providerThreadId: otherProviderThreadId }]
                : []
              : [turn],
          ),
        checkpoints: [
          {
            ...base.checkpoints[0]!,
            id: CheckpointId.make("before-b"),
            scopeId: CheckpointScopeId.make("root"),
            runId: null,
            ordinalWithinScope: 1,
            appRunOrdinal: null,
            status: "ready",
            conversationOnly: true,
          },
          ...base.checkpoints.slice(1),
        ],
        contextHandoffs: [
          {
            id: handoffId,
            threadId: base.thread.id,
            createdAt: base.updatedAt,
            updatedAt: base.updatedAt,
            createdByProviderInstanceId: null,
            summaryMessageId: null,
            summaryText: "",
            targetRunId: b.id,
            toProviderThreadId: providerThreadId,
            fromProviderThreadIds: [otherProviderThreadId],
            coveredRunOrdinals: { from: 1, to: 1 },
            strategy: "full_thread_summary",
            status: "ready",
            delivery: { nativeThreadId: "native", status: handoffDelivery, itemIds: [] },
          },
        ],
      };
      const targets = deriveRevertTurnCountByUserMessageId({
        timelineEntries: state.runs.map((run) => {
          const id = MessageId.make(run.id);
          return {
            kind: "message",
            id,
            createdAt: now,
            message: {
              id,
              role: "user",
              runId: run.id,
              inputIntent: "turn_start",
              text: run.id,
              streaming: false,
              createdAt: now,
              updatedAt: now,
            },
          };
        }),
        checkpoints: [],
        availableRevertTurnCounts: deriveAvailableRevertTurnCounts(state),
        threadStartCheckpointAvailable: true,
      });
      // Only an inline handoff can be resent after the server rewinds the provider conversation.
      expect(targets.get(MessageId.make(b.id))).toBe(handoffDelivery === "inline" ? 1 : undefined);
      expect(targets.get(MessageId.make(c.id))).toBe(2);
      const checkpoint = findRevertCheckpoint(state, 1);
      expect(checkpoint?.id).toBe("before-b");
      expect(
        rewindFileRestore({
          projection: state,
          checkpoint,
          taskFolder: { projectIsWorktree: false },
        }),
      ).toBeNull();
    },
  );

  it("offers the thread start and runs whose latest turn is on the active provider thread", () => {
    const available = deriveAvailableRevertTurnCounts(
      projection({ providerSessionId: ProviderSessionId.make("session") }),
    );
    expect([...available.values()].toSorted()).toEqual([0, 1, 3]);
  });

  it("leaves out runs a provider rewound itself, whose missing checkpoints never turn stale", () => {
    const state = projection({ providerSessionId: ProviderSessionId.make("session") });
    const available = deriveAvailableRevertTurnCounts({
      ...state,
      runs: state.runs.map((run) => (run.ordinal === 3 ? { ...run, status: "rolled_back" } : run)),
      checkpoints: state.checkpoints.map((checkpoint) => ({ ...checkpoint, status: "missing" })),
    });
    expect([...available.values()].toSorted()).toEqual([0, 1]);
  });
});

describe("snapshotComposerSend", () => {
  const expired = {
    id: "ctx-expired",
    threadId,
    terminalId: "default",
    terminalLabel: "Terminal 1",
    lineStart: 4,
    lineEnd: 4,
    text: "",
    createdAt: now,
  };
  const live = { ...expired, id: "ctx-live", text: "pnpm test", lineStart: 9, lineEnd: 9 };
  const contents = {
    prompt: ensureInlineContextReferences("run", [
      terminalContextReference(expired),
      terminalContextReference(live),
    ]),
    images: [],
    files: [],
    terminalContexts: [expired, live],
    sendableTerminalContexts: [live],
    previewAnnotations: [],
    reviewComments: [],
    referenceContexts: [],
    replyTo: null,
  };

  it("titles a message without text after its first terminal context", () => {
    expect(deriveComposerSendTitle(snapshotComposerSend({ ...contents, prompt: "" }))).toBe(
      "Terminal 1 line 9",
    );
    expect(deriveComposerSendTitle(snapshotComposerSend(contents))).toBe("run Terminal 1 line 9");
  });

  it("keeps the first line's indentation of a multi-line message", () => {
    const plain = (prompt: string) => ({
      ...contents,
      prompt,
      terminalContexts: [],
      sendableTerminalContexts: [],
    });
    const fragment = '    if ready:\n        print("go")';
    expect(snapshotComposerSend(plain(`\n  \n${fragment}\n\n`)).messageText).toBe(fragment);
    expect(snapshotComposerSend(plain("  one line  ")).messageText).toBe("one line");
  });
});

describe("planComposerTurn", () => {
  const base = {
    sendQueuesBehindSetup: false,
    isLocalDraftThread: true,
    sendEnvMode: "worktree" as const,
    worktreePath: null,
    activeThreadBranch: "main",
    projectIsGitRepo: true,
    isScratchProject: false,
    worktreeBaseRefsSettled: true,
    environmentUnavailable: false,
    phase: "ready" as const,
    dispatchMode: "auto" as const,
    freshContext: false,
    deferredSteering: false,
  };

  it("prepares a worktree from the selected branch on a new draft", () => {
    expect(planComposerTurn(base)).toMatchObject({
      shouldCreateWorktree: true,
      missingWorktreeBaseBranch: false,
      baseBranchForWorktree: "main",
      shouldQueueBehindActiveRun: false,
    });
  });

  it("refuses a new worktree without a base branch once the branches have loaded", () => {
    expect(planComposerTurn({ ...base, activeThreadBranch: null })).toMatchObject({
      missingWorktreeBaseBranch: true,
      baseBranchForWorktree: null,
    });
    expect(
      planComposerTurn({ ...base, activeThreadBranch: null, worktreeBaseRefsSettled: false })
        .missingWorktreeBaseBranch,
    ).toBe(false);
    // A plain folder that tracks repositories has no branch of its own to start from.
    expect(
      planComposerTurn({ ...base, activeThreadBranch: null, projectIsGitRepo: false }),
    ).toMatchObject({ missingWorktreeBaseBranch: false, baseBranchForWorktree: "HEAD" });
    expect(
      planComposerTurn({ ...base, activeThreadBranch: null, projectIsGitRepo: undefined }),
    ).toMatchObject({ missingWorktreeBaseBranch: false, baseBranchForWorktree: undefined });
    expect(
      planComposerTurn({ ...base, activeThreadBranch: null, isScratchProject: true }),
    ).toMatchObject({
      missingWorktreeBaseBranch: false,
      baseBranchForWorktree: null,
    });
  });

  it("never creates a worktree for a thread the server already has", () => {
    expect(planComposerTurn({ ...base, isLocalDraftThread: false })).toMatchObject({
      shouldCreateWorktree: false,
      baseBranchForWorktree: null,
    });
  });

  it("queues behind setup or a running turn only when asked to", () => {
    expect(planComposerTurn({ ...base, sendQueuesBehindSetup: true })).toMatchObject({
      turnDispatchMode: "queue",
      shouldQueueBehindActiveRun: true,
    });
    const running = { ...base, isLocalDraftThread: false, phase: "running" as const };
    expect(planComposerTurn({ ...running, dispatchMode: "queue" }).shouldQueueBehindActiveRun).toBe(
      true,
    );
    expect(
      planComposerTurn({ ...running, phase: "connecting", dispatchMode: "queue" })
        .shouldQueueBehindActiveRun,
    ).toBe(true);
    expect(planComposerTurn({ ...running, dispatchMode: "steer" })).toMatchObject({
      turnDispatchMode: "steer",
      shouldQueueBehindActiveRun: false,
    });
    const settingUp = { ...running, sendQueuesBehindSetup: true, dispatchMode: "steer" as const };
    expect(planComposerTurn(settingUp)).toMatchObject({
      turnDispatchMode: "queue",
      shouldQueueBehindActiveRun: true,
    });
    // A fresh session cannot join the running turn.
    expect(
      planComposerTurn({ ...running, dispatchMode: "steer", freshContext: true }),
    ).toMatchObject({
      turnDispatchMode: "queue",
      shouldQueueBehindActiveRun: true,
    });
  });
});

describe("resolveThreadErrorBanner", () => {
  const base = {
    isServerThread: true,
    localServerError: null,
    localDraftError: null,
    runtimeError: null,
    runtimeErrorSource: null,
  };

  it.each([
    {
      name: "server runtime error",
      input: { ...base, runtimeError: "Turn failed", runtimeErrorSource: "item-1" },
      expected: {
        threadError: "Turn failed",
        sessionDismissal: { error: "Turn failed", source: "item-1" },
      },
    },
    {
      name: "draft error",
      input: {
        ...base,
        isServerThread: false,
        localDraftError: "Worktree failed",
        runtimeError: "Turn failed",
      },
      expected: { threadError: "Worktree failed", sessionDismissal: null },
    },
  ])("$name", ({ input, expected }) => {
    expect(resolveThreadErrorBanner(input)).toEqual(expected);
  });
});

describe("resolveProactiveSubagentsOfferRevision", () => {
  it("refreshes revision only when a new active subagent spawns while closed", () => {
    const base = {
      panelIsOpen: false,
      observedUserActionRevision: 1,
      currentUserActionRevision: 2,
    };
    expect(
      resolveProactiveSubagentsOfferRevision({
        ...base,
        previousSubagentsKey: undefined,
        nextSubagentsKey: "a1",
        activeSubagentsKey: "a1",
      }),
    ).toBe(1);
    expect(
      resolveProactiveSubagentsOfferRevision({
        ...base,
        previousSubagentsKey: "a1,a2",
        nextSubagentsKey: "a1,a2,thread:g1",
        activeSubagentsKey: "a1",
      }),
    ).toBe(1);
    expect(
      resolveProactiveSubagentsOfferRevision({
        ...base,
        panelIsOpen: true,
        previousSubagentsKey: "a1",
        nextSubagentsKey: "a1,a2",
        activeSubagentsKey: "a1,a2",
      }),
    ).toBe(1);
    expect(
      resolveProactiveSubagentsOfferRevision({
        ...base,
        previousSubagentsKey: "a1",
        nextSubagentsKey: "a1,a2",
        activeSubagentsKey: "a1,a2",
      }),
    ).toBe(2);
  });
});

describe("resolveProactiveTurnDiffRevision", () => {
  const turn = RunId.make("turn-1");

  it.each([
    {
      name: "opens with the deferred revision once the checkpoint lands",
      deferral: { turnId: turn, revision: 1 },
      completedTurnId: turn,
      diffAction: "open",
      expected: { revision: 1, deferral: undefined },
    },
    {
      name: "starts the next turn from the current revision",
      deferral: { turnId: turn, revision: 1 },
      completedTurnId: RunId.make("turn-2"),
      diffAction: "open",
      expected: { revision: 2, deferral: undefined },
    },
  ] as const)("$name", ({ deferral, completedTurnId, diffAction, expected }) => {
    expect(
      resolveProactiveTurnDiffRevision({
        deferral,
        completedTurnId,
        diffAction,
        userActionRevision: 2,
      }),
    ).toEqual(expected);
  });
});

describe("deriveProactiveSubagentsKey", () => {
  it("excludes workflow member threads and idle descendants while tracking active nested children", () => {
    const workflowId = NodeId.make("wf-1");
    const memberId = ThreadId.make("member-1");
    expect(
      deriveProactiveSubagentsKey({
        subagents: [
          {
            id: workflowId,
            childThreadId: null,
            status: "running",
            workflow: {
              name: "Review",
              phases: [],
              agents: [{ index: 0, label: "Auditor", state: "running", childThreadId: memberId }],
            },
          },
        ],
        childSubagentShells: [
          { id: memberId, status: "running", activityRunStatus: "running" },
          { id: ThreadId.make("grandchild-idle"), status: "completed", activityRunStatus: null },
        ],
      }),
    ).toEqual({ key: "wf-1", activeKey: "wf-1" });
    expect(
      deriveProactiveSubagentsKey({
        subagents: [
          { id: workflowId, childThreadId: null, status: "running", workflow: undefined },
        ],
        childSubagentShells: [
          {
            id: ThreadId.make("grandchild-active"),
            status: "running",
            activityRunStatus: "running",
          },
        ],
      }),
    ).toEqual({ key: "thread:grandchild-active,wf-1", activeKey: "thread:grandchild-active,wf-1" });
  });

  it("groups follow-ups with their child's spawn record so they do not look like new subagents", () => {
    const childThreadId = ThreadId.make("child-1");
    const remoteChild = {
      environmentId: EnvironmentId.make("env-remote"),
      threadId: ThreadId.make("remote-thread"),
      label: "Remote",
    };
    const spawned = deriveProactiveSubagentsKey({
      subagents: [
        { id: NodeId.make("task-1"), childThreadId, status: "completed", workflow: undefined },
        {
          id: NodeId.make("remote-1"),
          childThreadId: null,
          remoteChild,
          status: "completed",
          workflow: undefined,
        },
      ],
      childSubagentShells: [],
    });
    const followedUp = deriveProactiveSubagentsKey({
      subagents: [
        { id: NodeId.make("task-1"), childThreadId, status: "completed", workflow: undefined },
        { id: NodeId.make("task-2"), childThreadId, status: "running", workflow: undefined },
        {
          id: NodeId.make("remote-1"),
          childThreadId: null,
          remoteChild,
          status: "completed",
          workflow: undefined,
        },
        {
          id: NodeId.make("remote-2"),
          childThreadId: null,
          remoteChild,
          status: "completed",
          workflow: undefined,
        },
      ],
      childSubagentShells: [],
    });
    expect(spawned.key).toBe("remote-1|remote:env-remote:remote-thread,task-1|thread:child-1");
    expect(followedUp).toEqual({
      key: "remote-1|remote-2|remote:env-remote:remote-thread,task-1|task-2|thread:child-1",
      activeKey: "task-1|task-2|thread:child-1",
    });
  });
});

describe("reconcileProjectedSubagent", () => {
  const settledAgent = {
    id: "agent-1",
    title: "Metrics Reviewer",
    model: "gemini-4-neon",
    status: "completed" as const,
    progress: null,
    result: "All metrics verified",
    error: null,
    startedAt: "2026-03-29T00:00:01.000Z",
    completedAt: "2026-03-29T00:00:10.000Z",
    updatedAt: "2026-03-29T00:00:10.000Z",
  };
  it("keeps same-run results and reconciles queued follow-up runs", () => {
    expect(
      reconcileProjectedSubagent(settledAgent, {
        status: "completed",
        latestRunRequestedAt: DateTime.makeUnsafe("2026-03-29T00:00:00.000Z"),
        latestRunStartedAt: DateTime.makeUnsafe("2026-03-29T00:00:01.000Z"),
        latestRunCompletedAt: DateTime.makeUnsafe("2026-03-29T00:00:10.500Z"),
      }),
    ).toBe(settledAgent);
    const reconciled = reconcileProjectedSubagent(settledAgent, {
      status: "completed",
      latestRunRequestedAt: DateTime.makeUnsafe("2026-03-29T00:00:09.000Z"),
      latestRunStartedAt: DateTime.makeUnsafe("2026-03-29T00:00:12.000Z"),
      latestRunCompletedAt: DateTime.makeUnsafe("2026-03-29T00:00:20.000Z"),
    });
    expect(reconciled?.startedAt).toBe("2026-03-29T00:00:12.000Z");
    expect(reconciled?.completedAt).toBe("2026-03-29T00:00:20.000Z");
    expect(reconciled?.result).toBeNull();
  });
});
