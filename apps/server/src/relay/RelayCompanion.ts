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
  openUpgradingToIroh,
} from "@supaterm/shared/iroh/chooser";
import { dialIrohDoorway, openPreferredDoorway } from "@supaterm/shared/iroh/doorway";
import {
  createLoopbackRelayPool,
  type LoopbackRelayOptions,
} from "@supaterm/shared/relay/loopbackPool";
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
      const learned = new Map<string, IrohRoute>();
      const pool = createLoopbackRelayPool({
        limit: 64,
        open: async (address, relayUrl, directUrls, report, iroh) => {
          const legacy = () =>
            openLoopbackRelay(address, {
              relayUrl,
              directUrls,
              randomBytes: NodeCrypto.randomBytes,
              createSocket: (url) => new WebSocket(url),
            });
          const preferred = (route: IrohRoute) =>
            openPreferredDoorway({
              iroh: async () =>
                dialIrohDoorway(await runPromise(helper.client), address, iroh() ?? route),
              legacy,
              answers,
              report,
            });
          const known = iroh() ?? learned.get(address);
          if (known !== undefined) return preferred(known);
          const opened = await openUpgradingToIroh({ legacy, advertised, preferred });
          if (opened.route !== undefined) learned.set(address, opened.route);
          return opened.relay;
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
  ).pipe(Layer.provide(IrohHelper.layer));
}
