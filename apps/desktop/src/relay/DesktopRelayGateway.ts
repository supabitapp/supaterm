// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - native loopback endpoint for Electron's HTTP loaders; the doorway's check is promise code shared with clients that have no Effect runtime.
import * as NodeCrypto from "node:crypto";
import type { DesktopRelayViaChange } from "@supaterm/contracts";
import { answersDescriptor, type IrohRoute } from "@supaterm/shared/iroh/chooser";
import { openPreferredDoorway, type IrohDoorway } from "@supaterm/shared/iroh/doorway";
import { irohEndpointIdOfRelayAddress } from "@supaterm/shared/iroh/protocol";
import {
  createLoopbackRelayPool,
  type LoopbackRelayOptions,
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
  const publish = (address: string, via: TunnelVia | undefined) => {
    for (const listener of listeners) runFork(listener({ address, via: via ?? null }));
  };
  const dial = async (
    address: string,
    route: IrohRoute,
    report: (via: TunnelVia | undefined) => void,
  ): Promise<IrohDoorway> => {
    const endpointId = irohEndpointIdOfRelayAddress(address);
    if (endpointId === null) throw new Error("Not a relay address");
    const running = await runPromise(helper.start(route.relayUrl));
    const dialed = await running.dial({ endpointId, ...route }, report);
    let alive = true;
    void running.exited.then(() => {
      alive = false;
    });
    return { origin: dialed.origin, alive: () => alive, close: async () => dialed.close() };
  };
  const pool = createLoopbackRelayPool({
    limit: 64,
    open: (address, relayUrl, directUrls, report, iroh) => {
      const legacy = (onVia: typeof report) =>
        openLoopbackRelay(address, {
          relayUrl,
          directUrls,
          onVia,
          randomBytes: NodeCrypto.randomBytes,
          createSocket: (url) => new WebSocket(url),
        });
      const route = iroh();
      return route === undefined || !helper.available
        ? legacy(report)
        : openPreferredDoorway({
            iroh: (onVia) => dial(address, iroh() ?? route, onVia),
            legacy,
            answers,
            report,
          });
    },
    onVia: publish,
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
        try: () => pool.acquire(address, OWNER, relayUrl, directUrls, undefined, options),
        catch: (cause) => new DesktopRelayError({ operation: "start", cause }),
      }).pipe(
        // Every window shares one tunnel, so a window that starts one already up
        // (another window's, or its own before a reload) would otherwise never learn its transport.
        Effect.tap(() =>
          Effect.sync(() => publish(canonicalRelayAddress(address) ?? address, pool.via(address))),
        ),
      ),
  );
  const stop = Effect.fn("DesktopRelayGateway.stop")((address: string) =>
    Effect.tryPromise({
      try: () => pool.release(address, OWNER),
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
