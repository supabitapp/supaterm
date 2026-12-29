import type { IrohRoute } from "@supaterm/contracts/relay";
import { canonicalRelayAddress } from "./protocol.ts";

/** A loopback origin that stands in for one remote host. */
export interface RelayDoorway {
  /** The origin in use, which can differ from an earlier one once that one is gone. */
  readonly prepare: () => Promise<string>;
  readonly close: () => Promise<void>;
}

export type RelayVia = "relay" | "direct";

export type RelayPath =
  | { readonly via: "direct"; readonly peerIp?: string }
  | { readonly via: "relay"; readonly peerIp?: never };
export type RelayReport = (path: RelayPath | undefined, recordUpdated?: true) => void;

export function relayPath(via: RelayVia | undefined, peerIp?: string): RelayPath | undefined {
  if (!via) return undefined;
  return via === "direct" && peerIp ? { via, peerIp } : { via };
}

export const sameRelayPath = (a: RelayPath | undefined, b: RelayPath | undefined) =>
  a?.via === b?.via && a?.peerIp === b?.peerIp;

export const relayEndpointKey = (identity: string, iroh?: IrohRoute) =>
  JSON.stringify([identity, iroh?.relayUrls ?? null]);

export interface LoopbackRelayOptions {
  /** How the host is reached. Without it the host is dialed on Supaterm's relays. */
  readonly iroh?: IrohRoute | undefined;
  readonly onVia?: RelayReport | undefined;
}

interface Lease {
  onVia?: LoopbackRelayOptions["onVia"];
  pending: number;
  retained: boolean;
}

interface Endpoint {
  readonly address: string;
  readonly resource: Promise<RelayDoorway>;
  readonly owners: Map<string, Lease>;
  iroh: IrohRoute | undefined;
  path: RelayPath | undefined;
  closing?: Promise<void>;
}

export function createLoopbackRelayPool(input: {
  readonly open: (
    address: string,
    report: RelayReport,
    iroh: () => IrohRoute | undefined,
  ) => Promise<RelayDoorway>;
  readonly limit: number;
}) {
  const endpoints = new Map<string, Endpoint>();
  const closing = new Set<Promise<void>>();
  let disposed = false;
  const canonical = (address: string) => {
    const identity = canonicalRelayAddress(address);
    if (!identity) throw new Error("Not a relay address");
    return identity;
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
    signal?: AbortSignal,
    options: LoopbackRelayOptions = {},
  ): Promise<string> => {
    const identity = canonical(address);
    signal?.throwIfAborted();
    if (disposed) throw new Error("Relay gateway is closed");
    // A doorway dials the relays it opened with, so other relays are another doorway.
    const key = relayEndpointKey(identity, options.iroh);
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
              (next, recordUpdated) => {
                if (created.closing || endpoints.get(key) !== created) return;
                if (recordUpdated) {
                  for (const lease of created.owners.values()) lease.onVia?.(created.path, true);
                  return;
                }
                if (sameRelayPath(created.path, next)) return;
                created.path = next;
                for (const lease of created.owners.values()) lease.onVia?.(next);
              },
              () => created.iroh,
            );
          })
          .catch((error) => {
            if (endpoints.get(key) === created) endpoints.delete(key);
            throw error;
          }),
        owners: new Map(),
        iroh: options.iroh,
        path: undefined,
      };
      endpoints.set(key, created);
      endpoint = created;
    }
    const selected = endpoint;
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
      const origin = await resource.prepare();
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
      lease.onVia?.(selected.path);
      return origin;
    } finally {
      signal?.removeEventListener("abort", cancel);
      finish();
    }
  };
  return {
    acquire,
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
