import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";

const poolSize = Number(HostProcess.Environment.defaultValue().UV_THREADPOOL_SIZE ?? 4);
const slots = Semaphore.makeUnsafe(Number.isInteger(poolSize) ? Math.max(1, poolSize - 1) : 3);

export const withSlot = <A, E, R>(operation: Effect.Effect<A, E, R>) =>
  slots.withPermit(Effect.uninterruptible(operation));

export const read = <A, E>(operation: Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(
    Effect.forkDetach(withSlot(operation), { startImmediately: true }),
    Fiber.join,
    (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
  );

export const readPromise = <A>(operation: () => Promise<A>) => read(Effect.promise(operation));

export const run = async <A>(operation: () => Promise<A>, signal?: AbortSignal) => {
  await Effect.runPromise(slots.take(1), { signal });
  try {
    signal?.throwIfAborted();
    return await operation();
  } finally {
    Effect.runSync(slots.release(1));
  }
};
