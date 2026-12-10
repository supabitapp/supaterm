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
