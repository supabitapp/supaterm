import type * as NodeNet from "node:net";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { guestOfTunnelSocket } from "../relay/tunnelPeer.ts";

/** Tells guests of one link apart for rate limits. It proves nothing about them. */
export const GuestCaller = Context.Reference<string>("supaterm/guest/GuestCaller", {
  defaultValue: () => "",
});

const NOT_FOUND = HttpServerResponse.empty({
  status: 404,
  headers: { "cache-control": "no-store" },
});

/** Guests arrive only through the guest endpoint, whose tunnel marks its sockets. */
export const layer = HttpRouter.middleware((app) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const guest = guestOfTunnelSocket(
      (request.source as { readonly socket?: NodeNet.Socket } | null)?.socket,
    );
    return guest === undefined
      ? NOT_FOUND
      : yield* app.pipe(Effect.provideService(GuestCaller, guest));
  }),
).layer;
