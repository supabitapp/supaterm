import {
  EventId,
  GuestMessageId,
  GuestShareId,
  MessageId,
  RunId,
  TurnItemId,
} from "@supaterm/contracts/baseSchemas";
import { ChatAttachmentId } from "@supaterm/contracts/chatAttachment";
import type { GuestShareView, GuestStreamEvent } from "@supaterm/contracts/guestStream";
import type { OrchestrationV2TurnItem } from "@supaterm/contracts/orchestrationV2";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadProjectionFixture } from "../../test-fixtures";
import {
  applyGuestStreamEvent,
  createGuestAttachmentUrls,
  initialGuestStreamState,
  queuedGuestMessages,
  type GuestStreamState,
} from "./guestStream.logic";

const view: GuestShareView = {
  shareId: GuestShareId.make("share-1"),
  title: "Fix login",
  expiresAt: "2026-10-24T00:00:00.000Z",
  access: "send",
  model: { driver: null, name: "gpt-5.4" },
};

const projection = makeThreadProjectionFixture();
const now = DateTime.makeUnsafe("2026-10-23T10:00:00.000Z");

const base = {
  threadId: projection.thread.id,
  runId: RunId.make("run-1"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: now,
  completedAt: now,
  updatedAt: now,
} as const;

const reply = (id: string, text: string): OrchestrationV2TurnItem => ({
  ...base,
  id: TurnItemId.make(id),
  type: "assistant_message",
  messageId: MessageId.make(id),
  text,
  streaming: false,
});

const guestMessageRow = (id: string, guestMessageId: GuestMessageId): OrchestrationV2TurnItem => ({
  ...base,
  id: TurnItemId.make(id),
  type: "user_message",
  createdBy: "user",
  creationSource: "web",
  messageId: MessageId.make(id),
  inputIntent: "turn_start",
  text: "Why?",
  context: { version: 1, records: [], guest: { guestMessageId, name: "Sam", text: "Why?" } },
  attachments: [],
});

const snapshot = (snapshotSequence = 1): GuestStreamEvent => ({
  type: "thread",
  item: { kind: "snapshot", snapshotSequence, projection },
});

const itemEvent = (sequence: number, item: OrchestrationV2TurnItem): GuestStreamEvent => ({
  type: "thread",
  item: {
    kind: "event",
    sequence,
    event: {
      id: EventId.make(`event-${sequence}`),
      type: "turn-item.updated",
      threadId: projection.thread.id,
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: projection.thread.providerInstanceId,
      occurredAt: now,
      payload: item,
    },
  },
});

const apply = (events: ReadonlyArray<GuestStreamEvent>, state = initialGuestStreamState) =>
  events.reduce<GuestStreamState>(applyGuestStreamEvent, state);

const itemIds = (state: GuestStreamState) =>
  state.projection?.visibleTurnItems.map((row) => row.item.id) ?? [];

describe("applyGuestStreamEvent", () => {
  it("builds the thread from the snapshot and applies each later event once", () => {
    const once = apply([{ type: "view", view }, snapshot(1), itemEvent(2, reply("a1", "Hi"))]);
    expect(itemIds(once)).toEqual(["a1"]);
    // A replayed or older event changes nothing.
    expect(apply([itemEvent(2, reply("a1", "Changed"))], once)).toBe(once);
  });

  it("merges older pages in front, only for the cursor the thread is at", () => {
    const windowed: GuestStreamEvent = {
      type: "thread",
      item: {
        kind: "snapshot",
        snapshotSequence: 1,
        projection,
        historyCursor: "cursor-1",
        hasMoreHistory: true,
      },
    };
    const page = (id: string, nextCursor: string | null) => ({
      snapshotSequence: 1,
      items: [
        {
          position: 0,
          visibility: "local" as const,
          sourceThreadId: projection.thread.id,
          sourceItemId: TurnItemId.make(id),
          item: reply(id, "Earlier"),
        },
      ],
      nextCursor,
      hasMoreHistory: nextCursor !== null,
    });
    const live = apply([windowed, itemEvent(2, reply("a1", "Hi"))]);
    expect(live.historyCursor).toBe("cursor-1");
    // A page fetched before a reconnect moved the cursor changes nothing.
    const stale = { type: "history-page" as const, cursor: "cursor-0", page: page("old", null) };
    expect(applyGuestStreamEvent(live, stale)).toBe(live);
    const merged = applyGuestStreamEvent(live, {
      type: "history-page",
      cursor: "cursor-1",
      page: page("o1", null),
    });
    expect(itemIds(merged)).toEqual(["o1", "a1"]);
    expect(merged.historyCursor).toBeNull();
  });

  it("replaces the thread on a new snapshot, as after a reconnect", () => {
    const before = apply([snapshot(1), itemEvent(2, reply("a1", "Hi")), { type: "ended" }]);
    const after = apply([snapshot(1)], { ...before, ended: false });
    expect(itemIds(after)).toEqual([]);
  });
});

describe("queuedGuestMessages", () => {
  it("shows a guest's message until the run it waits for puts it in the transcript", () => {
    const runId = RunId.make("run-queued");
    const queued = GuestMessageId.make("share-1:queued");
    const waiting = {
      runs: [
        {
          id: runId,
          threadId: projection.thread.id,
          ordinal: 2,
          providerInstanceId: projection.thread.providerInstanceId,
          modelSelection: projection.thread.modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("m-queued"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "queued" as const,
          requestedAt: now,
          startedAt: null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      ],
      messages: [
        {
          id: MessageId.make("m-queued"),
          threadId: projection.thread.id,
          runId,
          nodeId: null,
          role: "user" as const,
          createdBy: "user" as const,
          creationSource: "web" as const,
          text: "Message from a guest",
          context: {
            version: 1 as const,
            records: [],
            guest: { guestMessageId: queued, name: "Guest", text: "Why?" },
          },
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      ],
    };
    expect(queuedGuestMessages(waiting, [])).toEqual([
      { id: queued, text: "Why?", attachments: [] },
    ]);
    const placed = {
      position: 0,
      visibility: "local" as const,
      sourceThreadId: projection.thread.id,
      sourceItemId: TurnItemId.make("m-queued"),
      item: guestMessageRow("m-queued", queued),
    };
    expect(queuedGuestMessages(waiting, [placed])).toEqual([]);
  });
});

describe("createGuestAttachmentUrls", () => {
  const rowOf = (item: OrchestrationV2TurnItem, position: number) => ({
    position,
    visibility: "local" as const,
    sourceThreadId: projection.thread.id,
    sourceItemId: item.id,
    item,
  });

  const userWithAttachments = (id: string, attachmentIds: ReadonlyArray<string>) =>
    rowOf(
      {
        ...base,
        id: TurnItemId.make(id),
        type: "user_message",
        createdBy: "user",
        creationSource: "web",
        messageId: MessageId.make(id),
        inputIntent: "turn_start",
        text: "Look",
        attachments: attachmentIds.map((attId) => ({
          type: "image" as const,
          id: ChatAttachmentId.make(attId),
          name: `${attId}.png`,
          mimeType: "image/png",
          sizeBytes: 100,
        })),
      },
      0,
    );

  it("keeps Map identity across streaming ticks until a URL changes", () => {
    const urls: Record<string, string> = { "att-1": "blob:one" };
    const filesNow = () => ({
      url: (path: string) => urls[new URL(path, "https://guest").searchParams.get("id")!],
    });
    const resolveUrls = createGuestAttachmentUrls();
    const files = filesNow();
    const rows = (text: string) => [
      userWithAttachments("u1", ["att-1", "att-2"]),
      rowOf(reply("a1", text), 1),
    ];
    const first = resolveUrls(rows("Hel"), files);
    expect([...first]).toEqual([["att-1", "blob:one"]]);
    expect(resolveUrls(rows("Hello"), files)).toBe(first);

    urls["att-2"] = "blob:two";
    expect(resolveUrls(rows("Hello"), filesNow()).size).toBe(2);
  });
});
