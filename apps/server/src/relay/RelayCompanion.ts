// oxlint-disable effecttsgo/node-builtin-import -- client-side loopback gateway adapts native TCP loaders.
import * as NodeCrypto from "node:crypto";
import { DEFAULT_PUBLIC_RELAY_URL, type IrohRoute } from "@supaterm/contracts";
import * as Context from "effect/Context";
import { FetchHttpClient } from "effect/http";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  advertisedIrohRoute,
  answersDescriptor,
  openUpgradingToIroh,
} from "@supaterm/shared/iroh/chooser";
import { dialIrohDoorway } from "@supaterm/shared/iroh/dial";
import { openPreferredDoorway } from "@supaterm/shared/iroh/doorway";
import {
  createLoopbackRelayPool,
  type LoopbackRelayOptions,
} from "@supaterm/shared/relay/loopbackPool";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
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
    options?: LoopbackRelayOptions,
  ) => Effect.Effect<string, RelayCompanionError>;
  readonly close: (address: string) => Effect.Effect<void, RelayCompanionError>;
}

export class RelayCompanion extends Context.Service<
  RelayCompanion,
  {
    /**
     * `options.iroh` says the caller knows this host answers on the new transport.
     * Without it the companion asks the host itself, once, over the legacy one.
     */
    readonly open: (
      address: string,
      owner: string,
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
      options?: LoopbackRelayOptions,
    ) => Effect.Effect<string, RelayCompanionError>;
    readonly close: (address: string, owner: string) => Effect.Effect<void, RelayCompanionError>;
    readonly session: Effect.Effect<RelayCompanionSession, never, Scope.Scope>;
  }
>()("supaterm/relay/RelayCompanion") {}

export function layer(defaultRelayUrl = DEFAULT_PUBLIC_RELAY_URL) {
  return Layer.effect(
    RelayCompanion,
    Effect.gen(function* () {
      const helper = yield* IrohHelper.IrohHelper;
      const fetch = yield* FetchHttpClient.Fetch;
      const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
      const answers = answersDescriptor(fetch);
      const advertised = advertisedIrohRoute(fetch);
      const pool = createLoopbackRelayPool({
        limit: 64,
        open: (address, relayUrl, directUrls, report, iroh) => {
          const legacy = (onVia: (via: TunnelVia | undefined) => void) =>
            openLoopbackRelay(address, {
              relayUrl,
              directUrls,
              onVia,
              randomBytes: NodeCrypto.randomBytes,
              createSocket: (url) => new WebSocket(url),
            });
          let upgraded = false;
          const preferred = (route: IrohRoute) =>
            openPreferredDoorway({
              iroh: async (onVia) =>
                dialIrohDoorway(await runPromise(helper.client), address, iroh() ?? route, onVia),
              legacy,
              answers,
              report: (via) => {
                upgraded = true;
                report(via);
              },
            });
          const known = iroh();
          return known === undefined
            ? openUpgradingToIroh({
                legacy: () =>
                  legacy((via) => {
                    if (!upgraded) report(via);
                  }),
                advertised,
                preferred,
              })
            : preferred(known);
        },
      });
      yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
      const open: RelayCompanion["Service"]["open"] = Effect.fn("RelayCompanion.open")(
        (address, owner, relayUrl, directUrls, options) =>
          Effect.tryPromise({
            try: (signal) =>
              pool.acquire(
                address,
                owner,
                relayUrl ?? defaultRelayUrl,
                directUrls,
                signal,
                options,
              ),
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
          open: (address, relayUrl, directUrls, options) =>
            open(address, owner, relayUrl, directUrls, options),
          close: (address) => close(address, owner),
        } satisfies RelayCompanionSession;
      });
      return RelayCompanion.of({ open, close, session });
    }),
  );
}
