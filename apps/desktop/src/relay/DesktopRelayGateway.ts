// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- native loopback endpoint for Electron's HTTP loaders; the doorway's check is promise code shared with clients that have no Effect runtime.
import * as NodeCrypto from "node:crypto";
import type { DesktopRelayViaChange, IrohRoute } from "@supaterm/contracts";
import { answersDescriptor } from "@supaterm/shared/iroh/chooser";
import { dialIrohDoorway } from "@supaterm/shared/iroh/dial";
import { openPreferredDoorway } from "@supaterm/shared/iroh/doorway";
import {
  createLoopbackRelayPool,
  type LoopbackRelayOptions,
  relayEndpointKey,
  relayPath,
} from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
import { openLoopbackRelay } from "@supaterm/shared/relay/tunnelNode";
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
    readonly start: (
      address: string,
      relayUrl: string,
      directUrls?: ReadonlyArray<string>,
      options?: LoopbackRelayOptions,
    ) => Effect.Effect<string, DesktopRelayError>;
    readonly stop: (address: string) => Effect.Effect<void, DesktopRelayError>;
    readonly subscribe: (
      listener: (change: DesktopRelayViaChange) => Effect.Effect<void>,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@supaterm/desktop/relay/DesktopRelayGateway") {}

const OWNER = "desktop";

export const make = Effect.fn("DesktopRelayGateway.make")(function* (
  answers: (origin: string) => Promise<boolean>,
) {
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);
  const helper = yield* DesktopIrohHelper;
  const listeners = new Set<(change: DesktopRelayViaChange) => Effect.Effect<void>>();
  const publish = (change: DesktopRelayViaChange) => {
    for (const listener of listeners) runFork(listener(change));
  };
  const dial = async (
    address: string,
    route: IrohRoute,
    report: (via: TunnelVia | undefined, peerIp?: string) => void,
  ) => dialIrohDoorway(await runPromise(helper.start(route.relayUrls)), address, route, report);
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
      const route = iroh();
      return route === undefined || !helper.available
        ? legacy((via) => report(relayPath(via)))
        : openPreferredDoorway({
            iroh: (onVia) => dial(address, iroh() ?? route, onVia),
            legacy,
            answers,
            report,
          });
    },
  });
  yield* Effect.addFinalizer(() => Effect.promise(pool.dispose));
  const start = Effect.fn("DesktopRelayGateway.start")(
    (
      address: string,
      relayUrl: string,
      directUrls?: ReadonlyArray<string>,
      options?: LoopbackRelayOptions,
    ) =>
      Effect.tryPromise({
        try: () => {
          const identity = canonicalRelayAddress(address) ?? address;
          const endpointKey = relayEndpointKey(identity, relayUrl, options?.iroh);
          return pool.acquire(identity, OWNER, relayUrl, directUrls, undefined, {
            ...options,
            onVia: (path) => publish({ address: identity, endpointKey, via: null, ...path }),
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

export const layer = Layer.effect(
  DesktopRelayGateway,
  make(answersDescriptor((input, init) => globalThis.fetch(input, init))),
);
