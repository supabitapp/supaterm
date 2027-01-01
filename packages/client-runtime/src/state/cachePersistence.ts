import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ConnectionWakeups from "../connection/wakeups.ts";

/**
 * For caches every environment saves once it is live. At launch those saves all encode at the same
 * time, right when the first screen draws and slower environments still connect. An app closed
 * before then saves at once, or a quick look at it would leave the next launch the old rows.
 */
export const SAVE_AFTER_LAUNCH = "4 seconds";

// Do not debounce upstream: its consumer can retain an older snapshot during a save.
export const runCachePersistence = Effect.fn("runCachePersistence")(function* <A, E, R>(
  queue: Queue.Queue<A>,
  persist: (value: A) => Effect.Effect<void, E, R>,
  interval: Duration.Input = "10 seconds",
  firstSaveAfter: Duration.Input = "500 millis",
) {
  // The OS may end a backgrounded app before a throttled write runs, so going to
  // the background cuts the current wait short.
  const backgrounded = yield* Queue.sliding<void>(1);
  const wakeups = yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups);
  if (Option.isSome(wakeups)) {
    yield* wakeups.value.changes.pipe(
      Stream.filter((reason) => reason === "application-background"),
      Stream.runForEach(() => Queue.offer(backgrounded, undefined)),
      Effect.forkScoped,
    );
  }
  const wait = (duration: Duration.Input) =>
    Queue.take(backgrounded).pipe(Effect.timeoutOrElse({ duration, orElse: () => Effect.void }));

  let next = yield* Queue.take(queue);
  const { appState } = Option.getOrElse(wakeups, () => ({ appState: undefined }));
  yield* Effect.raceFirst(wait(firstSaveAfter), ConnectionWakeups.awaitAppClosed(appState));
  next = Option.getOrElse(yield* Queue.poll(queue), () => next);
  while (true) {
    yield* persist(next);
    yield* wait(interval);
    next = yield* Queue.take(queue);
  }
});
