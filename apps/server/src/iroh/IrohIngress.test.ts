// @effect-diagnostics nodeBuiltinImport:off - exercises the ingress over real loopback sockets.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { expect } from "vite-plus/test";

import * as RelayIngress from "../relay/RelayIngress.ts";
import { openIngress } from "./IrohIngress.ts";

const layerRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/", Effect.succeed(HttpServerResponse.text("root"))),
  HttpRouter.add(
    "GET",
    "/api/test/peer",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      return HttpServerResponse.jsonUnsafe(
        {
          remoteAddress: Option.getOrNull(request.remoteAddress),
          cookie: request.headers.cookie ?? null,
        },
        { headers: { "set-cookie": "session=leaked; Path=/" } },
      );
    }),
  ),
);

const startHost = Effect.gen(function* () {
  const server = NodeHttp.createServer();
  const context = yield* Layer.build(
    HttpRouter.serve(layerRoutes.pipe(Layer.provide(RelayIngress.layerPathGuard)), {
      disableListenLog: true,
      disableLogger: true,
    }).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(() => server, {
          host: "127.0.0.1",
          port: 0,
          gracefulShutdownTimeout: 0,
        }),
      ),
    ),
  );
  const address = Context.get(context, HttpServer.HttpServer).address;
  if (!("port" in address)) throw new Error("No TCP listener");
  return { ...(yield* openIngress(server)), port: address.port };
});

const exchange = (address: string, text: string) =>
  Effect.callback<string>((resume) => {
    const [host, port] = address.split(":");
    let received = "";
    const socket = NodeNet.connect(Number(port), host!, () => socket.write(text));
    socket.on("data", (data) => {
      received += data.toString("utf8");
    });
    socket.on("close", () => resume(Effect.succeed(received)));
    socket.on("error", () => undefined);
  });

const preamble = (secret: string, remoteAddress: string | null) =>
  `${JSON.stringify({ version: 1, secret, endpointId: "ab".repeat(32), remoteAddress })}\n`;

const request = (path: string) =>
  `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:40000\r\nCookie: session=local\r\nConnection: close\r\n\r\n`;

const ACKNOWLEDGED = "\u0006";
const status = (response: string) => Number(response.slice(ACKNOWLEDGED.length + 9).slice(0, 3));
const body = (response: string) => JSON.parse(response.slice(response.indexOf("\r\n\r\n") + 4));

it.live("gives the server a tunnelled peer that stays inside the relay's paths", () =>
  Effect.gen(function* () {
    const { address, secret, port } = yield* startHost;

    const relayed = yield* exchange(address, preamble(secret, null) + request("/api/test/peer"));
    expect(relayed.startsWith(`${ACKNOWLEDGED}HTTP/1.1 200`)).toBe(true);
    expect(body(relayed)).toEqual({ remoteAddress: "relay", cookie: null });
    expect(relayed.toLowerCase()).not.toContain("set-cookie");

    const direct = yield* exchange(
      address,
      preamble(secret, "203.0.113.9") + request("/api/test/peer"),
    );
    expect(body(direct)).toEqual({ remoteAddress: "203.0.113.9", cookie: null });

    const unparsed = yield* exchange(
      address,
      preamble(secret, "127.0.0.1; evil") + request("/api/test/peer"),
    );
    expect(body(unparsed)).toEqual({ remoteAddress: "relay", cookie: null });

    expect(status(yield* exchange(address, preamble(secret, null) + request("/")))).toBe(404);
    expect((yield* exchange(`127.0.0.1:${port}`, request("/"))).startsWith("HTTP/1.1 200")).toBe(
      true,
    );
    expect(yield* exchange(address, preamble(`${secret}x`, null) + request("/"))).toBe("");
  }).pipe(Effect.scoped),
);
