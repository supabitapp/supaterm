import * as Cookies from "effect/http/Cookies";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { GUEST_ROUTE_PREFIX } from "@supaterm/contracts/guestShare";
import { SPEECH_STREAM_PATH } from "@supaterm/contracts/speech";
import { guestOfTunnelSocket, tunnelTransportOfSocket } from "./tunnelPeer.ts";

const socketOf = ({ source }: HttpServerRequest.HttpServerRequest) =>
  source instanceof Object && "socket" in source ? source.socket : undefined;

// A linked environment signs in and calls tools here over the same tunnel a client uses.
const PEER_LINK_PATHS = new Set([
  "/mcp",
  "/oauth/mcp/register",
  "/oauth/mcp/decision",
  "/oauth/mcp/token",
  "/oauth/mcp/revoke",
]);

const isGuestPath = (pathname: string) => pathname.startsWith(`${GUEST_ROUTE_PREFIX}/`);

const isRelayPath = (pathname: string) =>
  pathname === "/ws" ||
  pathname === SPEECH_STREAM_PATH ||
  // Guests have an endpoint of their own; a paired device's tunnel is not a way in for them.
  (pathname.startsWith("/api/") && !isGuestPath(pathname)) ||
  pathname === "/oauth/token" ||
  pathname === "/.well-known/supaterm/environment" ||
  PEER_LINK_PATHS.has(pathname);

// Browsers attach cookies by host, not port, so a cookie inside a tunnel can
// belong to any other local server. Tunneled requests carry their own Bearer
// credentials, and cookies neither authenticate them nor come back.
export const layerPathGuard = HttpRouter.middleware(
  (app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const socket = socketOf(request);
      if (tunnelTransportOfSocket(socket) === undefined) return yield* app;
      const { pathname } = new URL(request.url, "http://relay");
      const opens = guestOfTunnelSocket(socket) === undefined ? isRelayPath : isGuestPath;
      if (!opens(pathname)) return HttpServerResponse.empty({ status: 404 });
      return (yield* app.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          request.modify({ headers: Headers.remove(request.headers, "cookie") }),
        ),
      )).pipe(
        HttpServerResponse.removeHeader("set-cookie"),
        HttpServerResponse.updateCookies(() => Cookies.empty),
      );
    }),
  { global: true },
);
