// oxlint-disable effecttsgo/node-builtin-import -- identifies the synthetic Node HTTP socket.
import type * as NodeHttp from "node:http";
import type { TunnelStream } from "@supaterm/shared/relay/tunnel";
import { type TunnelPeer, TunnelSocket } from "@supaterm/shared/relay/tunnelNode";
import * as Context from "effect/Context";
import * as Cookies from "effect/http/Cookies";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { SPEECH_STREAM_PATH } from "@supaterm/contracts";
import { tunnelPeerOfSocket } from "./tunnelPeer.ts";

export class RelayIngress extends Context.Service<
  RelayIngress,
  {
    readonly accept: (stream: TunnelStream, peer: TunnelPeer) => void;
  }
>()("supaterm/relay/RelayIngress") {}

export const layerFromServer = (server: NodeHttp.Server) =>
  Layer.succeed(
    RelayIngress,
    RelayIngress.of({
      accept: (stream, peer) => {
        server.emit("connection", new TunnelSocket(stream, peer));
      },
    }),
  );

const tunnelTransport = (request: HttpServerRequest.HttpServerRequest) => {
  const source = request.source;
  if (!(source instanceof Object) || !("socket" in source)) return undefined;
  return source.socket instanceof TunnelSocket
    ? source.socket.transport
    : tunnelPeerOfSocket(source.socket)?.transport;
};

// A linked environment signs in and calls tools here over the same tunnel a client uses.
const PEER_LINK_PATHS = new Set([
  "/mcp",
  "/oauth/mcp/register",
  "/oauth/mcp/decision",
  "/oauth/mcp/token",
  "/oauth/mcp/revoke",
]);

export const isRelayPath = (pathname: string) =>
  pathname === "/ws" ||
  pathname === SPEECH_STREAM_PATH ||
  // Guests come through the guest address only: a redeem here would spend the link and lose
  // its session cookie, which this ingress strips.
  (pathname.startsWith("/api/") && !pathname.startsWith("/api/guest/")) ||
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
      if (tunnelTransport(request) === undefined) return yield* app;
      if (!isRelayPath(new URL(request.url, "http://relay").pathname))
        return HttpServerResponse.empty({ status: 404 });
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
