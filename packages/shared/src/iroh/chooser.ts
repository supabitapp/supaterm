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
  readonly iroh: () => Promise<A>;
  readonly legacy: () => Promise<A>;
  readonly answers: (origin: string) => Promise<boolean>;
}): Promise<A> {
  const opened = await input.iroh().catch(() => undefined);
  if (opened !== undefined) {
    if (await input.answers(opened.origin).catch(() => false)) return opened;
    await opened.close().catch(() => {});
  }
  return input.legacy();
}

/**
 * For a host not yet known to speak the new transport: asks it through the
 * legacy doorway, now and before each later connection, and hands over to the
 * doorway `preferred` opens once it says so. Only the host's own word, over a
 * connection that proved its key, starts an attempt.
 */
export async function openUpgradingToIroh(input: {
  readonly legacy: () => Promise<LoopbackRelay>;
  readonly advertised: (origin: string) => Promise<IrohRoute | undefined>;
  readonly preferred: (route: IrohRoute) => Promise<LoopbackRelay>;
}): Promise<LoopbackRelay> {
  let current = await input.legacy();
  let upgraded = false;
  let closed = false;
  let asking: Promise<void> | undefined;
  const ask = async () => {
    const route = await input.advertised(current.origin).catch(() => undefined);
    const next = route && (await input.preferred(route).catch(() => undefined));
    if (next === undefined) return;
    if (closed) return next.close();
    await current.close().catch(() => {});
    current = next;
    upgraded = true;
  };
  const refresh = () =>
    upgraded
      ? (current.refresh?.() ?? Promise.resolve())
      : (asking ??= ask().finally(() => {
          asking = undefined;
        }));
  await refresh();
  return {
    get origin() {
      return current.origin;
    },
    refresh,
    close: async () => {
      closed = true;
      await asking;
      await current.close();
    },
  };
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
