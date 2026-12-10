import type { LoopbackRelay } from "../relay/loopbackPool.ts";

export interface IrohRoute {
  readonly relayUrl: string;
  readonly directAddrs?: ReadonlyArray<string>;
}

/**
 * Opens the doorway to a host over the new transport when the host is known
 * to speak it, and over the legacy one otherwise or when the new one does not
 * answer in time. The two are tried in turn, never raced, so a legacy
 * connection always means old software or a failure.
 */
export async function openPreferringIroh<A extends LoopbackRelay = LoopbackRelay>(input: {
  readonly iroh: (() => Promise<A>) | undefined;
  readonly legacy: () => Promise<A>;
  readonly answers: (origin: string) => Promise<boolean>;
  readonly onFallback?: () => void;
}): Promise<A> {
  if (input.iroh === undefined) return input.legacy();
  const opened = await input.iroh().catch(() => undefined);
  if (opened !== undefined) {
    if (await input.answers(opened.origin).catch(() => false)) return opened;
    await opened.close().catch(() => {});
  }
  input.onFallback?.();
  return input.legacy();
}

/**
 * For a host not yet known to speak the new transport: opens the legacy
 * doorway, asks the host through it, and moves to the new transport when the
 * host says it answers there. The host's own word, over a connection that
 * proved its key, is the only thing that starts an attempt.
 */
export async function openUpgradingToIroh(input: {
  readonly legacy: () => Promise<LoopbackRelay>;
  readonly advertised: (origin: string) => Promise<IrohRoute | undefined>;
  readonly iroh: (route: IrohRoute) => Promise<LoopbackRelay>;
  readonly answers: (origin: string) => Promise<boolean>;
}): Promise<{ readonly relay: LoopbackRelay; readonly route?: IrohRoute }> {
  const legacy = await input.legacy();
  const route = await input.advertised(legacy.origin).catch(() => undefined);
  if (route === undefined) return { relay: legacy };
  const upgraded = await input.iroh(route).catch(() => undefined);
  if (upgraded === undefined) return { relay: legacy };
  if (!(await input.answers(upgraded.origin).catch(() => false))) {
    await upgraded.close().catch(() => {});
    return { relay: legacy };
  }
  await legacy.close().catch(() => {});
  return { relay: upgraded, route };
}

const DESCRIPTOR_PATH = "/.well-known/supaterm/environment";

/** Whether the host behind a doorway answers its public descriptor within the budget. */
export const answersDescriptor =
  (fetch: typeof globalThis.fetch, budgetMs = 4_000) =>
  async (origin: string): Promise<boolean> => {
    const response = await fetch(`${origin}${DESCRIPTOR_PATH}`, {
      signal: AbortSignal.timeout(budgetMs),
      cache: "no-store",
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  };
