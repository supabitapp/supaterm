import { RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";

import { THREAD_SNAPSHOT_IDLE_TTL_MS } from "../src/state/threadRetention.ts";
import * as Story from "../testkit/story/Story.ts";

const { Shell, Thread } = Story;
const { THREAD_ID } = Thread;
const THREAD = Thread.projection({ title: "Cached thread" });

const paginatedServerConfig = {
  threadResumeCompletionMarker: true,
  threadSnapshotPagination: true,
} as const;

describe("Spec: Thread Detail State, History Paging, and Deferred Turn Resolution", () => {
  it.effect(
    "retains warm thread data across remounts and aborts in-flight history loads on unmount",
    () => {
      const box = Thread.box("env-thread-warm-retention", {
        serverConfig: paginatedServerConfig,
      });

      return Story.make({ name: "thread-warm-retention-and-abort", hosts: [box] })(
        Thread.open(box, {
          initialItems: (input) =>
            input.afterSequence === undefined
              ? [Thread.snapshot(7, THREAD, { historyCursor: "older-1", hasMoreHistory: true })]
              : [],
          history: "deferred",
        }),

        Thread.mount(box, THREAD_ID),
        Thread.acceptSub(box, { without: ["afterSequence"] }),
        Thread.push(box, Thread.titleEvent(THREAD, 8, "Retained title"), Thread.synced()),
        Thread.await(box, THREAD_ID, { status: "live", title: "Retained title" }),
        Thread.remember(box, THREAD_ID, "before-remount"),

        Thread.unmount(box, THREAD_ID),
        Thread.awaitSubClosed(box),
        Thread.mount(box, THREAD_ID),
        Thread.expect(box, THREAD_ID, { sameProjectionAs: "before-remount" }),
        Thread.acceptSub(box, { match: { afterSequence: 8 } }),
        Thread.expectHost(box, {
          boundedRequests: 0,
          threadLoads: 1,
          subs: { opened: 2, active: 1 },
        }),
        Thread.push(box, Thread.synced()),
        Thread.await(box, THREAD_ID, { status: "live" }),

        Thread.loadEarlier(box, THREAD_ID, { as: "older" }),
        Thread.acceptHistoryLoad(box, { as: "older" }),
        Thread.await(box, THREAD_ID, { history: { loading: true } }),
        Thread.unmount(box, THREAD_ID),
        Thread.awaitSubClosed(box),
        Thread.awaitHistoryAborted(box, "older"),
        Thread.awaitTask(box, "older"),

        Thread.mount(box, THREAD_ID),
        Thread.acceptSub(box, { match: { afterSequence: 8 } }),
        Thread.expect(box, THREAD_ID, { history: { loading: false } }),
        Thread.loadEarlier(box, THREAD_ID, { as: "retried" }),
        Thread.acceptHistoryLoad(box, { as: "retried", cursor: "older-1" }),
        Thread.expectHost(box, { boundedRequests: 0 }),
        Thread.unmount(box, THREAD_ID),
        Thread.awaitSubClosed(box),
        Thread.awaitHistoryAborted(box, "retried"),
        Thread.awaitTask(box, "retried"),
        Thread.expectHost(box, { subs: { opened: 3, active: 0 } }),
      );
    },
  );

  it.effect(
    "removes the saved copy of a deleted thread, open or not, and keeps an archived thread's",
    () => {
      const box = Shell.box("env-thread-deleted-copy", { serverConfig: paginatedServerConfig });
      const closed = ThreadId.make("thread-deleted-while-closed");
      const open = ThreadId.make("thread-deleted-while-open");
      const archived = ThreadId.make("thread-archived");
      const read = (threadId: ThreadId) => [
        Thread.mount(box, threadId),
        Thread.acceptSub(box, { match: { threadId } }),
        Thread.push(box, Thread.snapshot(7, Thread.projection({ threadId })), Thread.synced()),
        Thread.await(box, threadId, { status: "live" }),
      ];
      const leave = (threadId: ThreadId) => [
        Thread.unmount(box, threadId),
        Thread.awaitSubClosed(box),
        Story.settle(),
      ];
      const expectSaved = (...threadIds: ReadonlyArray<ThreadId>) =>
        Story.do(`saved copies: ${threadIds.join(", ")}`, (state) => {
          expect(
            [...state.storage.threadCache.values()].map((saved) => saved.projection.thread.id),
          ).toEqual(threadIds);
        });

      return Story.make({ name: "thread-deleted-copy", hosts: [box] })(
        Thread.open(box),
        Shell.open(box),
        Shell.acceptSub(box),
        Shell.push(box, Shell.snapshot(7), Shell.synced()),
        Shell.expectLive(box, { sequence: 7 }),

        ...read(closed),
        ...leave(closed),
        ...read(archived),
        ...leave(archived),
        expectSaved(closed, archived),
        Shell.push(
          box,
          Shell.threadRemoved(8, archived),
          Shell.threadRemoved(9, closed, { deleted: true }),
        ),
        Shell.expectLive(box, { sequence: 9 }),
        Story.settle(),
        expectSaved(archived),

        // The reader leaves before its own delete event arrives.
        ...read(open),
        Shell.push(box, Shell.threadRemoved(10, open, { deleted: true })),
        Shell.expectLive(box, { sequence: 10 }),
        Story.settle(),
        ...leave(open),
        expectSaved(archived),
      );
    },
  );

  it.effect(
    "opens from bounded socket snapshots without HTTP and merges older history pages",
    () => {
      const box = Thread.box("env-thread-socket-snapshot", {
        serverConfig: paginatedServerConfig,
      });
      const olderItem = Thread.workItem("socket-fallback-older-item", null, 1, {
        title: "Earlier command",
        input: "pwd",
        output: "/workspace",
      });

      return Story.make({ name: "thread-socket-snapshot", hosts: [box] })(
        Thread.open(box, { history: "deferred" }),
        Thread.mount(box, THREAD_ID),
        Thread.acceptSub(box, { without: ["afterSequence"] }),
        Thread.push(
          box,
          Thread.snapshot(12, THREAD, {
            historyCursor: "socket-older-1",
            hasMoreHistory: true,
            latestLocalTurnOrdinal: 4,
          }),
          Thread.synced(),
        ),
        Thread.await(box, THREAD_ID, {
          status: "live",
          history: { historyCursor: "socket-older-1" },
        }),

        Thread.loadEarlier(box, THREAD_ID, { as: "older" }),
        Thread.acceptHistoryLoad(box, { as: "older", cursor: "socket-older-1" }),
        Thread.resolveHistoryLoad(
          box,
          { snapshotSequence: 12, items: [olderItem], nextCursor: null, hasMoreHistory: false },
          "older",
        ),
        Thread.awaitTask(box, "older", { expect: "loaded" }),
        Thread.await(box, THREAD_ID, {
          visibleItems: [olderItem.id],
          history: {
            historyCursor: null,
            hasMoreHistory: false,
            loading: false,
            error: null,
            expanded: true,
            latestLocalTurnOrdinal: 4,
          },
        }),
        Thread.expectHost(box, { boundedRequests: 0 }),
        Thread.unmount(box, THREAD_ID),
        Thread.awaitSubClosed(box),
      );
    },
  );

  it.effect(
    "orders mixed replay batches around a replacement snapshot and advances the resume cursor",
    () => {
      const box = Thread.box("env-thread-replay-batch", {
        serverConfig: paginatedServerConfig,
      });
      const batchThreadId = ThreadId.make("thread-replay-batch");
      const batchThread = Thread.projection({ threadId: batchThreadId, title: "Cached thread" });

      return Story.make({ name: "thread-mixed-replay-batch", hosts: [box] })(
        Thread.open(box, {
          initialItems: (input) =>
            input.afterSequence === undefined ? [Thread.snapshot(7, batchThread)] : [],
        }),
        Thread.mount(box, batchThreadId),
        Thread.acceptSub(box),
        Thread.push(
          box,
          Thread.titleEvent(batchThread, 8, "Before snapshot"),
          Thread.snapshot(20, batchThread, {
            historyCursor: "older-batch",
            hasMoreHistory: true,
            latestLocalTurnOrdinal: 10,
          }),
          Thread.titleEvent(batchThread, 21, "After snapshot"),
          Thread.titleEvent(batchThread, 19, "Stale replay"),
          Thread.synced(),
        ),
        Thread.await(box, batchThreadId, {
          status: "live",
          title: "After snapshot",
          history: { historyCursor: "older-batch", latestLocalTurnOrdinal: 10 },
        }),
        Thread.unmount(box, batchThreadId),
        Thread.awaitSubClosed(box),

        Thread.mount(box, batchThreadId),
        Thread.acceptSub(box, { match: { afterSequence: 21 } }),
        Thread.expectHost(box, { boundedRequests: 0 }),
        Thread.unmount(box, batchThreadId),
        Thread.awaitSubClosed(box),
      );
    },
  );

  it.effect(
    "expands a targeted deferred run while concurrent reconcilePendingWork settles running items",
    () => {
      const box = Thread.box("env-deferred-targeted-jump");
      const runs = [1, 2, 3, 4, 5].map((index) => Thread.deferredRun(`jump-${index}`, index * 200));
      const backgroundRunning = Thread.workItem("item-bg-running", runs[0]!.runId, 1200, {
        status: "running",
      });
      const backgroundCompleted = Thread.workItem("item-bg-running", runs[0]!.runId, 1200);
      const initialProjection = Thread.projection({
        messages: runs.map((run) => run.final.message),
        turnItems: [...runs.flatMap((run) => [run.anchor, run.final.item]), backgroundRunning],
      });

      return Story.make({ name: "deferred-targeted-jump-and-reconcile", hosts: [box] })(
        Thread.open(box, {
          bounded: () => Thread.boundedSnapshot(20, initialProjection, 1200),
          history: (url) => {
            const matched = runs.find((run) => run.cursor === url.searchParams.get("cursor"));
            return matched === undefined
              ? Thread.httpStatus(404, "Not found")
              : Thread.historyPage(20, [matched.expandedAnchor, matched.mid.item], {
                  messages: [matched.mid.message],
                  deferredTurn: true,
                  gate: "run1",
                });
          },
          initialItems: () => [Thread.synced()],
          getTurnItem: (itemId) => (itemId === backgroundRunning.id ? backgroundCompleted : null),
        }),
        Thread.openLive(box, THREAD_ID),
        Thread.acceptSub(box),

        Thread.loadEarlier(box, THREAD_ID, {
          as: "jump1",
          throughEntryId: "msg-jump-1-mid",
          range: { detach: true, runId: runs[0]!.runId },
        }),
        Thread.awaitGate(box, "run1"),
        Thread.expect(box, THREAD_ID, { history: { loading: true } }),

        Thread.reconcilePendingWork(box, THREAD_ID),
        Thread.expect(box, THREAD_ID, {
          history: { loading: true },
          itemStatus: { [backgroundRunning.id]: "completed" },
        }),
        Thread.expectHost(box, { getTurnItemCalls: [backgroundRunning.id] }),

        Thread.releaseGate(box, "run1"),
        Thread.awaitTask(box, "jump1", { expect: "loaded" }),
        Thread.expectHost(box, {
          historyCount: 1,
          lastHistoryParams: {
            view: "work",
            cursor: "cursor-jump-1",
            throughEntryId: "item-jump-1-anchor",
          },
        }),
        Thread.expect(box, THREAD_ID, {
          history: { loading: false, error: null },
          visibleItemsPrefix: ["item-jump-1-anchor", "item-jump-1-mid", "item-jump-1-final"],
          messagesInclude: ["msg-jump-1-mid"],
          expandedItems: ["item-jump-1-anchor"],
          itemStatus: { [backgroundRunning.id]: "completed" },
          deferredItems: [
            "item-jump-2-anchor",
            "item-jump-3-anchor",
            "item-jump-4-anchor",
            "item-jump-5-anchor",
          ],
        }),
      );
    },
  );

  it.effect(
    "caps untargeted deferred-turn jumps at 2 folds, retries 503s, and stops after exhausting folds",
    () => {
      const box = Thread.box("env-deferred-untargeted-jumps");
      const runs = [2, 3, 4, 5].map((index) => Thread.deferredRun(`jump-${index}`, index * 200));
      const initialProjection = Thread.projection({
        messages: runs.map((run) => run.final.message),
        turnItems: runs.flatMap((run) => [run.anchor, run.final.item]),
      });
      let failRun3Once = true;

      return Story.make({ name: "deferred-untargeted-jumps", hosts: [box] })(
        Thread.open(box, {
          bounded: () => Thread.boundedSnapshot(20, initialProjection, 1200),
          history: (url) => {
            const matched = runs.find((run) => run.cursor === url.searchParams.get("cursor"));
            if (matched === undefined) return Thread.httpStatus(404, "Not found");
            if (matched.cursor === "cursor-jump-3" && failRun3Once) {
              failRun3Once = false;
              return Thread.httpStatus(503, "Unavailable");
            }
            return Thread.historyPage(20, [matched.expandedAnchor, matched.mid.item], {
              messages: [matched.mid.message],
              deferredTurn: true,
            });
          },
          initialItems: () => [Thread.synced()],
        }),
        Thread.openLive(box, THREAD_ID),
        Thread.acceptSub(box),

        Thread.loadEarlier(box, THREAD_ID, {
          throughEntryId: "msg-jump-3-mid",
          range: { detach: true },
          expect: "loaded",
        }),
        Thread.expectHost(box, { historyCursors: ["cursor-jump-5", "cursor-jump-4"] }),
        Thread.expect(box, THREAD_ID, {
          history: { loading: false },
          deferredItems: ["item-jump-2-anchor", "item-jump-3-anchor"],
        }),

        Thread.loadEarlier(box, THREAD_ID, {
          throughEntryId: "msg-jump-3-mid",
          range: { detach: true },
          expect: "error",
        }),
        Thread.loadEarlier(box, THREAD_ID, {
          throughEntryId: "msg-jump-3-mid",
          range: { detach: true },
          expect: "loaded",
        }),
        Thread.expectHost(box, {
          historyCursors: ["cursor-jump-5", "cursor-jump-4", "cursor-jump-3", "cursor-jump-3"],
        }),
        Thread.expect(box, THREAD_ID, {
          messagesInclude: ["msg-jump-3-mid"],
          deferredItems: ["item-jump-2-anchor"],
        }),

        Thread.loadEarlier(box, THREAD_ID, {
          throughEntryId: "msg-does-not-exist",
          range: { detach: true },
          expect: "noop",
        }),
        Thread.expectHost(box, {
          historyCursors: [
            "cursor-jump-5",
            "cursor-jump-4",
            "cursor-jump-3",
            "cursor-jump-3",
            "cursor-jump-2",
          ],
        }),
        Thread.expect(box, THREAD_ID, {
          history: { loading: false, error: null },
          deferredItems: [],
        }),
        Thread.loadEarlier(box, THREAD_ID, {
          throughEntryId: "msg-does-not-exist",
          range: { detach: true },
          expect: "noop",
        }),
        Thread.expectHost(box, { historyCount: 5 }),
      );
    },
  );

  it.effect(
    "aborts an in-flight deferred jump cleanly when a replacement WS snapshot arrives",
    () => {
      const box = Thread.box("env-deferred-replace");
      const replaceThreadId = ThreadId.make("thread-deferred-replace");
      const replaceRun = Thread.deferredRun("replace", 200, { threadId: replaceThreadId });
      const initialProjection = Thread.projection({
        threadId: replaceThreadId,
        messages: [replaceRun.final.message],
        turnItems: [replaceRun.anchor, replaceRun.final.item],
      });
      const replacementProjection = Thread.projection({
        threadId: replaceThreadId,
        messages: [replaceRun.final.message],
        turnItems: [replaceRun.final.item],
      });

      return Story.make({ name: "deferred-replace-snapshot-abort", hosts: [box] })(
        Thread.open(box, {
          bounded: () => Thread.boundedSnapshot(20, initialProjection, 360),
          history: () =>
            Thread.historyPage(20, [replaceRun.expandedAnchor, replaceRun.mid.item], {
              threadId: replaceThreadId,
              messages: [replaceRun.mid.message],
              deferredTurn: true,
              gate: "replace",
            }),
          initialItems: () => [Thread.synced()],
        }),
        Thread.openLive(box, replaceThreadId),
        Thread.acceptSub(box),
        Thread.loadEarlier(box, replaceThreadId, {
          as: "replaceJump",
          throughEntryId: "msg-replace-mid",
          range: { detach: true },
        }),
        Thread.awaitGate(box, "replace"),
        Thread.push(box, Thread.snapshot(25, replacementProjection)),
        Thread.await(box, replaceThreadId, { visibleItems: [replaceRun.final.item.id] }),
        Thread.releaseGate(box, "replace"),
        Thread.awaitTask(box, "replaceJump", { expect: "noop" }),
        Thread.expect(box, replaceThreadId, {
          history: { loading: false, error: null },
          visibleItems: [replaceRun.final.item.id],
        }),
      );
    },
  );

  it.effect.each([
    { location: "in", inWindow: true },
    { location: "outside", inWindow: false },
  ])(
    "expands a fold $location the reloaded window after downgrading to legacy history",
    ({ inWindow }) => {
      const box = Thread.box("env-downgrade-window");
      const windowThreadId = ThreadId.make("thread-downgrade-window");
      const deferredCursor = Thread.cursor(windowThreadId, {
        si: "item-window-work-2",
        p: 3,
        dt: true,
      });
      const legacyCursor = Thread.cursor(windowThreadId, { si: "item-window-work-2", p: 3 });
      const olderCursor = Thread.cursor(windowThreadId, { si: "item-window-newer", p: 5 });
      const windowRun = Thread.deferredRun("window", 1, {
        threadId: windowThreadId,
        cursor: deferredCursor,
        legacyCursor,
        itemCount: 3,
        lastOrdinal: 3,
        midOffset: 1,
        finalOffset: 3,
      });
      const windowWork2 = Thread.workItem("item-window-work-2", windowRun.runId, 3, {
        threadId: windowThreadId,
      });
      const newerRunId = RunId.make("run-window-newer");
      const newerItem = Thread.workItem("item-window-newer", newerRunId, 5, {
        threadId: windowThreadId,
      });
      const newerReply = Thread.turnMessage(
        "item-window-newer-reply",
        "msg-window-newer",
        newerRunId,
        6,
        "Newer.",
        windowThreadId,
      );
      const initialProjection = Thread.projection({
        threadId: windowThreadId,
        messages: [windowRun.final.message, newerReply.message],
        turnItems: [windowRun.anchor, windowRun.final.item, newerItem, newerReply.item],
      });
      const legacyItems = [windowRun.legacyAnchor!, windowRun.mid.item, windowRun.final.item];
      const legacyMessages = [windowRun.mid.message, windowRun.final.message];
      const reloadedProjection = Thread.projection({
        threadId: windowThreadId,
        messages: [...(inWindow ? legacyMessages : []), newerReply.message],
        turnItems: [...(inWindow ? legacyItems : []), newerItem, newerReply.item],
      });
      const reloadCursor = inWindow ? "earlier-cursor" : olderCursor;

      return Story.make({ name: "downgrade-window-recovery", hosts: [box] })(
        Thread.open(box, {
          bounded: (url) => {
            const withoutDeferTurns = url.searchParams.get("deferTurns") !== "1";
            return Thread.boundedSnapshot(
              40,
              withoutDeferTurns ? reloadedProjection : initialProjection,
              6,
              {
                historyCursor: withoutDeferTurns ? reloadCursor : null,
                hasMoreHistory: withoutDeferTurns,
              },
            );
          },
          history: (url) => {
            const cursor = url.searchParams.get("cursor");
            if (cursor === deferredCursor || cursor === legacyCursor) {
              return Thread.historyPage(40, [windowRun.expandedAnchor, windowWork2], {
                threadId: windowThreadId,
              });
            }
            if (cursor === olderCursor) {
              return Thread.historyPage(40, legacyItems, {
                threadId: windowThreadId,
                messages: legacyMessages,
                nextCursor: "earlier-cursor",
                hasMoreHistory: true,
              });
            }
            return Thread.historyPage(40, [], { threadId: windowThreadId });
          },
          initialItems: () => [Thread.synced()],
        }),
        Thread.openLive(box, windowThreadId),
        Thread.loadEarlier(box, windowThreadId, {
          workAnchorId: windowRun.anchorId,
          expect: "loaded",
        }),
        Thread.expectHost(box, {
          boundedDeferTurns: ["1", null],
          historyCursors: inWindow
            ? [deferredCursor, legacyCursor]
            : [deferredCursor, olderCursor, legacyCursor],
        }),
        Thread.expect(box, windowThreadId, {
          visibleItems: [
            "item-window-anchor",
            "item-window-mid",
            "item-window-work-2",
            "item-window-final",
            "item-window-newer",
            "item-window-newer-reply",
          ],
          messages: ["msg-window-mid", "msg-window-final", "msg-window-newer"],
          expandedItems: ["item-window-anchor"],
        }),
        Thread.loadEarlier(box, windowThreadId, { expect: "loaded" }),
        Thread.expectHost(box, {
          lastHistoryParams: { cursor: "earlier-cursor", deferTurns: null },
        }),
      );
    },
  );

  it.effect(
    "ignores a stale downgrade-reload 404 after a newer WS snapshot replaces the thread",
    () => {
      const box = Thread.box("env-downgrade-stale-404");
      const staleThreadId = ThreadId.make("thread-downgrade-stale-404");
      const staleRun = Thread.deferredRun("stale404", 1, {
        threadId: staleThreadId,
        itemCount: 2,
        lastOrdinal: 2,
        finalOffset: 2,
      });
      const restored = Thread.turnMessage(
        "item-stale404-restored",
        "msg-stale404-restored",
        staleRun.runId,
        4,
        "Restored.",
        staleThreadId,
      );
      const initialProjection = Thread.projection({
        threadId: staleThreadId,
        messages: [staleRun.final.message],
        turnItems: [staleRun.anchor, staleRun.final.item],
      });
      const restoredProjection = Thread.projection({
        threadId: staleThreadId,
        messages: [restored.message],
        turnItems: [restored.item],
      });

      return Story.make({ name: "downgrade-stale-404", hosts: [box] })(
        Thread.open(box, {
          bounded: (url) =>
            url.searchParams.get("deferTurns") !== "1"
              ? Thread.httpJson(
                  404,
                  {
                    _tag: "EnvironmentResourceNotFoundError",
                    code: "not_found",
                    reason: "thread_not_found",
                    traceId: "trace-stale-downgrade-404",
                  },
                  { gate: "reload" },
                )
              : Thread.boundedSnapshot(50, initialProjection, 3),
          history: () =>
            Thread.historyPage(50, [staleRun.expandedAnchor], { threadId: staleThreadId }),
          initialItems: () => [Thread.synced()],
        }),
        Thread.openLive(box, staleThreadId),
        Thread.acceptSub(box),
        Thread.loadEarlier(box, staleThreadId, { as: "expand", workAnchorId: staleRun.anchorId }),
        Thread.awaitGate(box, "reload"),
        Thread.push(box, Thread.snapshot(51, restoredProjection)),
        Thread.await(box, staleThreadId, { turnItems: [restored.item.id] }),
        Thread.releaseGate(box, "reload"),
        Thread.awaitTask(box, "expand", { expect: "noop" }),
        Thread.expect(box, staleThreadId, {
          notStatus: "deleted",
          turnItems: ["item-stale404-restored"],
        }),
        Thread.expectHost(box, { threadRemoves: 0 }),
      );
    },
  );

  it.effect(
    "rewinds sequence under applyLock, invalidates prior stream attempt, and replays missed events on resubscribe",
    () => {
      const box = Thread.box("env-downgrade-rewind");
      const rewindThreadId = ThreadId.make("thread-downgrade-rewind");
      const rewindRun = Thread.deferredRun("rewind", 1, {
        threadId: rewindThreadId,
        itemCount: 3,
        lastOrdinal: 3,
        midOffset: 1,
        finalOffset: 3,
      });
      const bgRunning1 = Thread.workItem("item-rewind-bg-1", rewindRun.runId, 5, {
        threadId: rewindThreadId,
        status: "running",
      });
      const bgCompleted1 = Thread.workItem("item-rewind-bg-1", rewindRun.runId, 5, {
        threadId: rewindThreadId,
      });
      const bgRunning2 = Thread.workItem("item-rewind-bg-2", rewindRun.runId, 6, {
        threadId: rewindThreadId,
        status: "running",
      });

      const initialProjection = Thread.projection({
        threadId: rewindThreadId,
        activeRunId: "run-rewind-active",
        messages: [rewindRun.final.message],
        turnItems: [rewindRun.anchor, rewindRun.final.item, bgRunning1, bgRunning2],
      });
      const reloadedProjection = Thread.projection({
        threadId: rewindThreadId,
        activeRunId: "run-rewind-active",
        messages: [rewindRun.mid.message, rewindRun.final.message],
        turnItems: [
          rewindRun.expandedAnchor,
          rewindRun.mid.item,
          rewindRun.final.item,
          bgRunning1,
          bgRunning2,
        ],
      });
      const [event11, event12, event13, event14] = [11, 12, 13, 14].map((seq, idx) =>
        Thread.workItemEvent(
          rewindThreadId,
          rewindRun.runId,
          seq,
          `item-rewind-live-${seq}`,
          7 + idx,
        ),
      );
      const replayableEvents = [event11!, event12!, event13!] as const;

      return Story.make({ name: "downgrade-sequence-rewind", hosts: [box] })(
        Thread.open(box, {
          bounded: (url) =>
            url.searchParams.get("deferTurns") !== "1"
              ? Thread.boundedSnapshot(10, reloadedProjection, 6, { signal: "reloadResolved" })
              : Thread.boundedSnapshot(10, initialProjection, 6),
          history: () =>
            Thread.historyPage(10, [rewindRun.expandedAnchor], { threadId: rewindThreadId }),
          getTurnItem: (itemId) => (itemId === bgRunning1.id ? bgCompleted1 : bgRunning2),
          initialItems: (input, attempt) => {
            if (attempt === 1) return [Thread.synced()];
            const afterSequence = input.afterSequence ?? 0;
            const replayed = replayableEvents.filter(
              (item) => item.kind === "event" && item.sequence > afterSequence,
            );
            return [...replayed, Thread.synced()];
          },
          gateStorageLoad: { threadId: rewindThreadId, gate: "lock", skipFirst: 1 },
        }),
        Thread.openLive(box, rewindThreadId),
        Thread.acceptSub(box, { as: "first" }),
        Thread.await(box, rewindThreadId, { sequence: 10 }),

        Thread.pushOn(box, "first", event11!),
        Thread.pushOn(box, "first", event12!),
        Thread.await(box, rewindThreadId, { sequence: 12 }),

        Thread.reconcilePendingWork(box, rewindThreadId, { as: "reconcile" }),
        Thread.awaitGate(box, "lock"),
        Thread.loadEarlier(box, rewindThreadId, { as: "expand", workAnchorId: rewindRun.anchorId }),
        Thread.awaitGate(box, "reloadResolved"),
        Story.advance(0),
        Thread.pushOn(box, "first", event13!, Thread.synced()),
        Thread.awaitAcks(box, "first", 4),

        Thread.releaseGate(box, "lock"),
        Thread.awaitTask(box, "reconcile"),
        Thread.awaitTask(box, "expand", { expect: "loaded" }),

        Thread.acceptSub(box, { as: "second" }),
        Thread.await(box, rewindThreadId, {
          status: "live",
          minSequence: 13,
          visibleItemsInclude: [
            "item-rewind-mid",
            "item-rewind-live-11",
            "item-rewind-live-12",
            "item-rewind-live-13",
          ],
        }),
        Thread.expectHost(box, {
          subscribeInputs: [
            { afterSequence: 10, acceptDeferredTurns: true },
            { afterSequence: 10, acceptDeferredTurns: undefined },
          ],
        }),

        Thread.pushOn(box, "second", event14!),
        Thread.await(box, rewindThreadId, {
          status: "live",
          sequence: 14,
          visibleItemsInclude: ["item-rewind-live-14"],
        }),
      );
    },
  );
});

describe("Thread detail readers", () => {
  const box = Thread.box("thread-readers", { serverConfig: paginatedServerConfig });
  const readers = (name: string) => Story.make({ name, hosts: [box] });
  const sync = () => [
    Thread.acceptSub(box),
    Thread.push(box, Thread.snapshot(8, THREAD), Thread.synced()),
    Thread.await(box, THREAD_ID, { status: "live", projection: THREAD }),
  ];
  const close = () => [Thread.unmount(box), Thread.awaitSubClosed(box)];

  it.effect("holds all detail readers until a pending creation can load", () =>
    readers("pending-creation")(
      Thread.open(box),
      Thread.setCanLoad(box, THREAD_ID, false),
      Thread.mount(box, THREAD_ID, "threadAtom"),
      Thread.mount(box, THREAD_ID, "queuedCountAtom"),
      Thread.mount(box, THREAD_ID, "subagentsSourceAtom"),
      Thread.awaitReaderIdle(box, THREAD_ID),
      Thread.expect(box, THREAD_ID, { status: "empty" }),
      Thread.expectHost(box, { subs: { opened: 0 }, threadLoads: 0 }),
      Thread.setCanLoad(box, THREAD_ID, true),
      ...sync(),
      Thread.expectHost(box, { subs: { active: 1 }, threadLoads: 1 }),
    ),
  );

  it.effect("recovers when pending creation is discovered after a missing snapshot", () =>
    readers("missing-then-created")(
      Thread.open(box, {
        bounded: () =>
          Thread.httpJson(404, {
            _tag: "EnvironmentResourceNotFoundError",
            code: "not_found",
            reason: "thread_not_found",
            traceId: "missing-thread",
          }),
      }),
      Thread.mount(box),
      Thread.acceptSub(box),
      Thread.rejectMissing(box, THREAD_ID),
      Story.advance("250 millis"),
      Thread.await(box, THREAD_ID, { status: "deleted" }),
      Thread.expectHost(box, { boundedRequests: 1 }),
      Thread.setCanLoad(box, THREAD_ID, false),
      Thread.await(box, THREAD_ID, { status: "empty" }),
      Thread.setCanLoad(box, THREAD_ID, true),
      ...sync(),
      Thread.expectHost(box, { boundedRequests: 1, threadLoads: 2, subs: { opened: 2 } }),
    ),
  );

  it.effect("shares a stream until the last detail reader unmounts", () =>
    readers("shared-detail")(
      Thread.open(box),
      Thread.mount(box, THREAD_ID, "visibleTurnItemsAtom"),
      ...sync(),
      Thread.mount(box, THREAD_ID, "statusAtom"),
      Thread.unmount(box, THREAD_ID, "visibleTurnItemsAtom"),
      Thread.expectHost(box, { subs: { opened: 1, active: 1 } }),
      Thread.unmount(box, THREAD_ID, "statusAtom"),
      Thread.awaitSubClosed(box),
      Thread.expectHost(box, { subs: { active: 0 } }),
    ),
  );

  it.effect("resumes cached thread data after the raw atom is collected", () =>
    readers("thread-weak-cache")(
      Thread.open(box),
      Thread.mount(box),
      ...sync(),
      Thread.remember(box, THREAD_ID, "latest"),
      ...close(),
      Thread.collectRawAtom(box, THREAD_ID),
      Thread.mount(box),
      Thread.expect(box, THREAD_ID, { sameProjectionAs: "latest" }),
      Thread.acceptSub(box, { match: { afterSequence: 8 } }),
      Thread.expectHost(box, { threadLoads: 1 }),
      ...close(),
    ),
  );

  const warmCache = () => [Thread.mount(box), ...sync(), ...close()];
  const expectColdRead = () => [
    Thread.mount(box),
    Thread.acceptSub(box),
    Thread.expectHost(box, { threadLoads: 2 }),
    ...close(),
  ];

  it.effect("reads from disk again in another registry", () =>
    readers("thread-cache-registry")(
      Thread.open(box),
      ...warmCache(),
      Story.Client.restart(),
      Story.Client.awaitConnected(box),
      Thread.replaceRegistry(box),
      ...expectColdRead(),
    ),
  );

  it.effect("reads from disk again after five idle minutes", () =>
    readers("thread-cache-expiry")(
      Thread.open(box),
      ...warmCache(),
      Story.advance(THREAD_SNAPSHOT_IDLE_TTL_MS + 1),
      ...expectColdRead(),
    ),
  );

  it.effect.each([1, 16, 500])(
    "publishes once per RPC batch for frames of %i messages",
    (batchSize) =>
      readers("thread-message-batches")(
        Thread.open(box),
        Thread.mount(box),
        Thread.acceptSub(box),
        Thread.push(box, Thread.snapshot(7, THREAD), Thread.synced()),
        Thread.await(box, THREAD_ID, { status: "live" }),
        Thread.replayMessages(box, THREAD_ID, batchSize),
        ...close(),
        Thread.mount(box),
        Thread.acceptSub(box, { match: { afterSequence: 508 } }),
        ...close(),
      ),
  );
});
