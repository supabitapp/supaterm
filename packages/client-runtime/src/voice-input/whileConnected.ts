import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

/** How long a request may still answer once another session has replaced the one it started on. */
const REPLACED_SESSION_GRACE_MS = 15_000;

/**
 * Runs a request that ends with the transport session it started on. Transcription may take many
 * minutes, so its timeout alone leaves a request on a dead socket hanging. A replaced session can
 * mean a dead socket or a move to a better route, so the request gets a moment to finish.
 */
export async function whileConnected<A>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly sessionAtom: Atom.Atom<AsyncResult.AsyncResult<Option.Option<unknown>, unknown>>;
  readonly signal?: AbortSignal | undefined;
  readonly disconnected: () => Error;
  readonly run: (signal: AbortSignal) => Promise<A>;
}): Promise<A> {
  const { registry, sessionAtom, signal, disconnected, run } = input;
  let lost = false;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const lose = () => {
    lost = true;
    abort();
  };
  let session: unknown = null;
  const unsubscribe = registry.subscribe(
    sessionAtom,
    (result) => {
      const current = Option.getOrNull(AsyncResult.getOrElse(result, () => Option.none()));
      if (session === null) session = current;
      else if (current === null) lose();
      // oxlint-disable-next-line effecttsgo/global-timers -- Clients call this outside an Effect runtime.
      else if (current !== session) grace ??= setTimeout(lose, REPLACED_SESSION_GRACE_MS);
    },
    { immediate: true },
  );
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    return await run(controller.signal);
  } catch (error) {
    throw lost && !signal?.aborted ? disconnected() : error;
  } finally {
    unsubscribe();
    clearTimeout(grace);
    signal?.removeEventListener("abort", abort);
  }
}
