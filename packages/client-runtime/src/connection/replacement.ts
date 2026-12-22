import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { ConnectionCatalogEntry } from "./catalog.ts";
import type * as ConnectionDriver from "./driver.ts";
import type { ConnectionAttemptError } from "./model.ts";

type Lease = ConnectionDriver.EnvironmentConnectionLease;
type Progress = ConnectionDriver.ConnectionDriverProgress;

interface Replacement {
  readonly scope: Scope.Closeable;
  readonly fiber: Fiber.Fiber<Lease, ConnectionAttemptError>;
  readonly progress: SubscriptionRef.SubscriptionRef<ReadonlyArray<Progress>>;
  /** Connected to move a live session to a better route. */
  readonly upgrade: boolean;
}

const connectedLease = ({ fiber }: Replacement) => {
  const exit = fiber.pollUnsafe();
  return exit !== undefined && Exit.isSuccess(exit) ? exit.value : undefined;
};

/**
 * Holds at most one connection to take over from the current session: one opened while that
 * session is on probation, or a better route that already works. Each handover between the slot
 * and its owner is uninterruptible, so the session either stays in the slot or is closed by
 * whoever took it.
 */
export const makeReplacementSlot = Effect.fnUntraced(function* (
  connect: ConnectionDriver.ConnectionDriver["Service"]["connect"],
) {
  const owner = yield* Effect.scope;
  const slot = yield* Ref.make(Option.none<Replacement>());

  const close = (replacement: Replacement, exit: Exit.Exit<unknown, unknown>) =>
    Fiber.interrupt(replacement.fiber).pipe(Effect.andThen(Scope.close(replacement.scope, exit)));

  const closeHeld = Option.match({
    onNone: () => Effect.void,
    onSome: (replacement: Replacement) => close(replacement, Exit.void),
  });

  const open = Effect.fnUntraced(function* (
    entry: ConnectionCatalogEntry,
    options: ConnectionDriver.ConnectOptions,
    upgrade: boolean,
  ) {
    const scope = yield* Scope.fork(owner);
    const progress = yield* SubscriptionRef.make<ReadonlyArray<Progress>>([]);
    const fiber = yield* Effect.forkIn(
      connect(
        entry,
        (next) => SubscriptionRef.update(progress, (seen) => [...seen, next]),
        options,
      ).pipe(Scope.provide(scope), Effect.interruptible),
      owner,
    );
    return { scope, fiber, progress, upgrade } satisfies Replacement;
  });

  const discard = Ref.getAndSet(slot, Option.none()).pipe(
    Effect.flatMap(closeHeld),
    Effect.uninterruptible,
  );

  /** Closes the connection `start` opened, and leaves a better route that took its place. */
  const discardStarted = (fiber: Replacement["fiber"]) =>
    Ref.modify(slot, (held) =>
      Option.isSome(held) && held.value.fiber === fiber && !held.value.upgrade
        ? [held, Option.none<Replacement>()]
        : [Option.none<Replacement>(), held],
    ).pipe(Effect.flatMap(closeHeld), Effect.uninterruptible);

  const start = Effect.fn("EnvironmentSupervisor.startReplacement")(function* (
    entry: ConnectionCatalogEntry,
    options: ConnectionDriver.ConnectOptions,
  ) {
    const held = yield* Ref.get(slot);
    if (Option.isSome(held) && held.value.upgrade) return held.value.fiber;
    yield* discard;
    const replacement = yield* open(entry, options, false);
    yield* Ref.set(slot, Option.some(replacement));
    return replacement.fiber;
  }, Effect.uninterruptible);

  /**
   * Connects a better route outside the slot, so a failure touches nothing, then puts it in the
   * slot ahead of whatever is there. Ends "abandoned" when the session it was meant for is gone.
   */
  const upgrade = (
    entry: ConnectionCatalogEntry,
    options: ConnectionDriver.ConnectOptions,
    target: { readonly current: Effect.Effect<boolean>; readonly gone: Effect.Effect<unknown> },
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const replacement = yield* open(entry, options, true);
        yield* restore(Effect.raceFirst(Fiber.await(replacement.fiber), target.gone)).pipe(
          Effect.onInterrupt(() => close(replacement, Exit.void)),
        );
        const connected = connectedLease(replacement) !== undefined;
        const current = yield* target.current;
        if (!connected || !current) {
          yield* close(replacement, Exit.void);
          return current ? ("failed" as const) : ("abandoned" as const);
        }
        const superseded = yield* Ref.getAndSet(slot, Option.some(replacement));
        yield* closeHeld(superseded).pipe(Effect.forkIn(owner));
        return "connected" as const;
      }),
    ).pipe(Effect.withSpan("EnvironmentSupervisor.upgradeRoute"));

  /** What the slot holds now; `connected` means `adopt` returns without waiting. */
  const held = Ref.get(slot).pipe(
    Effect.map(
      Option.match({
        onNone: () => ({ connected: false, upgrade: false }),
        onSome: (replacement) => ({
          connected: connectedLease(replacement) !== undefined,
          upgrade: replacement.upgrade,
        }),
      }),
    ),
  );

  /**
   * Moves the replacement into the caller's scope and waits for it, replaying
   * its progress so the caller's state and setup budget match a fresh connect.
   */
  const adopt = Effect.fnUntraced(function* (
    reportProgress: (progress: Progress) => Effect.Effect<void>,
  ) {
    const taken = yield* Effect.acquireRelease(Ref.getAndSet(slot, Option.none()), (taken, exit) =>
      Option.isSome(taken) ? close(taken.value, exit) : Effect.void,
    );
    if (Option.isNone(taken)) return undefined;
    const connected = connectedLease(taken.value);
    if (connected !== undefined) return connected;
    let replayed = 0;
    const replay = SubscriptionRef.changes(taken.value.progress).pipe(
      Stream.runForEach((seen) =>
        Effect.forEach(seen.slice(replayed), reportProgress, { discard: true }).pipe(
          Effect.andThen(
            Effect.sync(() => {
              replayed = seen.length;
            }),
          ),
        ),
      ),
    );
    const exit = yield* Effect.raceFirst(
      Fiber.await(taken.value.fiber),
      replay.pipe(Effect.andThen(Effect.never)),
    );
    return Exit.isSuccess(exit) ? exit.value : undefined;
  });

  return { start, upgrade, held, adopt, discard, discardStarted };
});
