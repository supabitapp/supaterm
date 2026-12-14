import { ExecutionEnvironmentDescriptor, type IrohRoute } from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { TunnelVia } from "../relay/tunnel.ts";
import {
  relayPath,
  type LoopbackRelay,
  type RelayReport,
  type RelayPath,
} from "../relay/loopbackPool.ts";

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
  readonly legacy: (report: (via: TunnelVia | undefined) => void) => Promise<LoopbackRelay>;
  readonly advertised: (origin: string) => Promise<IrohRoute | undefined>;
  readonly preferred: (route: IrohRoute, report: RelayReport) => Promise<LoopbackRelay>;
  readonly report?: RelayReport;
}): Promise<LoopbackRelay> {
  let upgraded = false;
  let current = await input.legacy((via) => {
    if (!upgraded) input.report?.(relayPath(via));
  });
  let closed = false;
  let asking: Promise<void> | undefined;
  const ask = async () => {
    const route = await input.advertised(current.origin).catch(() => undefined);
    if (!route) return;
    let path: RelayPath | undefined;
    const next = await input
      .preferred(route, (next) => {
        if (upgraded) input.report?.(next);
        else path = next;
      })
      .catch(() => undefined);
    if (next === undefined) return;
    if (closed) return next.close();
    await current.close().catch(() => {});
    current = next;
    upgraded = true;
    input.report?.(path);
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
    alive: () => current.alive?.() ?? true,
    refresh,
    close: async () => {
      closed = true;
      await asking;
      await current.close();
    },
  };
}

const DESCRIPTOR_PATH = "/.well-known/supaterm/environment";
const DESCRIPTOR_BUDGET_MS = 4_000;

const askDescriptor = (fetch: typeof globalThis.fetch, origin: string, budgetMs: number) =>
  fetch(`${origin}${DESCRIPTOR_PATH}`, {
    signal: AbortSignal.timeout(budgetMs),
    cache: "no-store",
  });

/** Whether the host behind a doorway answers its public descriptor within the budget. */
export const answersDescriptor =
  (fetch: typeof globalThis.fetch, budgetMs = DESCRIPTOR_BUDGET_MS) =>
  async (origin: string): Promise<boolean> => {
    const response = await askDescriptor(fetch, origin, budgetMs);
    await response.body?.cancel().catch(() => {});
    return response.ok;
  };

const decodeDescriptor = Schema.decodeUnknownOption(ExecutionEnvironmentDescriptor);

export const advertisedIrohRoute =
  (fetch: typeof globalThis.fetch) =>
  async (origin: string): Promise<IrohRoute | undefined> => {
    const response = await askDescriptor(fetch, origin, DESCRIPTOR_BUDGET_MS);
    if (!response.ok) return undefined;
    const relayUrls = Option.getOrUndefined(decodeDescriptor(await response.json()))?.irohRelayUrls;
    return relayUrls === undefined ? undefined : { relayUrls };
  };
