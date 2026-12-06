import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as PendingDoneScripts from "./PendingDoneScripts.ts";

// Building the layer reads the database as a server start does.
const restart = Effect.service(PendingDoneScripts.PendingDoneScripts).pipe(
  Effect.provide(PendingDoneScripts.layer),
);

describe("PendingDoneScripts", () => {
  it.effect("keeps a queued Done script across restarts until it is cleared", () =>
    Effect.gen(function* () {
      const queued = ThreadId.make("queued");
      const started = ThreadId.make("started");
      const remarked = ThreadId.make("remarked");
      const older = DateTime.makeUnsafe("2026-01-02T00:00:00.000Z");
      const newer = DateTime.makeUnsafe("2026-01-03T00:00:00.000Z");
      const pending = yield* restart;
      yield* pending.enqueue(queued, older);
      yield* pending.enqueue(started, older);
      yield* pending.enqueue(remarked, older);
      yield* pending.enqueue(remarked, newer);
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

      // A run that ends without starting the script keeps the worktree until a run clears it.
      yield* afterRestart.track(queued)(Effect.void);
      assert.isTrue(afterRestart.has(queued));
      yield* afterRestart.clear(queued, older);
      assert.isFalse(afterRestart.has(queued));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
  );
});
