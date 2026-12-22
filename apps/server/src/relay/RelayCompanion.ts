// oxlint-disable effecttsgo/node-builtin-import -- names each session's leases.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { openIrohDoorway } from "@supaterm/shared/iroh/dial";
import {
  createLoopbackRelayPool,
  type LoopbackRelayOptions,
} from "@supaterm/shared/relay/loopbackPool";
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
    options?: LoopbackRelayOptions,
  ) => Effect.Effect<string, RelayCompanionError>;
  readonly close: (address: string) => Effect.Effect<void, RelayCompanionError>;
}

export class RelayCompanion extends Context.Service<
  RelayCompanion,
  {
    readonly open: (
      address: string,
      owner: string,
      options?: LoopbackRelayOptions,
    ) => Effect.Effect<string, RelayCompanionError>;
    readonly close: (address: string, owner: string) => Effect.Effect<void, RelayCompanionError>;
    readonly session: Effect.Effect<RelayCompanionSession, never, Scope.Scope>;
  }
>()("supaterm/relay/RelayCompanion") {}

export const layer = Layer.effect(
  RelayCompanion,
  Effect.gen(function* () {
    const helper = yield* IrohHelper.IrohHelper;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const pool = createLoopbackRelayPool({
      limit: 64,
      open: (address, report, route) =>
        openIrohDoorway({ address, helper: () => runPromise(helper.client), route, report }),
    });
    yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
    const open: RelayCompanion["Service"]["open"] = Effect.fn("RelayCompanion.open")(
      (address, owner, options) =>
        Effect.tryPromise({
          try: (signal) => pool.acquire(address, owner, signal, options),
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
        open: (address, options) => open(address, owner, options),
        close: (address) => close(address, owner),
      } satisfies RelayCompanionSession;
    });
    return RelayCompanion.of({ open, close, session });
  }),
);
