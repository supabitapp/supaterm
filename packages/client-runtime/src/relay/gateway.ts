import { DEFAULT_PUBLIC_RELAY_URL, type IrohRelayUrls, type IrohRoute } from "@supaterm/contracts";
import {
  type RelayVia,
  type RelayPath,
  type RelayReport,
  type TransportChoice,
  relayPath,
  sameRelayPath,
} from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ConnectionTransientError } from "../connection/model.ts";

export type RelayTransport = RelayVia;

export interface RelayClientEndpoint {
  /**
   * `choosing` has a doorway that prefers the new transport choose its transport
   * again first, so the origin may differ from the one an earlier call returned.
   */
  readonly prepare: (choosing?: TransportChoice) => Promise<string>;
  readonly close: () => Promise<void>;
}

export interface RelayOriginLease {
  readonly prepare: () => Promise<string>;
  readonly retain: () => void;
  readonly close: () => Promise<void>;
}

/**
 * How a relay address reaches its host on the new transport. `null` says the
 * host is known not to speak it; leaving it out keeps what an earlier caller said.
 */
export type RelayIrohRoute = IrohRoute | null;

export class RelayGateway extends Context.Service<
  RelayGateway,
  {
    readonly available: boolean;
    readonly lease: (
      address: string,
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
      iroh?: RelayIrohRoute,
    ) => RelayOriginLease;
    /** The origin for a connection about to open, which retains its doorway. */
    readonly resolve: (
      address: string,
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
      iroh?: RelayIrohRoute,
    ) => Promise<string>;
    /**
     * Has a doorway on the legacy transport try the new one again, because its
     * host just said it answers there. True when the doorway left `connection`'s
     * origin, which closed the side it opened through, so it must reconnect.
     */
    readonly upgrade: (
      connection: { readonly address: string; readonly origin: string },
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
      iroh?: RelayIrohRoute,
    ) => Promise<boolean>;
    readonly release: (address: string) => Promise<void>;
    readonly path: (address: string) => RelayPath | undefined;
    readonly subscribe: (listener: () => void) => () => void;
    readonly fetch: typeof globalThis.fetch;
  }
>()("@supaterm/client-runtime/relay/gateway/RelayGateway") {}

interface OwnedEndpoint {
  readonly relayUrl: string;
  readonly irohRelayUrls: IrohRelayUrls | undefined;
  readonly endpoint: Promise<RelayClientEndpoint>;
  retained: boolean;
  leases: number;
}

export function layer(input: {
  readonly available?: boolean;
  /**
   * Whether this client's doorways can use the new transport. Without it a
   * route's marker is ignored, so a doorway is never reopened over one.
   */
  readonly usesIroh?: boolean;
  readonly open: (
    address: string,
    relayUrl: string,
    directUrls: () => ReadonlyArray<string>,
    report: RelayReport,
    /** Set only for a host known to speak the new transport, which the doorway then tries first. */
    iroh: () => IrohRoute | undefined,
  ) => Promise<RelayClientEndpoint>;
  readonly fetch: typeof globalThis.fetch;
}) {
  return Layer.effect(
    RelayGateway,
    Effect.gen(function* () {
      const endpoints = new Map<string, OwnedEndpoint>();
      const relayUrls = new Map<string, string>();
      const directUrls = new Map<string, ReadonlyArray<string>>();
      const irohRoutes = new Map<string, RelayIrohRoute>();
      const remember = (
        identity: string,
        relayUrl: string | undefined,
        direct: ReadonlyArray<string> | undefined,
        iroh: RelayIrohRoute | undefined,
      ) => {
        if (relayUrl !== undefined) relayUrls.set(identity, relayUrl);
        if (direct !== undefined) directUrls.set(identity, direct);
        if (iroh !== undefined && input.usesIroh) irohRoutes.set(identity, iroh);
      };
      const closing = new Map<string, Promise<void>>();
      const transports = new Map<string, RelayPath>();
      const listeners = new Set<() => void>();
      let disposed = false;
      const key = canonicalRelayAddress;
      const setTransport = (identity: string, path: RelayPath | undefined) => {
        if (sameRelayPath(transports.get(identity), path)) return;
        if (path === undefined) transports.delete(identity);
        else transports.set(identity, path);
        for (const listener of listeners) listener();
      };
      const forget = (identity: string, owned: OwnedEndpoint) => {
        if (endpoints.get(identity) !== owned) return;
        endpoints.delete(identity);
        setTransport(identity, undefined);
      };
      const release = async (address: string) => {
        const identity = key(address);
        if (!identity) return;
        const owned = endpoints.get(identity);
        if (!owned) return closing.get(identity);
        forget(identity, owned);
        const stopped = owned.endpoint
          .then(
            (value) => value.close(),
            () => {},
          )
          .catch(() => {})
          .finally(() => {
            if (closing.get(identity) === stopped) closing.delete(identity);
          });
        closing.set(identity, stopped);
        await stopped;
      };
      const endpoint = (identity: string) => {
        const relayUrl = relayUrls.get(identity) ?? DEFAULT_PUBLIC_RELAY_URL;
        const irohRelayUrls = irohRoutes.get(identity)?.relayUrls;
        const existing = endpoints.get(identity);
        if (existing?.relayUrl === relayUrl && Equal.equals(existing.irohRelayUrls, irohRelayUrls))
          return existing;
        if (existing) void release(identity);
        const created: OwnedEndpoint = {
          relayUrl,
          irohRelayUrls,
          retained: false,
          leases: 0,
          endpoint: Promise.resolve(closing.get(identity)).then(() => {
            if (disposed || endpoints.get(identity) !== created)
              throw new Error("Relay gateway closed");
            return input.open(
              identity,
              relayUrl,
              () => directUrls.get(identity) ?? [],
              (via, peerIp) => {
                if (endpoints.get(identity) === created)
                  setTransport(identity, relayPath(via, peerIp));
              },
              () => irohRoutes.get(identity) ?? undefined,
            );
          }),
        };
        endpoints.set(identity, created);
        void created.endpoint.catch(() => forget(identity, created));
        return created;
      };
      const prepare = async (identity: string, choosing?: TransportChoice) => {
        const owned = endpoint(identity);
        owned.retained = true;
        return (await owned.endpoint).prepare(choosing);
      };
      const lease = (
        address: string,
        relayUrl = DEFAULT_PUBLIC_RELAY_URL,
        direct?: ReadonlyArray<string>,
        iroh?: RelayIrohRoute,
      ): RelayOriginLease => {
        const identity = key(address);
        if (!identity)
          return { prepare: async () => address, retain: () => {}, close: async () => {} };
        // A check goes through the doorway a connection is using. A marker the host
        // dropped for a moment must not close that doorway under the connection.
        remember(identity, relayUrl, direct, endpoints.get(identity)?.retained ? undefined : iroh);
        const owned = endpoint(identity);
        owned.leases++;
        let closed = false;
        return {
          prepare: async () => {
            const prepared = await owned.endpoint;
            if (closed) throw new Error("Relay lease closed");
            return prepared.prepare();
          },
          retain: () => {
            if (!closed) owned.retained = true;
          },
          close: async () => {
            if (closed) return;
            closed = true;
            owned.leases--;
            if (!owned.retained && owned.leases === 0 && endpoints.get(identity) === owned)
              await release(identity);
          },
        };
      };
      yield* Effect.addFinalizer(() =>
        Effect.suspend(() => {
          disposed = true;
          const owned = [...endpoints.values()];
          endpoints.clear();
          if (transports.size > 0) {
            transports.clear();
            for (const listener of listeners) listener();
          }
          const pending = [
            ...closing.values(),
            ...owned.map(async (value) => (await value.endpoint).close()),
          ];
          return Effect.forEach(
            pending,
            (stopping) => Effect.promise(() => stopping.catch(() => undefined)),
            { concurrency: "unbounded", discard: true },
          );
        }),
      );
      return RelayGateway.of({
        available: input.available ?? true,
        lease,
        resolve: async (address, relayUrl, direct, iroh) => {
          const identity = key(address);
          if (!identity) return address;
          remember(identity, relayUrl, direct, iroh);
          return prepare(identity, "connecting");
        },
        upgrade: async (connection, relayUrl, direct, iroh) => {
          const identity = key(connection.address);
          const connected = identity ? endpoints.get(identity) : undefined;
          if (!identity || connected === undefined) return false;
          remember(identity, relayUrl, direct, iroh);
          const origin = await prepare(identity, "upgrading");
          return origin !== connection.origin || endpoints.get(identity) !== connected;
        },
        release,
        path: (address) => {
          const identity = key(address);
          return identity ? transports.get(identity) : undefined;
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        fetch: async (request, init) => {
          const address = request instanceof Request ? request.url : String(request);
          const identity = key(address);
          if (!identity) return input.fetch(request, init);
          const origin = await prepare(identity);
          const url = new URL(address);
          const target = new URL(origin);
          target.pathname = url.pathname;
          target.search = url.search;
          return input.fetch(
            request instanceof Request ? new Request(target, request) : target,
            init,
          );
        },
      });
    }),
  );
}

const relayConnectionError = (cause: unknown) =>
  new ConnectionTransientError({
    reason: "transport",
    detail: cause instanceof Error ? cause.message : "The relay tunnel could not be opened.",
  });

export const leaseRelayOrigin = Effect.fn("RelayGateway.leaseOrigin")(function* (
  address: string,
  relayUrl = DEFAULT_PUBLIC_RELAY_URL,
  directUrls?: ReadonlyArray<string>,
  iroh?: RelayIrohRoute,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isNone(gateway)) return { origin: address, retain: () => {} };
  const lease = yield* Effect.acquireRelease(
    Effect.try({
      try: () => gateway.value.lease(address, relayUrl, directUrls, iroh),
      catch: relayConnectionError,
    }),
    (lease) =>
      Effect.sync(() => {
        void lease.close().catch(() => {});
      }),
  );
  const origin = yield* Effect.tryPromise({
    try: () => lease.prepare(),
    catch: relayConnectionError,
  });
  return { origin, retain: lease.retain };
});

export const resolveRelayOrigin = Effect.fn("RelayGateway.resolveOrigin")(function* (
  address: string,
  relayUrl = DEFAULT_PUBLIC_RELAY_URL,
  directUrls?: ReadonlyArray<string>,
  iroh?: RelayIrohRoute,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isNone(gateway)) return address;
  return yield* Effect.tryPromise({
    try: () => gateway.value.resolve(address, relayUrl, directUrls, iroh),
    catch: relayConnectionError,
  });
});

export const upgradeRelayTransport = Effect.fn("RelayGateway.upgradeTransport")(function* (
  connection: { readonly address: string; readonly origin: string },
  relayUrl = DEFAULT_PUBLIC_RELAY_URL,
  directUrls?: ReadonlyArray<string>,
  iroh?: RelayIrohRoute,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isNone(gateway)) return false;
  return yield* Effect.tryPromise({
    try: () => gateway.value.upgrade(connection, relayUrl, directUrls, iroh),
    catch: relayConnectionError,
  });
});

export const releaseRelayOrigin = Effect.fn("RelayGateway.releaseOrigin")(function* (
  address: string,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isSome(gateway))
    yield* Effect.sync(() => {
      void gateway.value.release(address).catch(() => {});
    });
});
