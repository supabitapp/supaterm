import { describe, expect, it } from "vite-plus/test";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import { deriveThreadFeedPresentation } from "../../lib/threadActivity";
import * as DateTime from "effect/DateTime";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import {
  appendAcceptedThreadMessages,
  appendPendingThreadMessages,
  createPendingTurnAppender,
  createThreadFeedGrouping,
  retainPendingCreationAttachments,
  selectPendingAcknowledgedMessages,
} from "./pending-thread-feed";

const pending = (id: string): QueuedThreadMessage => ({
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make("thread"),
  messageId: MessageId.make(id),
  commandId: CommandId.make(id),
  text: id,
  attachments: [],
  createdAt: "2026-09-06T10:00:00.000Z",
});

describe("pending timeline messages", () => {
  it("keeps unchanged row identities while text streams and updates adjacent grouping", () => {
    const group = createThreadFeedGrouping();
    const [first, second, third] = appendPendingThreadMessages(
      [],
      [],
      [pending("first"), pending("second"), pending("third")],
    );
    if (first?.type !== "message" || second?.type !== "message" || third?.type !== "message") {
      throw new Error("Expected message rows");
    }
    const reply = {
      ...third,
      id: "reply",
      message: { ...third.message, role: "assistant" as const, text: "start" },
    };
    const initial = group([first, second, reply], {});
    const streamed = group(
      [first, second, { ...reply, message: { ...reply.message, text: "streamed" } }],
      {},
    );
    expect(streamed[0]).toBe(initial[0]);
    expect(streamed[1]).toBe(initial[1]);
    expect(streamed[2]).not.toBe(initial[2]);
    const appended = group([first, second, third, reply], {});
    expect(appended[0]).toBe(initial[0]);
    expect(appended[1]).not.toBe(initial[1]);
    expect(appended[1]?.userMessageGrouping.groupedWithNext).toBe(true);
    expect(appended[2]?.userMessageGrouping.groupedWithPrevious).toBe(true);
    const removed = group([first, second, reply], {});
    expect(removed[1]?.userMessageGrouping.groupedWithNext).toBe(false);
  });

  it("moves the assistant footer when a later answer arrives in the same run", () => {
    const group = createThreadFeedGrouping();
    const [prompt] = appendPendingThreadMessages([], [], [pending("prompt")]);
    if (prompt?.type !== "message") throw new Error("Expected a prompt");
    const runId = RunId.make("run");
    const answer = (id: string) => ({
      type: "message" as const,
      id,
      createdAt: prompt.createdAt,
      message: { ...prompt.message, role: "assistant" as const, id: MessageId.make(id), runId },
    });
    const first = answer("first");
    const last = answer("last");
    const initial = group([prompt, first], {});
    const feed = [prompt, first, last];
    const appended = group(feed, {});
    expect(appended[0]).toBe(initial[0]);
    expect(appended[1]).not.toBe(initial[1]);
    expect(initial[1]?.terminalAssistant).toBe(true);
    expect(appended[1]?.terminalAssistant).toBe(false);
    expect(appended[2]?.terminalAssistant).toBe(true);

    const folded = group([prompt, first], { unfoldedFeed: feed });
    expect(folded[1]).toBe(appended[1]);
    const failed = group(feed, { failedRunIds: new Set([runId]) });
    expect(failed[1]).toBe(appended[1]);
    expect(failed[2]).not.toBe(appended[2]);
    expect(failed[2]?.failedRun).toBe(true);
  });

  it("keeps the assistant footer on the answer when an async message follows it", () => {
    const group = createThreadFeedGrouping();
    const [prompt] = appendPendingThreadMessages([], [], [pending("prompt")]);
    if (prompt?.type !== "message") throw new Error("Expected a prompt");
    const now = DateTime.makeUnsafe(prompt.createdAt);
    const reply = (id: string, delivery?: "async") => ({
      ...prompt,
      id,
      message: {
        ...prompt.message,
        role: "assistant" as const,
        id: MessageId.make(id),
        runId: RunId.make("run"),
        projectedItem: {
          position: 0,
          visibility: "local" as const,
          sourceThreadId: ThreadId.make("thread"),
          sourceItemId: TurnItemId.make(id),
          item: {
            id: TurnItemId.make(id),
            type: "assistant_message" as const,
            threadId: ThreadId.make("thread"),
            runId: RunId.make("run"),
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            messageId: MessageId.make(id),
            status: "completed" as const,
            title: null,
            text: id,
            streaming: false,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            ...(delivery ? { delivery } : {}),
          },
        },
      },
    });
    const rows = group([prompt, reply("answer"), reply("note", "async")], {});
    expect(rows.map((row) => row.terminalAssistant)).toEqual([false, true, false]);
  });

  it("gives the last reply to each prompt the footer when imported replies have no run", () => {
    const group = createThreadFeedGrouping();
    const [first, second] = appendPendingThreadMessages(
      [],
      [],
      [pending("first"), pending("second")],
    );
    if (first?.type !== "message" || second?.type !== "message") {
      throw new Error("Expected prompts");
    }
    const reply = (id: string) => ({
      type: "message" as const,
      id,
      createdAt: first.createdAt,
      message: {
        ...first.message,
        role: "assistant" as const,
        id: MessageId.make(id),
        runId: null,
      },
    });
    const rows = group(
      [first, reply("progress"), reply("first-answer"), second, reply("second-answer")],
      {},
    );
    expect(rows.filter((row) => row.terminalAssistant).map((row) => row.id)).toEqual([
      "first-answer",
      "second-answer",
    ]);
  });

  it("marks the synthetic creation prompt pending without duplicating it", () => {
    const queued = {
      ...pending("creation"),
      creation: {
        projectId: ProjectId.make("project"),
        workspaceMode: "local" as const,
        branch: "main",
        worktreePath: null,
      },
    };
    const prompt = appendPendingThreadMessages([], [], [queued])[0]!;
    const synthetic = { ...prompt, pendingMessage: undefined };
    const result = appendPendingThreadMessages([synthetic], [synthetic], [queued]);
    expect(result).toHaveLength(1);
    expect(result[0]?.pendingMessage).toEqual(queued);
    expect(result[0]?.acknowledged).toBe(false);

    // An audio-only prompt has no text to anchor before the server lists its recording.
    const accepted = appendAcceptedThreadMessages([], [queued], queued);
    expect(accepted.map((entry) => entry.id)).toEqual([queued.messageId]);
    expect(accepted[0]?.pendingMessage).toBe(queued);
    expect(accepted[0]?.acknowledged).toBe(true);
  });

  it("retains local preview sources through presentation until creation is delivered", () => {
    const attachment = {
      id: "local-image",
      type: "image" as const,
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 42,
      previewUri: "file:///draft/photo.png",
      fileUri: "file:///draft/photo.png",
    };
    const queued = { ...pending("creation"), attachments: [attachment] };
    const optimistic = appendPendingThreadMessages([], [], [queued])[0]!;
    const anchored = { ...optimistic, pendingMessage: undefined, draftAttachments: undefined };
    const feed = retainPendingCreationAttachments([anchored], queued);
    const presented = appendPendingThreadMessages(
      deriveThreadFeedPresentation(feed, null, new Set()),
      feed,
      [],
    );
    expect(presented[0]?.draftAttachments).toEqual([attachment]);
    expect(presented[0]?.pendingMessage).toBeUndefined();
    expect(retainPendingCreationAttachments([anchored], null)[0]?.draftAttachments).toBeUndefined();
    expect(anchored.draftAttachments).toBeUndefined();
  });

  it("keeps a queued creation editable until delivery, without duplicating the prompt", () => {
    const queued = pending("creation");
    const optimistic = appendPendingThreadMessages([], [], [queued])[0]!;
    const anchored = { ...optimistic, pendingMessage: undefined };
    const feed = retainPendingCreationAttachments([anchored], queued, true);
    const presented = appendPendingThreadMessages(feed, feed, [queued]);
    expect(presented).toHaveLength(1);
    expect(presented[0]?.pendingMessage).toBe(queued);
    expect(
      retainPendingCreationAttachments([anchored], queued, false)[0]?.pendingMessage,
    ).toBeUndefined();
  });

  it("keeps local preview sources on queued messages", () => {
    const attachment = {
      id: "local-pdf",
      type: "file" as const,
      name: "file.pdf",
      mimeType: "application/pdf",
      sizeBytes: 42,
      fileUri: "file:///draft/file.pdf",
    };
    const queued = { ...pending("queued"), attachments: [attachment] };
    expect(appendPendingThreadMessages([], [], [queued])[0]?.pendingMessage?.attachments).toEqual([
      attachment,
    ]);
  });

  it("keeps pending messages after newer agent activity in queue order", () => {
    const activity = {
      type: "thinking",
      runId: null,
      id: "thinking",
      createdAt: "2026-09-06T11:00:00.000Z",
    } as const;
    const entries = appendPendingThreadMessages(
      [activity],
      [],
      [pending("first"), pending("second")],
    );
    expect(entries.map((entry) => entry.id)).toEqual(["thinking", "first", "second"]);
    expect(entries[1]?.pendingMessage?.text).toBe("first");
  });

  it("reuses the message id and suppresses the pending copy when delivery appears", () => {
    const queued = pending("sent");
    const optimistic = appendPendingThreadMessages([], [], [queued])[0]!;
    const delivered = { ...optimistic, pendingMessage: undefined };
    expect(appendPendingThreadMessages([delivered], [delivered], [queued])).toEqual([delivered]);
    expect(appendPendingThreadMessages([], [delivered], [queued])).toEqual([]);
  });

  it("stops showing an acknowledged message once the thread catches up, even when the feed hides it", () => {
    // A rolled-back or cancelled queued run keeps its message in projection.messages
    // while its user_message item leaves the visible feed.
    const echoed = pending("rolled-back");
    // A bounded projection pages an applied message out; it must not come back as pending.
    const pagedOut = { ...pending("paged-out"), sequence: 40 };
    const waiting = { ...pending("waiting"), sequence: 50 };
    const shown = selectPendingAcknowledgedMessages([echoed, pagedOut, waiting], {
      threadKey: "env:thread",
      queuedMessages: [],
      sequence: 45,
      projectedMessages: [{ id: echoed.messageId }],
    });
    expect(shown).toEqual([waiting]);
    expect(appendPendingThreadMessages([], [], shown).map((entry) => entry.id)).toEqual([
      "waiting",
    ]);
  });

  it("leaves a held message on its own status line", () => {
    const appendTurn = createPendingTurnAppender();
    const held = appendPendingThreadMessages(
      [],
      [],
      [{ ...pending("held"), failure: "No speech was detected." }],
    );
    expect(appendTurn(held, { zen: false, dispatchingMessageId: null })).toBe(held);
  });
});
