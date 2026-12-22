import {
  GuestShareCreateError,
  type GuestLink,
  type GuestShareVia,
  publishesIrohHomeRelay,
} from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import * as GuestRelay from "./GuestRelay.ts";

/** Where guests reach this server: the share site through the relay, or its Tailscale address. */
export class GuestAddress extends Context.Service<
  GuestAddress,
  {
    /** The origin a new link opens, and what its page needs to reach this host. */
    readonly forNewLink: (
      via: GuestShareVia,
    ) => Effect.Effect<
      { readonly origin: string } & Pick<GuestLink, "relay">,
      GuestShareCreateError
    >;
    /** False only when `host` is known not to bring guests to this server any more. */
    readonly serves: (host: string) => Effect.Effect<boolean>;
    /** The host a relay link names. */
    readonly relayHost: string;
  }
>()("supaterm/guest/GuestAddress") {}

const servedOrigin = (endpoints: ReadonlyArray<{ readonly httpBaseUrl: string }>) => {
  const served = endpoints.find((endpoint) => endpoint.httpBaseUrl.startsWith("https://"));
  return served === undefined ? null : new URL(served.httpBaseUrl).origin;
};

const make = Effect.gen(function* () {
  const { devUrl, tailscaleServeEnabled } = yield* ServerConfig.ServerConfig;
  const endpoints = yield* DirectEndpoints.DirectEndpoints;
  const relay = yield* GuestRelay.GuestRelay;
  const relayHost = relay.siteUrl.host;

  const tailscaleOrigin =
    devUrl !== undefined
      ? Effect.succeed(devUrl.origin)
      : tailscaleServeEnabled
        ? endpoints.resolve().pipe(Effect.map(servedOrigin))
        : Effect.succeed(null);

  return GuestAddress.of({
    relayHost,
    forNewLink: Effect.fn("GuestAddress.forNewLink")(function* (via: GuestShareVia) {
      if (via === "relay") {
        const { endpointId, relayUrls } = yield* relay.open.pipe(
          Effect.mapError(({ reason }) => new GuestShareCreateError({ reason })),
        );
        return {
          origin: relay.siteUrl.origin,
          relay: {
            endpointId,
            relayUrls: publishesIrohHomeRelay(relayUrls) ? [] : relayUrls,
          },
        };
      }
      const origin = yield* tailscaleOrigin;
      if (origin === null) {
        return yield* new GuestShareCreateError({ reason: "connect_unavailable" });
      }
      return { origin };
    }),
    serves: Effect.fn("GuestAddress.serves")(function* (host: string) {
      if (host === relayHost) return yield* relay.allowed;
      if (devUrl !== undefined) return host === devUrl.host;
      if (!tailscaleServeEnabled) return false;
      // The probe behind `resolve` can time out; the last answer stands until a newer one differs.
      const origin = servedOrigin(yield* endpoints.resolveAvailable());
      return origin === null || new URL(origin).host === host;
    }),
  });
});

export const layer = Layer.effect(GuestAddress, make);

/** Guest addresses for tests: `tailscaleHost` is what currently serves, or null for none. */
export const layerTest = (tailscaleHost: Effect.Effect<string | null>) =>
  Layer.effect(
    GuestAddress,
    Effect.gen(function* () {
      const relay = yield* GuestRelay.GuestRelay;
      const relayHost = relay.siteUrl.host;
      return GuestAddress.of({
        relayHost,
        forNewLink: Effect.fn("GuestAddress.forNewLink")(function* (via: GuestShareVia) {
          if (via === "relay") {
            const { endpointId } = yield* relay.open.pipe(
              Effect.mapError(({ reason }) => new GuestShareCreateError({ reason })),
            );
            return { origin: relay.siteUrl.origin, relay: { endpointId, relayUrls: [] } };
          }
          const host = yield* tailscaleHost;
          return host === null
            ? yield* new GuestShareCreateError({ reason: "connect_unavailable" })
            : { origin: `https://${host}` };
        }),
        serves: Effect.fn("GuestAddress.serves")(function* (host: string) {
          return host === relayHost ? yield* relay.allowed : (yield* tailscaleHost) === host;
        }),
      });
    }),
  );
