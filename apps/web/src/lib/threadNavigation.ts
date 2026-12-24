import type { ScopedThreadRef } from "@supaterm/contracts/environment";

export function createThreadNavigation<Location, Args extends ReadonlyArray<unknown> = []>(input: {
  readonly getLocation: () => Location;
  readonly isReady: (threadRef: ScopedThreadRef) => boolean;
  readonly waitForThread: (threadRef: ScopedThreadRef, signal: AbortSignal) => Promise<boolean>;
  readonly navigate: (threadRef: ScopedThreadRef, ...args: Args) => Promise<void>;
}) {
  let request = 0;
  let pending: AbortController | null = null;

  return {
    /** Resolves false when the request was dropped before it reached the router. */
    navigate: async (threadRef: ScopedThreadRef, ...args: Args) => {
      const current = ++request;
      pending?.abort();
      const location = input.getLocation();
      if (!input.isReady(threadRef)) {
        const controller = new AbortController();
        pending = controller;
        const ready = await input.waitForThread(threadRef, controller.signal);
        if (pending === controller) pending = null;
        if (!ready || current !== request || input.getLocation() !== location) return false;
      }
      await input.navigate(threadRef, ...args);
      return true;
    },
    cancel: () => {
      request++;
      pending?.abort();
      pending = null;
    },
  };
}
