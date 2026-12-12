import type { IrohRoute } from "@supaterm/contracts";
import { canonicalRelayAddress } from "./protocol.ts";
import type { TunnelVia } from "./tunnel.ts";

export interface LoopbackRelay {
  readonly origin: string;
  readonly close: () => Promise<void>;
  /**
   * Lets a doorway that can change transport choose again before a new
   * connection opens through it. `origin` may differ afterwards.
   */
  readonly refresh?: () => Promise<void>;
  /**
   * Lets a doorway on the legacy transport try the new one again, once its host
   * said it answers there. `origin` differs afterwards only if it moved.
   */
  readonly upgrade?: () => Promise<void>;
}

/**
 * Why a doorway that can change transport chooses again before its origin is
 * handed out: a new connection is about to open through it, or its host just
 * said it answers on the new transport.
 */
export type TransportChoice = "connecting" | "upgrading";

/** The choice a request's flags ask for. A new connection chooses either way, so it wins. */
export const transportChoice = (flags: {
  readonly connecting?: boolean | undefined;
  readonly upgrading?: boolean | undefined;
}): TransportChoice | undefined =>
  flags.connecting ? "connecting" : flags.upgrading ? "upgrading" : undefined;

/** The path a doorway is on. The unprefixed pair is the legacy transport's and goes when it does. */
export type RelayVia = TunnelVia | `iroh-${TunnelVia}`;

export type RelayPath = { readonly via: RelayVia; readonly peerIp?: string };
export type RelayReport = (via: RelayVia | undefined, peerIp?: string) => void;

export function relayPath(via: RelayVia | undefined, peerIp?: string): RelayPath | undefined {
  if (!via) return undefined;
  return via === "iroh-direct" && peerIp ? { via, peerIp } : { via };
}

export const sameRelayPath = (a: RelayPath | undefined, b: RelayPath | undefined) =>
  a?.via === b?.via && a?.peerIp === b?.peerIp;

export interface LoopbackRelayOptions {
  /** How the host is reached on the new transport. Only set for a host known to speak it. */
  readonly iroh?: IrohRoute | undefined;
  readonly choosing?: TransportChoice | undefined;
  readonly onVia?: RelayReport | undefined;
}

interface Lease {
  onVia?: LoopbackRelayOptions["onVia"];
  pending: number;
  retained: boolean;
}

interface Endpoint {
  readonly address: string;
  readonly resource: Promise<LoopbackRelay>;
  readonly owners: Map<string, Lease>;
  directUrls: ReadonlyArray<string>;
  iroh: IrohRoute | undefined;
  path: RelayPath | undefined;
  closing?: Promise<void>;
}

export function createLoopbackRelayPool(input: {
  readonly open: (
    address: string,
    relayUrl: string,
    directUrls: () => ReadonlyArray<string>,
    report: RelayReport,
    iroh: () => IrohRoute | undefined,
  ) => Promise<LoopbackRelay>;
  readonly limit: number;
  readonly onVia?: (address: string, path: RelayPath | undefined) => void;
}) {
  const endpoints = new Map<string, Endpoint>();
  const closing = new Set<Promise<void>>();
  const published = new Map<string, RelayPath>();
  let disposed = false;
  const canonical = (address: string) => {
    const identity = canonicalRelayAddress(address);
    if (!identity) throw new Error("Not a relay address");
    return identity;
  };
  const path = (identity: string) => {
    for (const endpoint of endpoints.values()) {
      if (endpoint.address === identity && !endpoint.closing && endpoint.path) return endpoint.path;
    }
    return undefined;
  };
  const publish = (identity: string) => {
    const current = path(identity);
    if (sameRelayPath(published.get(identity), current)) return;
    if (current === undefined) published.delete(identity);
    else published.set(identity, current);
    input.onVia?.(identity, current);
  };
  const closeResource = (key: string, endpoint: Endpoint) => {
    if (!endpoint.closing) {
      const closed = endpoint.resource
        .then(
          (value) => value.close(),
          () => {},
        )
        .finally(() => {
          if (endpoints.get(key) === endpoint) endpoints.delete(key);
          closing.delete(closed);
        });
      endpoint.closing = closed;
      closing.add(closed);
      publish(endpoint.address);
    }
    return endpoint.closing;
  };
  const releaseOwned = async (owner: string, address?: string) => {
    await Promise.all(
      [...endpoints].map(async ([key, endpoint]) => {
        if (address !== undefined && endpoint.address !== address) return;
        if (!endpoint.owners.delete(owner)) return;
        if (endpoint.owners.size === 0) await closeResource(key, endpoint);
      }),
    );
  };
  const acquire = async (
    address: string,
    owner: string,
    relayUrl: string,
    directUrls?: ReadonlyArray<string>,
    signal?: AbortSignal,
    options: LoopbackRelayOptions = {},
  ): Promise<string> => {
    const identity = canonical(address);
    signal?.throwIfAborted();
    if (disposed) throw new Error("Relay gateway is closed");
    // A doorway dials the relays it opened with, so other relays are another doorway.
    const key = JSON.stringify([identity, relayUrl, options.iroh?.relayUrls ?? null]);
    const saved = endpoints.get(key);
    let endpoint = saved;
    if (!endpoint || endpoint.closing) {
      if (!saved && endpoints.size >= input.limit) throw new Error("Too many relay environments");
      const created: Endpoint = {
        address: identity,
        resource: (saved?.closing ?? Promise.resolve())
          .catch(() => {})
          .then(() => {
            if (disposed || created.closing || endpoints.get(key) !== created)
              throw new Error("Relay endpoint was closed before preparation");
            return input.open(
              identity,
              relayUrl,
              () => created.directUrls,
              (via, peerIp) => {
                if (created.closing || endpoints.get(key) !== created) return;
                const next = relayPath(via, peerIp);
                if (sameRelayPath(created.path, next)) return;
                created.path = next;
                for (const lease of created.owners.values()) lease.onVia?.(next?.via, next?.peerIp);
                publish(identity);
              },
              () => created.iroh,
            );
          })
          .catch((error) => {
            if (endpoints.get(key) === created) {
              endpoints.delete(key);
              publish(identity);
            }
            throw error;
          }),
        owners: new Map(),
        directUrls: [],
        iroh: options.iroh,
        path: undefined,
      };
      endpoints.set(key, created);
      endpoint = created;
    }
    const selected = endpoint;
    if (directUrls) selected.directUrls = directUrls;
    if (options.iroh) selected.iroh = options.iroh;
    const lease = selected.owners.get(owner) ?? { pending: 0, retained: false };
    selected.owners.set(owner, lease);
    lease.pending++;
    let pending = true;
    const finish = (retained = false) => {
      if (!pending) return;
      pending = false;
      lease.pending--;
      if (retained) lease.retained = true;
      if (!lease.retained && lease.pending === 0 && selected.owners.get(owner) === lease) {
        selected.owners.delete(owner);
        if (selected.owners.size === 0) void closeResource(key, selected).catch(() => {});
      }
    };
    const cancel = () => finish();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const resource = await selected.resource;
      if (options.choosing === "connecting") await resource.refresh?.();
      else if (options.choosing === "upgrading") await resource.upgrade?.();
      signal?.throwIfAborted();
      if (
        disposed ||
        selected.closing ||
        endpoints.get(key) !== selected ||
        selected.owners.get(owner) !== lease
      )
        throw new Error("Relay endpoint was closed during preparation");
      finish(true);
      lease.onVia = options.onVia;
      lease.onVia?.(selected.path?.via, selected.path?.peerIp);
      return resource.origin;
    } finally {
      signal?.removeEventListener("abort", cancel);
      finish();
    }
  };
  return {
    acquire,
    path: (address: string) => path(canonical(address)),
    release: (address: string, owner: string) => releaseOwned(owner, canonical(address)),
    releaseOwner: (owner: string) => releaseOwned(owner),
    dispose: async () => {
      disposed = true;
      await Promise.allSettled([
        ...[...endpoints].map(([address, endpoint]) => closeResource(address, endpoint)),
        ...closing,
      ]);
    },
  };
}
