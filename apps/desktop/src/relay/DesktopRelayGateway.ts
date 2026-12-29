import type { DesktopRelayViaChange } from "@supaterm/contracts/ipc";
import type { IrohRoute } from "@supaterm/contracts/relay";
import { DEFAULT_IROH_ROUTE, openIrohDoorway } from "@supaterm/shared/iroh/dial";
import { createLoopbackRelayPool, relayEndpointKey } from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { DesktopIrohHelper } from "./DesktopIrohHelper.ts";

export class DesktopRelayError extends Schema.TaggedError<DesktopRelayError>()(
  "DesktopRelayError",
  {
    operation: Schema.Literals(["start", "stop"]),
    cause: Schema.Defect(),
  },
) {}

export class DesktopRelayGateway extends Context.Service<
  DesktopRelayGateway,
  {
    readonly start: (address: string, iroh?: IrohRoute) => Effect.Effect<string, DesktopRelayError>;
    readonly stop: (address: string) => Effect.Effect<void, DesktopRelayError>;
    readonly subscribe: (
      listener: (change: DesktopRelayViaChange) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@supaterm/desktop/relay/DesktopRelayGateway") {}

const OWNER = "desktop";

const make = Effect.gen(function* () {
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);
  const helper = yield* DesktopIrohHelper;
  const listeners = new Set<(change: DesktopRelayViaChange) => Effect.Effect<void>>();
  const publish = (change: DesktopRelayViaChange) => {
    for (const listener of listeners) runFork(listener(change));
  };
  const pool = createLoopbackRelayPool({
    limit: 64,
    open: (address, report, route) =>
      openIrohDoorway({
        address,
        helper: () => runPromise(helper.start((route() ?? DEFAULT_IROH_ROUTE).relayUrls)),
        route,
        report,
      }),
  });
  yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
  const start = Effect.fn("DesktopRelayGateway.start")((address: string, iroh?: IrohRoute) =>
    Effect.tryPromise({
      try: () => {
        const identity = canonicalRelayAddress(address) ?? address;
        const endpointKey = relayEndpointKey(identity, iroh);
        return pool.acquire(identity, OWNER, undefined, {
          iroh,
          onVia: (path, recordUpdated) =>
            publish({
              address: identity,
              endpointKey,
              via: null,
              ...path,
              ...(recordUpdated ? { recordUpdated } : {}),
            }),
        });
      },
      catch: (cause) => new DesktopRelayError({ operation: "start", cause }),
    }),
  );
  const stop = Effect.fn("DesktopRelayGateway.stop")((address: string) =>
    Effect.tryPromise({
      try: async () => {
        const identity = canonicalRelayAddress(address) ?? address;
        const released = pool.release(identity, OWNER);
        publish({ address: identity, via: null });
        await released;
      },
      catch: (cause) => new DesktopRelayError({ operation: "stop", cause }),
    }),
  );
  const subscribe = (listener: (change: DesktopRelayViaChange) => Effect.Effect<void>) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        listeners.add(listener);
      }),
      () =>
        Effect.sync(() => {
          listeners.delete(listener);
        }),
    );
  return DesktopRelayGateway.of({ start, stop, subscribe });
});

export const layer = Layer.effect(DesktopRelayGateway, make);
