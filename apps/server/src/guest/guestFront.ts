import * as NodeNet from "node:net";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import { tunnelPeerOfSocket } from "../relay/tunnelPeer.ts";

/** The authority a guest request named, set only for one that came through the guest front. */
export const GuestFrontAuthority = Context.Reference<string | undefined>(
  "supaterm/guest/GuestFrontAuthority",
  { defaultValue: () => undefined },
);

const NO_STORE = { "cache-control": "no-store" };

const isLoopbackAddress = (address: string | undefined) =>
  address !== undefined &&
  ((NodeNet.isIPv4(address) && address.startsWith("127.")) ||
    address === "::1" ||
    address === "::ffff:127.0.0.1");

/**
 * Guests arrive through the HTTPS front on this machine (Tailscale Serve), which connects from
 * loopback, keeps the Host the guest dialed and marks the request as HTTPS. A request from the
 * relay tunnel or straight from the network gets no answer. Development serves guests on the
 * dev server's own address.
 */
export const layer = HttpRouter.middleware(
  Effect.gen(function* () {
    const { devUrl } = yield* ServerConfig.ServerConfig;
    return (app) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const socket = (request.source as { readonly socket?: NodeNet.Socket } | null)?.socket;
        const host = request.headers.host?.toLowerCase();
        if (
          host === undefined ||
          tunnelPeerOfSocket(socket) !== undefined ||
          !isLoopbackAddress(socket?.remoteAddress)
        ) {
          return HttpServerResponse.empty({ status: 404, headers: NO_STORE });
        }
        const https = request.headers["x-forwarded-proto"] === "https";
        if (!https && !(devUrl?.protocol === "http:" && devUrl.host === host)) {
          return HttpServerResponse.empty({ status: 404, headers: NO_STORE });
        }
        // A cookie alone must not let another site act for the guest.
        if (
          request.method !== "GET" &&
          request.method !== "HEAD" &&
          request.headers.origin !== `${https ? "https" : "http"}://${host}`
        ) {
          return HttpServerResponse.empty({ status: 403, headers: NO_STORE });
        }
        return yield* app.pipe(Effect.provideService(GuestFrontAuthority, host));
      });
  }),
).layer;
