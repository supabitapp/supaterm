import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

export interface QuiescenceTracker {
  readonly busy: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly waiting: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly enqueue: () => () => void;
}

const noopRelease = () => {};

const noopTracker: QuiescenceTracker = {
  busy: (effect) => effect,
  waiting: (effect) => effect,
  enqueue: () => noopRelease,
};

export class Quiescence extends Context.Reference<QuiescenceTracker>(
  "@supaterm/shared/Quiescence",
  {
    defaultValue: () => noopTracker,
  },
) {}

export interface QuiescenceSnapshot {
  readonly busy: number;
  readonly waiting: number;
  readonly queued: number;
}

export interface QuiescenceController {
  readonly tracker: QuiescenceTracker;
  readonly snapshot: () => QuiescenceSnapshot;
  readonly awaitIdle: Effect.Effect<void>;
}

export const makeController = (): QuiescenceController => {
  let busyCount = 0;
  let waitingCount = 0;
  let queuedCount = 0;
  let idleSignal: Deferred.Deferred<void> | undefined;

  const isIdle = () => queuedCount === 0 && busyCount <= waitingCount;

  const notifyIfIdle = () => {
    if (!isIdle() || idleSignal === undefined) return;
    const ready = idleSignal;
    idleSignal = undefined;
    Deferred.doneUnsafe(ready, Exit.void);
  };

  const tracker: QuiescenceTracker = {
    busy: (effect) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          busyCount += 1;
        }),
        () => effect,
        () =>
          Effect.sync(() => {
            busyCount = Math.max(0, busyCount - 1);
            notifyIfIdle();
          }),
      ),
    waiting: (effect) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          waitingCount += 1;
          notifyIfIdle();
        }),
        () => effect,
        () =>
          Effect.sync(() => {
            waitingCount = Math.max(0, waitingCount - 1);
          }),
      ),
    enqueue: () => {
      queuedCount += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        queuedCount = Math.max(0, queuedCount - 1);
        notifyIfIdle();
      };
    },
  };

  const awaitIdle = Effect.suspend(() => {
    if (isIdle()) return Effect.void;
    idleSignal ??= Deferred.makeUnsafe<void>();
    return Deferred.await(idleSignal);
  });

  return {
    tracker,
    snapshot: () => ({ busy: busyCount, waiting: waitingCount, queued: queuedCount }),
    awaitIdle,
  };
};
