import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@supaterm/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PendingDoneScripts from "./PendingDoneScripts.ts";

// Building the layer reads the database as a server start does.
const restart = Effect.service(PendingDoneScripts.PendingDoneScripts).pipe(
  Effect.provide(PendingDoneScripts.layer),
);

describe("PendingDoneScripts", () => {
  it.effect("continues protecting a worktree when the durable dequeue fails", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("dequeue-failed");
      const doneAt = DateTime.makeUnsafe("2026-01-02T00:00:00.000Z");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO pending_done_scripts (thread_id, done_at)
        VALUES (${threadId}, ${DateTime.formatIso(doneAt)})`;
      const pending = yield* restart;
      yield* sql`
        CREATE TRIGGER reject_dequeue BEFORE DELETE ON pending_done_scripts
        BEGIN SELECT RAISE(ABORT, 'dequeue failed'); END
      `;
      yield* pending.clear(threadId, doneAt);
      assert.isTrue(yield* pending.isPersisted(threadId));
      assert.isTrue(pending.isQueued(threadId, doneAt));
      assert.isTrue(pending.has(threadId));

      yield* sql`DROP TRIGGER reject_dequeue`;
      yield* pending.clear(threadId, doneAt);
      assert.isFalse(yield* pending.isPersisted(threadId));
      assert.isFalse(pending.has(threadId));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
  );

  it.effect("keeps a queued Done script across restarts until it is cleared", () =>
    Effect.gen(function* () {
      const queued = ThreadId.make("queued");
      const started = ThreadId.make("started");
      const remarked = ThreadId.make("remarked");
      const older = DateTime.makeUnsafe("2026-01-02T00:00:00.000Z");
      const newer = DateTime.makeUnsafe("2026-01-03T00:00:00.000Z");
      const sql = yield* SqlClient.SqlClient;
      // The Done mark's projection write queues it, as `thread.marked-done` does.
      const markDone = (threadId: ThreadId, doneAt: DateTime.Utc) => sql`
        INSERT INTO pending_done_scripts (thread_id, done_at)
        VALUES (${threadId}, ${DateTime.formatIso(doneAt)})
        ON CONFLICT (thread_id) DO UPDATE SET done_at = excluded.done_at
      `;
      const pending = yield* restart;
      for (const threadId of [queued, started, remarked]) {
        yield* markDone(threadId, older);
        assert.isTrue(yield* pending.enqueue(threadId, older));
      }
      yield* markDone(remarked, newer);
      assert.isTrue(yield* pending.enqueue(remarked, newer));
      // A move deleted the row before its Done mark was handled: it must not be queued again.
      const moved = ThreadId.make("moved");
      assert.isFalse(yield* pending.enqueue(moved, older));
      assert.isFalse(pending.has(moved));
      yield* pending.clear(started, older);
      // A run for the older Done mark must not clear the newer one.
      yield* pending.clear(remarked, older);

      const afterRestart = yield* restart;
      assert.deepEqual(
        afterRestart.unstarted.map((script) => [
          script.threadId,
          DateTime.formatIso(script.doneAt),
        ]),
        [
          [queued, DateTime.formatIso(older)],
          [remarked, DateTime.formatIso(newer)],
        ],
      );
      assert.isTrue(afterRestart.has(queued));
      assert.isFalse(afterRestart.has(started));
      assert.isTrue(afterRestart.isQueued(remarked, newer));
      assert.isFalse(afterRestart.isQueued(remarked, older));

      // A run that ends without starting the script keeps the worktree until a run clears it.
      yield* afterRestart.track(queued)(Effect.void);
      assert.isTrue(afterRestart.has(queued));
      yield* afterRestart.clear(queued, older);
      assert.isFalse(afterRestart.has(queued));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
  );
});
