// @effect-diagnostics nodeBuiltinImport:off - client-side loopback gateway adapts native TCP loaders.
import * as NodeCrypto from "node:crypto";
import { DEFAULT_PUBLIC_RELAY_URL } from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import { createLoopbackRelayPool } from "@supaterm/shared/relay/loopbackPool";
import { parseRelayAddress } from "@supaterm/shared/relay/protocol";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
import { openLoopbackRelay } from "@supaterm/shared/relay/tunnelNode";
import * as IrohNode from "../iroh/IrohNode.ts";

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
  ) => Effect.Effect<string, RelayCompanionError>;
  readonly close: (address: string) => Effect.Effect<void, RelayCompanionError>;
  /** Fetches the pairing link another device offers behind the code typed here. */
  readonly claim: (code: string) => Effect.Effect<string, IrohNode.IrohClaimError>;
}

export class RelayCompanion extends Context.Service<
  RelayCompanion,
  {
    readonly open: (
      address: string,
      owner: string,
      relayUrl?: string,
      directUrls?: ReadonlyArray<string>,
    ) => Effect.Effect<string, RelayCompanionError>;
    readonly close: (address: string, owner: string) => Effect.Effect<void, RelayCompanionError>;
    readonly session: Effect.Effect<RelayCompanionSession, never, Scope.Scope>;
    /** Whether a session can look pairing codes up, which needs iroh. */
    readonly claimsCodes: boolean;
  }
>()("supaterm/relay/RelayCompanion") {}

export function layer(defaultRelayUrl = DEFAULT_PUBLIC_RELAY_URL) {
  return Layer.effect(
    RelayCompanion,
    Effect.gen(function* () {
      const iroh = Option.filter(
        yield* Effect.serviceOption(IrohNode.IrohNode),
        (node) => node.configured,
      );
      const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
      const openIroh = Effect.fn("RelayCompanion.openIroh")(function* (
        node: IrohNode.IrohNode["Service"],
        address: string,
        report: (via: TunnelVia | undefined) => void,
      ) {
        const publicKey = parseRelayAddress(address);
        if (publicKey === null) {
          return yield* new RelayCompanionError({
            operation: "open",
            cause: "Not a relay address",
          });
        }
        const scope = yield* Scope.make();
        const close = () => runPromise(Scope.close(scope, Exit.void));
        const origin = yield* node.open(Buffer.from(publicKey).toString("hex"), report).pipe(
          Scope.provide(scope),
          Effect.onError(() => Scope.close(scope, Exit.void)),
        );
        return { origin, close };
      });
      const pool = createLoopbackRelayPool({
        limit: 64,
        open: (address, relayUrl, directUrls, report) =>
          Option.isSome(iroh)
            ? runPromise(openIroh(iroh.value, address, report))
            : openLoopbackRelay(address, {
                relayUrl,
                directUrls,
                randomBytes: NodeCrypto.randomBytes,
                createSocket: (url) => new WebSocket(url),
              }),
      });
      yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
      const open = Effect.fn("RelayCompanion.open")(
        (address: string, owner: string, relayUrl?: string, directUrls?: ReadonlyArray<string>) =>
          Effect.tryPromise({
            try: (signal) =>
              pool.acquire(address, owner, relayUrl ?? defaultRelayUrl, directUrls, signal),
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
          open: (address: string, relayUrl?: string, directUrls?: ReadonlyArray<string>) =>
            open(address, owner, relayUrl, directUrls),
          close: (address: string) => close(address, owner),
          claim: Option.match(iroh, {
            onNone: () => () => Effect.fail(new IrohNode.IrohClaimError({ reason: "unavailable" })),
            onSome: (node) => node.claim,
          }),
        } satisfies RelayCompanionSession;
      });
      return RelayCompanion.of({ open, close, session, claimsCodes: Option.isSome(iroh) });
    }),
  );
}
