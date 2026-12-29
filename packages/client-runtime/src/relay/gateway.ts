import type { IrohRelayUrls, IrohRoute } from "@supaterm/contracts/relay";
import {
  type RelayPath,
  type RelayReport,
  sameRelayPath,
} from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ConnectionTransientError } from "../connection/model.ts";

export type { RelayReport };

export interface RelayClientEndpoint {
  /**
   * The origin in use. Before a connection opens (`connecting`), whoever runs the doorway is
   * asked again, since a doorway that died comes back at another origin.
   */
  readonly prepare: (connecting?: boolean) => Promise<string>;
  readonly close: () => Promise<void>;
}

export interface RelayOriginLease {
  readonly prepare: () => Promise<string>;
  readonly retain: () => void;
  readonly close: () => Promise<void>;
}

export class RelayGateway extends Context.Service<
  RelayGateway,
  {
    readonly available: boolean;
    /** Leaving out `iroh` keeps what an earlier caller said about the address. */
    readonly lease: (address: string, iroh?: IrohRoute) => RelayOriginLease;
    /** The origin for a connection about to open, which retains its doorway. */
    readonly resolve: (address: string, iroh?: IrohRoute) => Promise<string>;
    readonly release: (address: string) => Promise<void>;
    readonly path: (address: string) => RelayPath | undefined;
    readonly subscribe: (listener: () => void) => () => void;
    readonly watchRecords?: (addresses: readonly string[]) => {
      readonly changed: Effect.Effect<null>;
    };
    readonly fetch: typeof globalThis.fetch;
  }
>()("@supaterm/client-runtime/relay/gateway/RelayGateway") {}

interface OwnedEndpoint {
  readonly irohRelayUrls: IrohRelayUrls | undefined;
  readonly endpoint: Promise<RelayClientEndpoint>;
  recordVersion: number;
  retained: boolean;
  leases: number;
}

export function layer(input: {
  readonly available?: boolean;
  readonly open: (
    address: string,
    report: RelayReport,
    iroh: () => IrohRoute | undefined,
  ) => Promise<RelayClientEndpoint>;
  readonly fetch: typeof globalThis.fetch;
}) {
  return Layer.effect(
    RelayGateway,
    Effect.gen(function* () {
      const endpoints = new Map<string, OwnedEndpoint>();
      const irohRoutes = new Map<string, IrohRoute>();
      const closing = new Map<string, Promise<void>>();
      const transports = new Map<string, RelayPath>();
      const listeners = new Set<() => void>();
      const records = new Set<(identity: string) => void>();
      let recordVersion = 0;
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
        const irohRelayUrls = irohRoutes.get(identity)?.relayUrls;
        const existing = endpoints.get(identity);
        if (existing && Equal.equals(existing.irohRelayUrls, irohRelayUrls)) return existing;
        if (existing) void release(identity);
        const created: OwnedEndpoint = {
          irohRelayUrls,
          recordVersion: 0,
          retained: false,
          leases: 0,
          endpoint: Promise.resolve(closing.get(identity)).then(() => {
            if (disposed || endpoints.get(identity) !== created)
              throw new Error("Relay gateway closed");
            return input.open(
              identity,
              (path, recordUpdated) => {
                if (endpoints.get(identity) !== created) return;
                if (recordUpdated) {
                  created.recordVersion = ++recordVersion;
                  for (const listener of records) listener(identity);
                } else setTransport(identity, path);
              },
              () => irohRoutes.get(identity),
            );
          }),
        };
        endpoints.set(identity, created);
        void created.endpoint.catch(() => forget(identity, created));
        return created;
      };
      const prepare = async (identity: string, connecting?: boolean) => {
        const owned = endpoint(identity);
        owned.retained = true;
        return (await owned.endpoint).prepare(connecting);
      };
      const lease = (address: string, iroh?: IrohRoute): RelayOriginLease => {
        const identity = key(address);
        if (!identity)
          return { prepare: async () => address, retain: () => {}, close: async () => {} };
        // A check goes through the doorway a connection is using and must not close it.
        if (iroh && !endpoints.get(identity)?.retained) irohRoutes.set(identity, iroh);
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
        resolve: async (address, iroh) => {
          const identity = key(address);
          if (!identity) return address;
          if (iroh) irohRoutes.set(identity, iroh);
          return prepare(identity, true);
        },
        release,
        path: (address) => {
          const identity = key(address);
          return identity ? transports.get(identity) : undefined;
        },
        watchRecords: (addresses) => {
          const since = recordVersion;
          const changed = Effect.callback<null>((resume) => {
            if (addresses.some((address) => (endpoints.get(address)?.recordVersion ?? 0) > since)) {
              resume(Effect.succeed(null));
              return;
            }
            const listener = (identity: string) => {
              if (!addresses.includes(identity)) return;
              records.delete(listener);
              resume(Effect.succeed(null));
            };
            records.add(listener);
            return Effect.sync(() => {
              records.delete(listener);
            });
          });
          return { changed };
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
  iroh?: IrohRoute,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isNone(gateway)) return { origin: address, retain: () => {} };
  const lease = yield* Effect.acquireRelease(
    Effect.try({
      try: () => gateway.value.lease(address, iroh),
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
  iroh?: IrohRoute,
) {
  const gateway = yield* Effect.serviceOption(RelayGateway);
  if (Option.isNone(gateway)) return address;
  return yield* Effect.tryPromise({
    try: () => gateway.value.resolve(address, iroh),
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
