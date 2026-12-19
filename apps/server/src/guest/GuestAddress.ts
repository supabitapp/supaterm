import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";

/** Where guests reach this server. One answer today: the Tailscale HTTPS address. */
export class GuestAddress extends Context.Service<
  GuestAddress,
  {
    /** The origin a new link points at, or null when nothing serves guests. */
    readonly forNewLink: Effect.Effect<string | null>;
    /** False only when `host` is known not to be this server's guest address any more. */
    readonly serves: (host: string) => Effect.Effect<boolean>;
  }
>()("supaterm/guest/GuestAddress") {}

const servedOrigin = (endpoints: ReadonlyArray<{ readonly httpBaseUrl: string }>) => {
  const served = endpoints.find((endpoint) => endpoint.httpBaseUrl.startsWith("https://"));
  return served === undefined ? null : new URL(served.httpBaseUrl).origin;
};

const make = Effect.gen(function* () {
  const { devUrl, tailscaleServeEnabled } = yield* ServerConfig.ServerConfig;
  const endpoints = yield* DirectEndpoints.DirectEndpoints;

  return GuestAddress.of({
    forNewLink:
      devUrl !== undefined
        ? Effect.succeed(devUrl.origin)
        : tailscaleServeEnabled
          ? endpoints.resolve().pipe(Effect.map(servedOrigin))
          : Effect.succeed(null),
    serves: Effect.fn("GuestAddress.serves")(function* (host: string) {
      if (devUrl !== undefined) return host === devUrl.host;
      if (!tailscaleServeEnabled) return false;
      // The probe behind `resolve` can time out; the last answer stands until a newer one differs.
      const origin = servedOrigin(yield* endpoints.resolveAvailable());
      return origin === null || new URL(origin).host === host;
    }),
  });
});

export const layer = Layer.effect(GuestAddress, make);

/** A guest address for tests: `host` is what currently serves, or null for none. */
export const layerTest = (host: Effect.Effect<string | null>) =>
  Layer.succeed(
    GuestAddress,
    GuestAddress.of({
      forNewLink: Effect.map(host, (value) => (value === null ? null : `https://${value}`)),
      serves: Effect.fn("GuestAddress.serves")(function* (served: string) {
        return (yield* host) === served;
      }),
    }),
  );
