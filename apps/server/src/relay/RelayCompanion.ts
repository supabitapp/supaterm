// @effect-diagnostics nodeBuiltinImport:off - client-side loopback gateway adapts native TCP loaders.
import * as NodeCrypto from "node:crypto";
import {
  DEFAULT_PUBLIC_RELAY_URL,
  ExecutionEnvironmentDescriptor,
  normalizeIrohRelayUrl,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import { FetchHttpClient } from "effect/http";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  answersDescriptor,
  type IrohRoute,
  openPreferringIroh,
  openUpgradingToIroh,
} from "@supaterm/shared/iroh/chooser";
import { irohEndpointIdOfRelayAddress } from "@supaterm/shared/iroh/protocol";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import { createLoopbackRelayPool, type LoopbackRelay } from "@supaterm/shared/relay/loopbackPool";
import { openLoopbackRelay } from "@supaterm/shared/relay/tunnelNode";
import * as IrohHelper from "../iroh/IrohHelper.ts";

export class RelayCompanionError extends Schema.TaggedError<RelayCompanionError>()(
  "RelayCompanionError",
  {
    operation: Schema.Literals(["open", "close"]),
    cause: Schema.Defect(),
  },
) {}

export interface RelayCompanionSession {
  readonly open: (
    address: string,
    relayUrl?: string,
    directUrls?: ReadonlyArray<string>,
    iroh?: IrohRoute,
  ) => Effect.Effect<string, RelayCompanionError>;
  readonly close: (address: string) => Effect.Effect<void, RelayCompanionError>;
}

export class RelayCompanion extends Context.Service<
  RelayCompanion,
  {
    /**
     * `iroh` says the caller knows this host answers on the new transport.
     * Without it the companion asks the host itself, once, over the legacy one.
     */
    readonly open: (
      address: string,
      owner: string,
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
      iroh?: IrohRoute,
    ) => Effect.Effect<string, RelayCompanionError>;
    readonly close: (address: string, owner: string) => Effect.Effect<void, RelayCompanionError>;
    readonly session: Effect.Effect<RelayCompanionSession, never, Scope.Scope>;
  }
>()("supaterm/relay/RelayCompanion") {}

const decodeDescriptor = Schema.decodeUnknownOption(ExecutionEnvironmentDescriptor);

const advertisedIrohRoute =
  (fetch: typeof globalThis.fetch) =>
  async (origin: string): Promise<IrohRoute | undefined> => {
    const response = await fetch(`${origin}/.well-known/supaterm/environment`, {
      signal: AbortSignal.timeout(4_000),
      cache: "no-store",
    });
    if (!response.ok) return undefined;
    const relayUrl = Option.match(decodeDescriptor(await response.json()), {
      onNone: () => null,
      onSome: (descriptor) =>
        descriptor.irohRelayUrl === undefined
          ? null
          : normalizeIrohRelayUrl(descriptor.irohRelayUrl),
    });
    return relayUrl === null ? undefined : { relayUrl };
  };

export function layer(defaultRelayUrl = DEFAULT_PUBLIC_RELAY_URL) {
  return Layer.effect(
    RelayCompanion,
    Effect.gen(function* () {
      const helper = yield* IrohHelper.IrohHelper;
      const fetch = yield* FetchHttpClient.Fetch;
      const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
      const answers = answersDescriptor(fetch);
      const advertised = advertisedIrohRoute(fetch);
      const routes = new Map<string, IrohRoute>();
      const openIroh = async (address: string, route: IrohRoute): Promise<LoopbackRelay> => {
        const endpointId = irohEndpointIdOfRelayAddress(address);
        if (endpointId === null) throw new Error("Not a relay address");
        const dial = await runPromise(helper.dial(endpointId, route));
        return { origin: dial.origin, close: async () => dial.close() };
      };
      const pool = createLoopbackRelayPool({
        limit: 64,
        open: async (address, relayUrl, directUrls) => {
          const legacy = () =>
            openLoopbackRelay(address, {
              relayUrl,
              directUrls,
              randomBytes: NodeCrypto.randomBytes,
              createSocket: (url) => new WebSocket(url),
            });
          const known = routes.get(address);
          if (known !== undefined)
            return openPreferringIroh({ iroh: () => openIroh(address, known), legacy, answers });
          const opened = await openUpgradingToIroh({
            legacy,
            advertised,
            iroh: (route) => openIroh(address, route),
            answers,
          });
          if (opened.route !== undefined) routes.set(address, opened.route);
          return opened.relay;
        },
      });
      yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
      const open = Effect.fn("RelayCompanion.open")(
        (
          address: string,
          owner: string,
          relayUrl?: string,
          directUrls?: ReadonlyArray<string>,
          iroh?: IrohRoute,
        ) =>
          Effect.tryPromise({
            try: (signal) => {
              const identity = canonicalRelayAddress(address);
              if (identity !== null && iroh !== undefined) routes.set(identity, iroh);
              return pool.acquire(address, owner, relayUrl ?? defaultRelayUrl, directUrls, signal);
            },
            catch: (cause) => new RelayCompanionError({ operation: "open", cause }),
          }),
      );
      const close = Effect.fn("RelayCompanion.close")((address: string, owner: string) =>
        Effect.tryPromise({
          try: () => pool.release(address, owner),
          catch: (cause) => new RelayCompanionError({ operation: "close", cause }),
        }),
      );
      const session = Effect.gen(function* () {
        const owner = NodeCrypto.randomUUID();
        yield* Effect.addFinalizer(() =>
          Effect.promise(() => pool.releaseOwner(owner).catch(() => {})),
        );
        return {
          open: (
            address: string,
            relayUrl?: string,
            directUrls?: ReadonlyArray<string>,
            iroh?: IrohRoute,
          ) => open(address, owner, relayUrl, directUrls, iroh),
          close: (address: string) => close(address, owner),
        } satisfies RelayCompanionSession;
      });
      return RelayCompanion.of({ open, close, session });
    }),
  ).pipe(Layer.provide(IrohHelper.layer));
}
