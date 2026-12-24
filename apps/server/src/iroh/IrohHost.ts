import {
  DEFAULT_IROH_LOOKUP_URL,
  publishesIrohHomeRelay,
  type IrohRelayUrls,
} from "@supaterm/contracts/relay";
import type { IrohOffer } from "@supaterm/shared/iroh/helperClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeOS from "node:os";
import { advertisedTailscaleIps } from "../environment/DirectEndpoints.ts";
import * as ServerConfig from "../config.ts";
import * as IrohHelper from "./IrohHelper.ts";
import * as IrohIngress from "./IrohIngress.ts";

function networkInterfaces() {
  try {
    return NodeOS.networkInterfaces();
  } catch {
    return {};
  }
}

const MAX_RESTART_DELAY_MS = 60_000;

const restartDelay = (attempt: number) =>
  Duration.millis(Math.min(MAX_RESTART_DELAY_MS, 1_000 * 2 ** Math.min(attempt, 6)));

export type IrohHostEvent =
  | { readonly _tag: "Relay"; readonly connected: boolean; readonly url: string }
  | {
      readonly _tag: "DirectAddrs";
      readonly addrs: ReadonlyArray<string>;
      readonly tailscaleIps?: ReadonlyArray<string>;
    }
  | { readonly _tag: "Duplicate" }
  /** No helper can run here. */
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Stopped" };

export class IrohHost extends Context.Service<
  IrohHost,
  {
    /**
     * Keeps the host endpoint up until interrupted, restarting the helper when
     * it exits. It ends on its own only when another machine holds this
     * identity, or when no helper can run here.
     */
    readonly run: (input: {
      readonly secret: Uint8Array;
      readonly relayUrls: IrohRelayUrls;
      readonly report: (event: IrohHostEvent) => Effect.Effect<void>;
    }) => Effect.Effect<void>;
    /** Publishes pairing words that hand `payload` to whoever proves them within `ttlMs`. */
    readonly offerPairing: (input: {
      readonly payload: string;
      readonly ttlMs: number;
    }) => Effect.Effect<IrohOffer, IrohHelper.IrohUnavailableError>;
  }
>()("supaterm/iroh/IrohHost") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const helper = yield* IrohHelper.IrohHelper;
  const ingress = yield* IrohIngress.IrohIngress;

  const runOnce = Effect.fn("IrohHost.runOnce")(function* (
    input: Parameters<IrohHost["Service"]["run"]>[0],
  ) {
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const client = yield* helper.client;
    const endpoint = yield* ingress.open.pipe(
      Effect.mapError(
        (cause) => new IrohHelper.IrohUnavailableError({ reason: "helper-failed", cause }),
      ),
    );
    const duplicate = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Effect.sync(() => client.stopHost()));
    yield* Effect.tryPromise({
      try: () =>
        client.startHost(
          {
            secretKey: Buffer.from(input.secret).toString("hex"),
            relayUrls: input.relayUrls,
            ingress: { address: endpoint.address, secret: endpoint.secret },
            bindPort: config.port,
            ...(publishesIrohHomeRelay(input.relayUrls)
              ? { lookupUrl: DEFAULT_IROH_LOOKUP_URL }
              : {}),
          },
          {
            onPath: endpoint.onPath,
            onRelay: (state, url) =>
              runFork(input.report({ _tag: "Relay", connected: state === "connected", url })),
            onAddrs: (addrs) => {
              const tailscaleIps = advertisedTailscaleIps(addrs, networkInterfaces());
              runFork(input.report({ _tag: "DirectAddrs", addrs, tailscaleIps }));
            },
            onDuplicate: () => runFork(Deferred.succeed(duplicate, undefined)),
          },
        ),
      catch: (cause) => new IrohHelper.IrohUnavailableError({ reason: "helper-failed", cause }),
    });
    return yield* Effect.raceFirst(
      Effect.promise(() => client.exited).pipe(Effect.as("exited" as const)),
      Deferred.await(duplicate).pipe(Effect.as("duplicate" as const)),
    );
  }, Effect.scoped);

  const run: IrohHost["Service"]["run"] = Effect.fn("IrohHost.run")(function* (input) {
    let attempt = 0;
    while (true) {
      const outcome = yield* runOnce(input).pipe(
        Effect.catch((error) =>
          Effect.logWarning("The transport host could not start", { reason: error.reason }).pipe(
            Effect.as(error.reason === "helper-failed" ? ("exited" as const) : ("absent" as const)),
          ),
        ),
      );
      if (outcome === "duplicate") return yield* input.report({ _tag: "Duplicate" });
      if (outcome === "absent") return yield* input.report({ _tag: "Unavailable" });
      yield* input.report({ _tag: "Stopped" });
      yield* Effect.sleep(restartDelay(attempt));
      attempt += 1;
    }
  });

  const offerPairing: IrohHost["Service"]["offerPairing"] = Effect.fn("IrohHost.offerPairing")(
    function* (input) {
      const client = yield* helper.client;
      return yield* Effect.tryPromise({
        try: () => client.offer({ ...input, lookupUrl: DEFAULT_IROH_LOOKUP_URL }),
        catch: (cause) => new IrohHelper.IrohUnavailableError({ reason: "helper-failed", cause }),
      });
    },
  );

  return IrohHost.of({ run, offerPairing });
});

export const layer = Layer.effect(IrohHost, make);
