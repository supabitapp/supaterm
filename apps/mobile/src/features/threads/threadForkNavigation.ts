import { rootNavigationRef } from "../../lib/rootNavigation";

const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_POLL_INTERVAL_MS = 40;

export async function waitForThreadShellReady(input: {
  readonly read: () => boolean;
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly now?: () => number;
  readonly delay?: (durationMs: number) => Promise<void>;
}): Promise<boolean> {
  const now = input.now ?? Date.now;
  const delay =
    input.delay ??
    ((durationMs: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, durationMs);
      }));
  const deadline = now() + (input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const pollIntervalMs = input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  while (!input.read() && now() < deadline) {
    await delay(Math.min(pollIntervalMs, deadline - now()));
  }

  return input.read();
}

// The detail column reuses a route's key when it switches threads, so the thread ids count too.
function shownPage() {
  const route = rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;
  if (!route) return null;
  const params = route.params as { environmentId?: unknown; threadId?: unknown } | undefined;
  return JSON.stringify([route.key, route.name, params?.environmentId, params?.threadId]);
}

/** Notes the page shown now; the returned check tells whether the user is still on it. */
export function watchShownPage(): () => boolean {
  const shown = shownPage();
  return () => shown !== null && shownPage() === shown;
}
