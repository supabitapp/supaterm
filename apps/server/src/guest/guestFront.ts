import * as NodeNet from "node:net";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import { guestOfTunnelSocket, tunnelPeerOfSocket } from "../relay/tunnelPeer.ts";
import { GuestAddress } from "./GuestAddress.ts";

/** Who sent a guest request, set only for one that came through a way in for guests. */
export const GuestCaller = Context.Reference<
  | {
      /** The host the guest's link names. */
      readonly host: string;
      /** Tells guests of one link apart for rate limits. It proves nothing about them. */
      readonly id: string;
    }
  | undefined
>("supaterm/guest/GuestCaller", { defaultValue: () => undefined });

const NOT_FOUND = HttpServerResponse.empty({
  status: 404,
  headers: { "cache-control": "no-store" },
});

const isLoopbackAddress = (address: string | undefined) =>
  address !== undefined &&
  ((NodeNet.isIPv4(address) && address.startsWith("127.")) ||
    address === "::1" ||
    address === "::ffff:127.0.0.1");

/**
 * Guests arrive two ways. The guest endpoint's tunnel marks its sockets. The HTTPS front on this
 * machine (Tailscale Serve) connects from loopback, keeps the Host the guest dialed and marks the
 * request as HTTPS. A paired device's tunnel or a request straight from the network gets no
 * answer. Development serves guests on the dev server's own address.
 */
export const layer = HttpRouter.middleware(
  Effect.gen(function* () {
    const { devUrl } = yield* ServerConfig.ServerConfig;
    const { relayHost } = yield* GuestAddress;
    return (app) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const socket = (request.source as { readonly socket?: NodeNet.Socket } | null)?.socket;
        const guest = guestOfTunnelSocket(socket);
        if (guest !== undefined) {
          return yield* app.pipe(
            Effect.provideService(GuestCaller, { host: relayHost, id: guest }),
          );
        }
        const host = request.headers.host?.toLowerCase();
        const https = request.headers["x-forwarded-proto"] === "https";
        if (
          host === undefined ||
          tunnelPeerOfSocket(socket) !== undefined ||
          !isLoopbackAddress(socket?.remoteAddress) ||
          (!https && !(devUrl?.protocol === "http:" && devUrl.host === host))
        ) {
          return NOT_FOUND;
        }
        return yield* app.pipe(
          Effect.provideService(GuestCaller, {
            host,
            id: request.headers["x-forwarded-for"] ?? "",
          }),
        );
      });
  }),
).layer;
