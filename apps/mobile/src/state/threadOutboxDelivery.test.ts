import { acknowledgedThreadMessagesAtom } from "./acknowledged-thread-messages";
import * as Effect from "effect/Effect";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ComposerContextId } from "@supaterm/contracts/composerContext";
import type { VcsListRefsResult } from "@supaterm/contracts/git";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { describe, expect, it } from "@effect/vitest";
import { afterEach, beforeEach, vi } from "vite-plus/test";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

const harness = vi.hoisted(() => ({
  canOperate: true,
  threadLinkMetadata: {} as Record<string, { readonly title: string; readonly projectId: null }>,
  threadState: null as unknown as import("effect/reactivity").Atom.Writable<{
    readonly data: import("effect/Option").Option<{
      readonly messages: ReadonlyArray<{ readonly id: string }>;
    }>;
    readonly sequence: number;
  }>,
  manager: null as unknown as ReturnType<
    typeof import("./thread-outbox-manager").createThreadOutboxManager
  >,
  removePersistedFile: vi.fn(async () => undefined),
  removeOutboxMessage: vi.fn(async (_message: QueuedThreadMessage) => undefined),
  writeOutboxMessage: vi.fn(async (_message: QueuedThreadMessage) => undefined),
  prepareTurnAttachments: vi.fn<typeof import("../lib/attachmentUpload").prepareTurnAttachments>(),
  audioExists: true,
  releaseRecordings: vi.fn(async () => undefined),
  draftFile: (() => {
    let document = "";
    let writeError: Error | null = null;
    return {
      setDocument(value: unknown) {
        document = JSON.stringify(value);
      },
      setWriteError(error: Error | null) {
        writeError = error;
      },
      Directory: class {
        create() {}
      },
      File: class {
        exists = true;
        parentDirectory = null;

        create() {}

        moveSync() {}

        async text() {
          return document;
        }

        write(value: string) {
          if (writeError) {
            throw writeError;
          }
          document = value;
        }
      },
    };
  })(),
}));

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../lib/launchSettled", () => ({ whenLaunchFresh: () => Promise.resolve() }));

vi.mock("expo-file-system", () => ({
  Directory: harness.draftFile.Directory,
  File: harness.draftFile.File,
  Paths: { document: "/documents" },
}));

vi.mock("../lib/composerImages", () => ({
  removePersistedComposerAttachmentFile: harness.removePersistedFile,
}));

vi.mock("../lib/uuid", () => ({
  uuidv4: () => "00000000-0000-4000-8000-000000000000",
}));

vi.mock("../lib/attachmentUpload", () => ({
  prepareTurnAttachments: harness.prepareTurnAttachments,
}));
vi.mock("./composer-attachment-uploads", () => ({ uploadComposerAttachmentShared: vi.fn() }));

vi.mock("./thread-outbox-audio", () => ({
  queuedVoiceRecordingFile: async (messageId: string, voice: { readonly extension: string }) => ({
    exists: harness.audioExists,
    uri: `file:///documents/thread-outbox-audio/${messageId}${voice.extension}`,
  }),
  releaseUnusedQueuedVoiceRecordings: harness.releaseRecordings,
}));

vi.mock("../features/voice-input/voiceDestination", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    queuedVoiceTranscriptionInputsAtom: Atom.make({}),
    resolveQueuedVoiceTranscriber: () => ({ status: "wait" }),
  };
});

vi.mock("./projects", () => ({ environmentProjects: {} }));

vi.mock("./workspace", () => ({ workspaceConnections: {} }));

vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { serverEnvironment: { configValueAtom: Atom.family(() => Atom.make(null)) } };
});

vi.mock("./git", () => ({ gitEnvironment: {} }));

vi.mock("./orchestration", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    orchestrationEnvironment: {
      threadLinkMetadata: () => Atom.make(() => AsyncResult.success(harness.threadLinkMetadata)),
    },
  };
});

vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  harness.threadState = Atom.make({
    data: Option.none<{ readonly messages: ReadonlyArray<{ readonly id: string }> }>(),
    sequence: 0,
  }).pipe(Atom.keepAlive);
  return {
    threadEnvironment: {},
    environmentThreadDetails: { stateAtom: () => harness.threadState },
  };
});

vi.mock("./vcs", () => ({ fetchVcsRefs: {} }));

vi.mock("./session", () => ({
  environmentSession: {},
  readEnvironmentScope: () => harness.canOperate,
  sessionHasScope: () => harness.canOperate,
}));

vi.mock("./use-thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    editingQueuedMessageIdsAtom: Atom.make<Record<string, "editing" | "paused" | "deleting">>(
      {},
    ).pipe(Atom.keepAlive),
    dispatchingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
    retryingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
    threadOutboxShellStatusesAtom: Atom.make(new Map()),
    transcribingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
  };
});

vi.mock("./thread-outbox", async () => {
  const { createThreadOutboxManager } = await import("./thread-outbox-manager");
  const { appAtomRegistry } = await import("./atom-registry");
  harness.manager = createThreadOutboxManager({
    registry: appAtomRegistry,
    storage: {
      load: async () => ({ messages: [], errors: [] }),
      write: (message) => harness.writeOutboxMessage(message),
      remove: (message) => harness.removeOutboxMessage(message),
    },
  });
  const manager = harness.manager;
  return {
    threadOutboxManager: manager,
    flushThreadOutbox: async () => undefined,
    confirmThreadOutboxMessageQueued: (message: never) => manager.confirmQueued(message),
    updateThreadOutboxMessage: (
      message: never,
      expectedRevision?: number,
      canUpdate?: () => boolean,
    ) => manager.update(message, expectedRevision, canUpdate),
    threadOutboxRevision: (messageId: never) => manager.revisionOf(messageId),
  };
});

import * as Option from "effect/Option";
import { appAtomRegistry } from "./atom-registry";
import {
  clearPendingThreadCreationOutcome,
  pendingThreadCreationOutcomesAtom,
} from "./pending-thread-creation";
import { setThreadComposerError, threadComposerErrorsAtom } from "./thread-composer-error";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import { recordQueuedAttachmentUploads } from "./queued-attachment-uploads";
import { prepareQueuedThreadCreation } from "./queued-thread-creation";
import * as composerDrafts from "./use-composer-drafts";
import { recoverFailedThreadDraft } from "./recover-failed-thread-draft";
import { editingQueuedMessageIdsAtom } from "./use-thread-outbox";
import {
  completeQueuedMessageDelivery,
  type DeliveryRetry,
  holdQueuedMessage,
  discardSentNewTaskDrafts,
  prepareQueuedMessageAttachments,
  restoreRejectedQueuedMessage,
  transcribeQueuedVoiceMessage,
} from "./threadOutboxDelivery";

function queuedMessage(input: {
  readonly messageId: string;
  readonly text: string;
  readonly fileUri?: string;
}): QueuedThreadMessage {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make(input.messageId),
    commandId: CommandId.make(`command-${input.messageId}`),
    text: input.text,
    attachments: input.fileUri
      ? [
          {
            id: `file-${input.messageId}`,
            type: "file",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: 42,
            fileUri: input.fileUri,
          },
        ]
      : [],
    createdAt: "2026-08-24T12:00:00.000Z",
  };
}

function withReusedFileUpload(
  message: QueuedThreadMessage,
  attachmentId: string,
): QueuedThreadMessage {
  return {
    ...message,
    attachments: message.attachments.map((attachment) =>
      attachment.type === "file"
        ? {
            ...attachment,
            uploadedAttachmentId: attachmentId,
            uploadEnvironmentId: message.environmentId,
          }
        : attachment,
    ),
  };
}

function remainingMessages(): ReadonlyArray<QueuedThreadMessage> {
  return Object.values(appAtomRegistry.get(harness.manager.queuedMessagesByThreadKeyAtom)).flat();
}

beforeEach(() => {
  appAtomRegistry.set(acknowledgedThreadMessagesAtom, []);
  appAtomRegistry.set(harness.threadState, { data: Option.none(), sequence: 0 });
  harness.canOperate = true;
  harness.draftFile.setDocument({ schemaVersion: 1, drafts: {} });
});

afterEach(() => {
  appAtomRegistry.set(harness.manager.queuedMessagesByThreadKeyAtom, {});
  appAtomRegistry.set(composerDrafts.composerDraftsAtom, {});
  appAtomRegistry.set(editingQueuedMessageIdsAtom, {});
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  appAtomRegistry.set(threadComposerErrorsAtom, {});
  harness.draftFile.setWriteError(null);
  harness.removePersistedFile.mockClear();
  harness.removeOutboxMessage.mockClear();
  harness.writeOutboxMessage.mockReset();
  harness.prepareTurnAttachments.mockReset();
  harness.releaseRecordings.mockClear();
  harness.audioExists = true;
});

/** True once a delivery step handled its message, false when it asks to retry. */
const handled = (step: Effect.Effect<void, DeliveryRetry>) =>
  step.pipe(Effect.as(true), Effect.catchTags({ DeliveryRetry: () => Effect.succeed(false) }));

describe("queued worktree branch resolution", () => {
  const refs: VcsListRefsResult = {
    isRepo: true,
    hasPrimaryRemote: true,
    nextCursor: null,
    totalCount: 2,
    refs: [
      {
        name: "feature/current",
        current: true,
        isDefault: false,
        isRemote: false,
        worktreePath: null,
      },
      { name: "main", current: false, isDefault: true, isRemote: false, worktreePath: null },
    ],
  };
  const task = (): QueuedThreadMessage => ({
    ...queuedMessage({ messageId: "message-default-base", text: "Create a new feature" }),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    creation: {
      projectId: ProjectId.make("project-1"),
      projectCwd: "/repo",
      workspaceMode: "worktree",
      branch: null,
      worktreePath: null,
      useDefaultBranch: true,
      startFromOrigin: true,
    },
  });

  it("persists a concrete base before delivery and reuses it on retry", async () => {
    const message = task();
    const fetchRefs = vi.fn(async () => AsyncResult.success(refs));
    await harness.manager.enqueue(message);

    const result = await prepareQueuedThreadCreation(message, "/repo", fetchRefs);

    expect(AsyncResult.isSuccess(result)).toBe(true);
    if (!AsyncResult.isSuccess(result) || !result.value) throw new Error("No prepared task");
    expect(result.value.creation).toEqual({
      projectId: message.creation?.projectId,
      projectCwd: "/repo",
      workspaceMode: "worktree",
      branch: "main",
      worktreePath: null,
      startFromOrigin: true,
    });
    expect(remainingMessages()).toEqual([result.value.message]);
    expect(harness.writeOutboxMessage.mock.calls.at(-1)?.[0]).toBe(result.value.message);
    expect(fetchRefs).toHaveBeenCalledWith({
      environmentId: message.environmentId,
      input: { cwd: "/repo", limit: 100, refresh: true },
    });
    await prepareQueuedThreadCreation(result.value.message, "/repo", fetchRefs);
    expect(fetchRefs).toHaveBeenCalledTimes(1);
  });

  it("starts a plain folder's worktree without resolving a base branch", async () => {
    const initial = task();
    const message = {
      ...initial,
      creation: {
        ...initial.creation!,
        repositories: ["/repo/api"],
        startsFromRepositoryDefaults: true,
      },
    };
    const fetchRefs = vi.fn(async () => AsyncResult.success(refs));
    await harness.manager.enqueue(message);

    const result = await prepareQueuedThreadCreation(message, "/repo", fetchRefs);

    expect(AsyncResult.isSuccess(result) && result.value?.message).toBe(message);
    expect(fetchRefs).not.toHaveBeenCalled();
  });

  it.each(["local", "worktree"] as const)(
    "keeps an explicit %s workspace unchanged",
    async (mode) => {
      const initial = task();
      const message = {
        ...initial,
        creation: {
          ...initial.creation!,
          workspaceMode: mode,
          branch: "release",
          worktreePath: "/chosen",
        },
      };
      const fetchRefs = vi.fn(async () => AsyncResult.success(refs));
      await harness.manager.enqueue(message);

      const result = await prepareQueuedThreadCreation(message, "/repo", fetchRefs);

      expect(AsyncResult.isSuccess(result) && result.value?.message).toBe(message);
      expect(fetchRefs).not.toHaveBeenCalled();
    },
  );

  it("leaves a failed branch request queued for the caller to retry", async () => {
    const message = task();
    const failure = AsyncResult.failure<VcsListRefsResult, Error>(
      Cause.fail(new Error("Socket is not connected")),
    );
    await harness.manager.enqueue(message);

    const result = await prepareQueuedThreadCreation(message, "/repo", async () => failure);

    expect(AsyncResult.isFailure(result) && result.cause).toBe(failure.cause);
    expect(remainingMessages()).toEqual([message]);
  });

  it.each([true, false])(
    "reports an unresolvable base without changing workspace: isRepo=%s",
    async (isRepo) => {
      const message = task();
      await harness.manager.enqueue(message);

      const result = await prepareQueuedThreadCreation(message, "/repo", async () =>
        AsyncResult.success({ ...refs, isRepo, refs: [] }),
      );

      expect(AsyncResult.isFailure(result)).toBe(true);
      expect(remainingMessages()).toEqual([message]);
    },
  );

  it("preserves an edit accepted while the branch request is in flight", async () => {
    const message = task();
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<VcsListRefsResult>();
    await harness.manager.enqueue(message);
    const preparation = prepareQueuedThreadCreation(message, "/repo", async () => {
      started.resolve();
      return AsyncResult.success(await response.promise);
    });
    await started.promise;
    const edited = {
      ...message,
      text: "Edited prompt",
      creation: { ...message.creation!, branch: "release" },
    };
    await harness.manager.update(edited);
    response.resolve(refs);

    const result = await preparation;

    expect(AsyncResult.isSuccess(result) && result.value).toBeNull();
    expect(remainingMessages()).toEqual([edited]);
  });

  it("keeps the original durable payload when its editor opens during the branch write", async () => {
    const message = task();
    await harness.manager.enqueue(message);
    const revision = harness.manager.revisionOf(message.messageId);
    harness.writeOutboxMessage.mockImplementationOnce(async () => {
      appAtomRegistry.set(editingQueuedMessageIdsAtom, { [message.messageId]: "editing" });
    });

    const result = await prepareQueuedThreadCreation(message, "/repo", async () =>
      AsyncResult.success(refs),
    );

    expect(AsyncResult.isSuccess(result) && result.value).toBeNull();
    expect(remainingMessages()).toEqual([message]);
    expect(harness.manager.revisionOf(message.messageId)).toBe(revision);
    expect(harness.writeOutboxMessage.mock.calls.at(-1)?.[0]).toBe(message);
  });

  it("retains default-base intent when the resolved branch cannot be saved", async () => {
    const message = task();
    await harness.manager.enqueue(message);
    harness.writeOutboxMessage.mockRejectedValueOnce(new Error("Storage unavailable"));

    await expect(
      prepareQueuedThreadCreation(message, "/repo", async () => AsyncResult.success(refs)),
    ).rejects.toMatchObject({ operation: "update" });

    expect(remainingMessages()).toEqual([message]);
  });

  it("reports a failed durable restore after the editor takes ownership", async () => {
    const message = task();
    await harness.manager.enqueue(message);
    harness.writeOutboxMessage
      .mockImplementationOnce(async () => {
        appAtomRegistry.set(editingQueuedMessageIdsAtom, { [message.messageId]: "editing" });
      })
      .mockRejectedValueOnce(new Error("Storage unavailable"));

    await expect(
      prepareQueuedThreadCreation(message, "/repo", async () => AsyncResult.success(refs)),
    ).rejects.toMatchObject({ operation: "update" });

    expect(remainingMessages()).toEqual([message]);
  });
});

describe("thread outbox attachment preparation", () => {
  it.effect("keeps an unchanged queued payload ready after attachment reuse", () =>
    Effect.gen(function* () {
      const message = withReusedFileUpload(
        queuedMessage({
          messageId: "message-reused-upload-current",
          text: "unchanged text",
          fileUri: "file:///documents/supaterm-composer-attachments/current.pdf",
        }),
        "pending-reused-upload",
      );
      harness.prepareTurnAttachments.mockReturnValueOnce(
        Effect.succeed({
          status: "ready",
          attachments: [],
          draftAttachments: message.attachments,
          pendingAttachmentIds: ["pending-reused-upload"],
        }),
      );
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const revision = harness.manager.revisionOf(message.messageId);
      appAtomRegistry.set(editingQueuedMessageIdsAtom, { [message.messageId]: "editing" });

      expect(yield* prepareQueuedMessageAttachments(message)).toMatchObject({
        status: "ready",
        persistedMessage: message,
        deliveryRevision: revision,
      });
    }),
  );

  it.effect("keeps the delivery revision after persisting uploaded references", () =>
    Effect.gen(function* () {
      const message = queuedMessage({
        messageId: "message-new-upload-revision",
        text: "upload this file",
        fileUri: "file:///documents/supaterm-composer-attachments/new.pdf",
      });
      const uploadedAttachments = message.attachments.map((attachment) =>
        attachment.type === "file"
          ? {
              ...attachment,
              uploadedAttachmentId: "pending-new-upload",
              uploadEnvironmentId: message.environmentId,
            }
          : attachment,
      );
      harness.prepareTurnAttachments.mockImplementationOnce((input) =>
        Effect.gen(function* () {
          expect(yield* input.persistUploadedReferences!(uploadedAttachments)).toBe("persisted");
          return {
            status: "ready",
            attachments: [],
            draftAttachments: uploadedAttachments,
            pendingAttachmentIds: ["pending-new-upload"],
          } as const;
        }),
      );
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const revision = harness.manager.revisionOf(message.messageId);

      const result = yield* prepareQueuedMessageAttachments(message);

      expect(result).toMatchObject({
        status: "ready",
        persistedMessage: { attachments: uploadedAttachments },
        deliveryRevision: revision,
      });
      expect(harness.manager.revisionOf(message.messageId)).toBe(revision);
      expect(harness.writeOutboxMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ attachments: uploadedAttachments }),
      );
    }),
  );

  it.effect("does not prepare a payload that was already replaced", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-stale-before-upload", text: "old" });
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const edited = { ...message, text: "new" };
      yield* Effect.promise(() => harness.manager.update(edited));

      expect(yield* prepareQueuedMessageAttachments(message)).toEqual({
        status: "abandoned",
      });
      expect(harness.prepareTurnAttachments).not.toHaveBeenCalled();
      expect(remainingMessages()).toEqual([edited]);
    }),
  );
});

describe("thread outbox drain delivery cleanup", () => {
  it("drops the draft a queued task was sent from when a kill left both on disk", async () => {
    const draft = { text: "Fix the build", attachments: [] };
    const other = { text: "Not sent yet", attachments: [] };
    const reopened = { text: "A newer edit", attachments: [] };
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      "new-task:sent": draft,
      "new-task:other": other,
      "pending-task:editing": reopened,
    });
    await harness.manager.enqueue({
      ...queuedMessage({ messageId: "message-sent", text: draft.text }),
      sourceDraftKey: "new-task:sent",
    });
    await harness.manager.enqueue({
      ...queuedMessage({ messageId: "editing", text: "An earlier edit" }),
      sourceDraftKey: "pending-task:editing",
    });

    await discardSentNewTaskDrafts();

    expect(appAtomRegistry.get(composerDrafts.composerDraftsAtom)).toEqual({
      "new-task:other": other,
      "pending-task:editing": reopened,
    });
    expect(remainingMessages()).toHaveLength(2);
  });

  it.effect(
    "keeps an edited message and its files when delivery cleanup loses the revision race",
    () =>
      Effect.gen(function* () {
        const message = queuedMessage({
          messageId: "message-edited",
          text: "original",
          fileUri: "file:///documents/supaterm-composer-attachments/report.pdf",
        });
        yield* Effect.promise(() => harness.manager.enqueue(message));
        const deliveryRevision = harness.manager.revisionOf(message.messageId);
        const edited = { ...message, text: "edited while the turn delivered" };
        yield* Effect.promise(() => harness.manager.update(edited));

        expect(yield* completeQueuedMessageDelivery(message, deliveryRevision, undefined)).toBe(
          "edited",
        );

        expect(remainingMessages()).toEqual([edited]);
        expect(harness.removePersistedFile).not.toHaveBeenCalled();
      }),
  );

  it.effect("removes the delivered message when no edit was accepted", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-clean", text: "hello" });
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const deliveryRevision = harness.manager.revisionOf(message.messageId);

      expect(yield* completeQueuedMessageDelivery(message, deliveryRevision, undefined)).toBe(
        "removed",
      );

      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(acknowledgedThreadMessagesAtom)).toEqual([message]);
    }),
  );

  it.effect("clears an error about the delivered message but keeps one about another message", () =>
    Effect.gen(function* () {
      const threadKey = "environment-1:thread-1";
      const retried = queuedMessage({ messageId: "message-retried", text: "retried" });
      yield* Effect.promise(() => harness.manager.enqueue(retried));
      setThreadComposerError(threadKey, "could not be restored", retried.messageId);

      yield* completeQueuedMessageDelivery(
        retried,
        harness.manager.revisionOf(retried.messageId),
        undefined,
      );
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]).toBeUndefined();

      const other = queuedMessage({ messageId: "message-other", text: "other" });
      yield* Effect.promise(() => harness.manager.enqueue(other));
      setThreadComposerError(threadKey, "rejected", "message-rejected");

      yield* completeQueuedMessageDelivery(
        other,
        harness.manager.revisionOf(other.messageId),
        undefined,
      );
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.message).toBe("rejected");
    }),
  );
});

describe("thread outbox follow-ups behind a rejected creation", () => {
  it.effect("folds them into the task draft the rejected creation is restored into", () =>
    Effect.gen(function* () {
      const creation: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "rejected-creation", text: "Original prompt" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      const followUp = {
        ...queuedMessage({
          messageId: "follow-up",
          text: "Also cover the empty state",
          fileUri: "file:///documents/supaterm-composer-attachments/follow-up.pdf",
        }),
        createdAt: "2026-08-24T12:01:00.000Z",
      };
      yield* Effect.promise(() => harness.manager.enqueue(creation));
      yield* Effect.promise(() => harness.manager.enqueue(followUp));

      expect(yield* restoreRejectedQueuedMessage(creation, "rejected by server")).toBe("restored");

      expect(
        composerDrafts.getComposerDraftSnapshot("new-task:restored-rejected-creation"),
      ).toMatchObject({
        text: "Original prompt\n\nAlso cover the empty state",
        attachments: followUp.attachments,
      });
      expect(remainingMessages()).toEqual([]);
      expect(harness.removePersistedFile).not.toHaveBeenCalled();
    }),
  );

  it.effect("takes folded follow-ups back out with the task when its removal fails", () =>
    Effect.gen(function* () {
      const creation: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "rejected-creation-retry", text: "Original prompt" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      const followUp = {
        ...queuedMessage({ messageId: "follow-up-retry", text: "Also cover the empty state" }),
        createdAt: "2026-08-24T12:01:00.000Z",
      };
      yield* Effect.promise(() => harness.manager.enqueue(creation));
      yield* Effect.promise(() => harness.manager.enqueue(followUp));
      const removeSpy = vi
        .spyOn(harness.manager, "remove")
        .mockRejectedValueOnce(new Error("storage unavailable"));

      try {
        expect(yield* restoreRejectedQueuedMessage(creation, "rejected by server")).toBe("retry");
        expect(remainingMessages().map((message) => message.messageId)).toEqual([
          creation.messageId,
          followUp.messageId,
        ]);
        expect(appAtomRegistry.get(pendingThreadCreationOutcomesAtom)).toEqual({});

        expect(yield* restoreRejectedQueuedMessage(creation, "rejected by server")).toBe(
          "restored",
        );
        expect(
          composerDrafts.getComposerDraftSnapshot("new-task:restored-rejected-creation-retry").text,
        ).toBe("Original prompt\n\nAlso cover the empty state");
        expect(remainingMessages()).toEqual([]);
      } finally {
        removeSpy.mockRestore();
      }
    }),
  );

  it.effect("keeps a follow-up's content in the draft when it cannot leave the queue", () =>
    Effect.gen(function* () {
      const creation: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "rejected-creation-stuck", text: "Original prompt" }),
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      const followUp = {
        ...queuedMessage({ messageId: "follow-up-stuck", text: "Also cover the empty state" }),
        createdAt: "2026-08-24T12:01:00.000Z",
      };
      yield* Effect.promise(() => harness.manager.enqueue(creation));
      yield* Effect.promise(() => harness.manager.enqueue(followUp));
      const remove = harness.manager.remove.bind(harness.manager);
      const removeSpy = vi
        .spyOn(harness.manager, "remove")
        .mockImplementation((message, ...rest) =>
          message.messageId === followUp.messageId
            ? Promise.reject(new Error("storage unavailable"))
            : remove(message, ...rest),
        );

      try {
        expect(yield* restoreRejectedQueuedMessage(creation, "rejected by server")).toBe(
          "restored",
        );
        expect(
          composerDrafts.getComposerDraftSnapshot("new-task:restored-rejected-creation-stuck").text,
        ).toBe("Original prompt\n\nAlso cover the empty state");
        expect(remainingMessages().map((message) => message.messageId)).toEqual([
          followUp.messageId,
        ]);
      } finally {
        removeSpy.mockRestore();
      }
    }),
  );
  it.effect("folds a follow-up queued while the restore runs", () =>
    Effect.gen(function* () {
      const creation: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "rejected-creation-late", text: "Original prompt" }),
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      const followUp = {
        ...queuedMessage({ messageId: "follow-up-early", text: "Also cover the empty state" }),
        createdAt: "2026-08-24T12:01:00.000Z",
      };
      const lateFollowUp = {
        ...queuedMessage({ messageId: "follow-up-late", text: "And the error state" }),
        createdAt: "2026-08-24T12:02:00.000Z",
      };
      yield* Effect.promise(() => harness.manager.enqueue(creation));
      yield* Effect.promise(() => harness.manager.enqueue(followUp));
      const remove = harness.manager.remove.bind(harness.manager);
      const removeSpy = vi
        .spyOn(harness.manager, "remove")
        .mockImplementation(async (message, ...rest) => {
          if (message.messageId === creation.messageId) await harness.manager.enqueue(lateFollowUp);
          return remove(message, ...rest);
        });

      try {
        expect(yield* restoreRejectedQueuedMessage(creation, "rejected by server")).toBe(
          "restored",
        );
        expect(
          composerDrafts.getComposerDraftSnapshot("new-task:restored-rejected-creation-late").text,
        ).toBe("Original prompt\n\nAlso cover the empty state\n\nAnd the error state");
        expect(remainingMessages()).toEqual([]);
      } finally {
        removeSpy.mockRestore();
      }
    }),
  );
});

describe("thread outbox recovery rollback", () => {
  it("preserves inline context from setup edits when reopening a failed task", async () => {
    const message = queuedMessage({ messageId: "failed-context", text: "Original prompt" });
    const sourceKey = `${message.environmentId}:${message.threadId}`;
    const targetKey = "new-task:restored-failed-context";
    const record = {
      version: 1 as const,
      kind: "mention" as const,
      contextId: ComposerContextId.make("setup-file"),
      label: "Checkout.tsx",
      path: "src/Checkout.tsx",
    };
    const context = { version: 1 as const, records: [record] };
    const text = "[Checkout.tsx](supaterm-context://v1/mention/setup-file)";
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      [targetKey]: { text: message.text, attachments: [] },
      [sourceKey]: { text, context, attachments: [] },
    });
    await recoverFailedThreadDraft(message);
    expect(composerDrafts.getComposerDraftSnapshot(targetKey)).toMatchObject({
      text: `Original prompt\n\n${text}`,
      context,
    });
    expect(composerDrafts.getComposerDraftSnapshot(sourceKey).context).toBeUndefined();
  });

  it("reopens a rejected task with setup edits and every attachment, even above the send cap", async () => {
    const message = queuedMessage({ messageId: "failed-setup", text: "Original prompt" });
    const sourceKey = `${message.environmentId}:${message.threadId}`;
    const targetKey = "new-task:restored-failed-setup";
    const files = Array.from(
      { length: 10 },
      (_, index) =>
        queuedMessage({
          messageId: `attachment-${index}`,
          text: "",
          fileUri: `file:///file-${index}`,
        }).attachments[0]!,
    );
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      [targetKey]: { text: message.text, attachments: files.slice(0, 8) },
      [sourceKey]: { text: "Please include tests", attachments: files.slice(8) },
    });
    await recoverFailedThreadDraft(message);
    expect(composerDrafts.getComposerDraftSnapshot(targetKey)).toMatchObject({
      text: "Original prompt\n\nPlease include tests",
      attachments: files,
    });
    expect(composerDrafts.getComposerDraftSnapshot(sourceKey)).toMatchObject({
      text: "",
      attachments: [],
    });
    await recoverFailedThreadDraft(message);
    expect(composerDrafts.getComposerDraftSnapshot(targetKey).text).toBe(
      "Original prompt\n\nPlease include tests",
    );
  });

  it.effect("restores a rejected new task as its own draft for the project", () =>
    Effect.gen(function* () {
      const message: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "message-creation-restore", text: "new task text" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      yield* Effect.promise(() => harness.manager.enqueue(message));

      expect(yield* restoreRejectedQueuedMessage(message, "rejected by server")).toBe("restored");

      expect(
        composerDrafts.getComposerDraftSnapshot(`new-task:restored-${message.messageId}`),
      ).toMatchObject({
        text: message.text,
        attachments: message.attachments,
        modelSelection: message.modelSelection,
        project: {
          environmentId: message.environmentId,
          projectId: message.creation!.projectId,
          createdAt: message.createdAt,
        },
      });
      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(threadComposerErrorsAtom)).toEqual({});
      expect(
        appAtomRegistry.get(pendingThreadCreationOutcomesAtom)[
          `${message.environmentId}:${message.threadId}`
        ],
      ).toEqual({ kind: "failed", message, reason: "rejected by server" });
    }),
  );

  it.effect("drops an earlier recovery error once a rejected new task is restored", () =>
    Effect.gen(function* () {
      const message: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "message-creation-retried", text: "new task text" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      yield* Effect.promise(() => harness.manager.enqueue(message));
      harness.draftFile.setWriteError(new Error("disk full"));
      expect(yield* restoreRejectedQueuedMessage(message, "rejected by server")).toBe("retry");
      const threadKey = `${message.environmentId}:${message.threadId}`;
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[threadKey]?.messageId).toBe(
        message.messageId,
      );

      harness.draftFile.setWriteError(null);
      expect(yield* restoreRejectedQueuedMessage(message, "rejected by server")).toBe("restored");

      expect(appAtomRegistry.get(threadComposerErrorsAtom)).toEqual({});
      expect(appAtomRegistry.get(pendingThreadCreationOutcomesAtom)[threadKey]?.kind).toBe(
        "failed",
      );
    }),
  );

  it.effect("keeps a failed outcome until its thread screen consumes it", () =>
    Effect.gen(function* () {
      const message: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "message-creation-kept", text: "new task text" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      yield* Effect.promise(() => harness.manager.enqueue(message));
      yield* restoreRejectedQueuedMessage(message, "rejected by server");

      const key = `${message.environmentId}:${message.threadId}`;
      expect(appAtomRegistry.get(pendingThreadCreationOutcomesAtom)[key]?.kind).toBe("failed");

      clearPendingThreadCreationOutcome(key);
      expect(appAtomRegistry.get(pendingThreadCreationOutcomesAtom)[key]).toBeUndefined();
    }),
  );

  it.effect("rolls a failed recovery merge back so the retry cannot duplicate the text", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-restore", text: "queued text" });
      const draftKey = `${message.environmentId}:${message.threadId}`;
      appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
        [draftKey]: { text: "typed offline", attachments: [] },
      });
      yield* Effect.promise(() => harness.manager.enqueue(message));

      harness.draftFile.setWriteError(new Error("disk full"));
      expect(yield* restoreRejectedQueuedMessage(message, "too large")).toBe("retry");

      expect(composerDrafts.getComposerDraftSnapshot(draftKey).text).toBe("typed offline");
      expect(remainingMessages()).toEqual([message]);

      harness.draftFile.setWriteError(null);
      expect(yield* restoreRejectedQueuedMessage(message, "too large")).toBe("restored");

      expect(composerDrafts.getComposerDraftSnapshot(draftKey).text).toBe(
        "typed offline\n\nqueued text",
      );
      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[draftKey]?.message).toBe("too large");
    }),
  );

  it.effect("keeps text typed while a failed recovery merge was persisting", () =>
    Effect.gen(function* () {
      const message = queuedMessage({
        messageId: "message-typed-mid-restore",
        text: "queued text",
      });
      const draftKey = `${message.environmentId}:${message.threadId}`;
      appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
        [draftKey]: { text: "typed offline", attachments: [] },
      });
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const unsubscribe = appAtomRegistry.subscribe(composerDrafts.composerDraftsAtom, (drafts) => {
        if (drafts[draftKey]?.text === "typed offline\n\nqueued text") {
          unsubscribe();
          queueMicrotask(() =>
            composerDrafts.setComposerDraftText(draftKey, "typed offline\n\nqueued text, again"),
          );
        }
      });

      harness.draftFile.setWriteError(new Error("disk full"));
      expect(yield* restoreRejectedQueuedMessage(message, "too large")).toBe("retry");

      expect(composerDrafts.getComposerDraftSnapshot(draftKey).text).toBe("typed offline, again");
      expect(remainingMessages()).toEqual([message]);
    }),
  );
});

describe("queued voice message transcription", () => {
  const voiceMessage = (): QueuedThreadMessage => ({
    ...queuedMessage({ messageId: "voice-1", text: "" }),
    dispatchMode: "queue",
    voice: { durationMs: 3_000, language: "en-US", extension: ".m4a" },
  });
  const transcriber = (transcribe: (uri: string) => Promise<string>) => ({
    prepare: async () => ({ locale: "en-US", transcribe }),
  });
  const enqueue = (message: QueuedThreadMessage) =>
    Effect.promise(() => harness.manager.enqueue(message));

  it.effect(
    "replaces the recording with its transcript under the same ids, then drops the audio",
    () =>
      Effect.gen(function* () {
        const message = voiceMessage();
        yield* enqueue(message);
        const transcribe = vi.fn(async (_uri: string) => "ship it");

        expect(yield* handled(transcribeQueuedVoiceMessage(message, transcriber(transcribe)))).toBe(
          true,
        );

        expect(transcribe.mock.calls.map(([uri]) => uri)).toEqual([
          "file:///documents/thread-outbox-audio/voice-1.m4a",
        ]);
        const { voice: _, ...text } = message;
        expect(remainingMessages()).toEqual([{ ...text, text: "ship it" }]);
        expect(harness.releaseRecordings).toHaveBeenCalledOnce();
      }),
  );

  it.effect("keeps a photo upload that finishes while the voice message is transcribing", () =>
    Effect.gen(function* () {
      const photo = {
        type: "image" as const,
        id: "photo",
        name: "photo.png",
        mimeType: "image/png",
        sizeBytes: 3,
        previewUri: "file:///photo.png",
        fileUri: "file:///photo.png",
      };
      const message = { ...voiceMessage(), attachments: [photo] };
      yield* enqueue(message);
      const uploaded = {
        ...photo,
        uploadedAttachmentId: "uploaded-photo",
        uploadEnvironmentId: message.environmentId,
      };
      yield* transcribeQueuedVoiceMessage(
        message,
        transcriber(async () => {
          await recordQueuedAttachmentUploads(message.messageId, [uploaded]);
          return "Explain this photo";
        }),
      );
      expect(remainingMessages()).toMatchObject([
        { messageId: message.messageId, text: "Explain this photo", attachments: [uploaded] },
      ]);
    }),
  );

  it.effect("holds a silent or missing recording for the user and keeps its audio", () =>
    Effect.gen(function* () {
      const silent = voiceMessage();
      yield* enqueue(silent);
      yield* transcribeQueuedVoiceMessage(
        silent,
        transcriber(async () => " "),
      );
      expect(remainingMessages()).toEqual([{ ...silent, failure: "No speech was detected." }]);

      appAtomRegistry.set(harness.manager.queuedMessagesByThreadKeyAtom, {});
      harness.audioExists = false;
      const missing = { ...voiceMessage(), messageId: MessageId.make("voice-2") };
      yield* enqueue(missing);
      const transcribe = vi.fn(async (_uri: string) => "never");
      yield* transcribeQueuedVoiceMessage(missing, transcriber(transcribe));
      expect(transcribe).not.toHaveBeenCalled();
      expect(remainingMessages()).toEqual([
        { ...missing, failure: "The recording is missing. Record it again." },
      ]);
      expect(harness.releaseRecordings).not.toHaveBeenCalled();
    }),
  );

  it.effect("retries a dropped request without touching the queued recording", () =>
    Effect.gen(function* () {
      const message = voiceMessage();
      yield* enqueue(message);
      const dropped = transcribeQueuedVoiceMessage(
        message,
        transcriber(async () => {
          throw new Error("Socket is not connected");
        }),
      );

      expect(yield* handled(dropped)).toBe(false);
      expect(remainingMessages()).toEqual([message]);
    }),
  );

  it.effect("holds a recording whose transcription choice is gone", () =>
    Effect.gen(function* () {
      const message = voiceMessage();
      yield* enqueue(message);
      yield* holdQueuedMessage(message, "Your transcription choice changed.");
      expect(remainingMessages()).toEqual([
        { ...message, failure: "Your transcription choice changed." },
      ]);
    }),
  );
});
