// oxlint-disable effecttsgo/node-builtin-import -- exercises the ingress over real loopback sockets.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";

import { tunnelTransportOfSocket, tunnelPeerOfSocket } from "../relay/tunnelPeer.ts";
import { openIngress } from "./IrohIngress.ts";

const exchange = (address: string, chunks: ReadonlyArray<string>) =>
  Effect.callback<string>((resume) => {
    const [host, port] = address.split(":");
    let received = "";
    const socket = NodeNet.connect(Number(port), host!, () => {
      for (const chunk of chunks) socket.write(chunk);
    });
    socket.on("data", (data) => {
      received += data.toString("utf8");
    });
    socket.on("close", () => resume(Effect.succeed(received)));
    socket.on("error", () => undefined);
  });

const preamble = (secret: string, overrides: Record<string, unknown> = {}) =>
  `${JSON.stringify({ secret, endpointId: "ab".repeat(32), via: "relay", ...overrides })}\n`;

const request = "GET /probe HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";

const withIngress = Effect.gen(function* () {
  const server = NodeHttp.createServer((incoming, response) => {
    response.end(
      JSON.stringify({
        url: incoming.url,
        remoteAddress: incoming.socket.remoteAddress,
        peer: tunnelPeerOfSocket(incoming.socket) ?? null,
      }),
    );
  });
  return yield* openIngress(server);
});

const body = (response: string) => JSON.parse(response.slice(response.indexOf("\r\n\r\n") + 4));

it.live("hands a stream to the HTTP server as its remote peer, never as a loopback caller", () =>
  Effect.gen(function* () {
    const { address, secret } = yield* withIngress;
    const relayed = preamble(secret);
    expect(
      body(yield* exchange(address, [relayed.slice(0, 20), relayed.slice(20) + request])),
    ).toEqual({ url: "/probe", remoteAddress: "relay", peer: { transport: "relay" } });
    expect(
      body(
        yield* exchange(address, [
          preamble(secret, { via: "direct", remoteAddress: "192.168.1.20" }) + request,
        ]),
      ),
    ).toEqual({
      url: "/probe",
      remoteAddress: "192.168.1.20",
      peer: { transport: "direct", remoteAddress: "192.168.1.20" },
    });
    expect(
      body(
        yield* exchange(address, [
          preamble(secret, { via: "direct", remoteAddress: "localhost" }) + request,
        ]),
      ),
    ).toEqual({ url: "/probe", remoteAddress: "relay", peer: { transport: "relay" } });
  }).pipe(Effect.scoped),
);

it.live("tracks path changes for the matching connection without changing its original peer", () =>
  Effect.gen(function* () {
    const server = NodeHttp.createServer((incoming, response) => {
      const { socket } = incoming;
      const initial = tunnelTransportOfSocket(socket);
      ingress.onPath(2, "direct");
      const unrelated = tunnelTransportOfSocket(socket);
      ingress.onPath(1, "direct");
      const upgraded = tunnelTransportOfSocket(socket);
      ingress.onPath(1, "relay");
      response.end(
        JSON.stringify([
          initial,
          unrelated,
          upgraded,
          socket.remoteAddress,
          tunnelTransportOfSocket(socket),
        ]),
      );
    });
    const ingress = yield* openIngress(server);
    const header = preamble(ingress.secret, { connectionId: 1 });
    expect(body(yield* exchange(ingress.address, [header + request]))).toEqual([
      "relay",
      "relay",
      "direct",
      "relay",
      "relay",
    ]);
  }).pipe(Effect.scoped),
);

it.live("closes a connection whose preamble is wrong or oversized", () =>
  Effect.gen(function* () {
    const { address, secret } = yield* withIngress;
    expect(yield* exchange(address, [preamble(`${secret}x`) + request])).toBe("");
    expect(yield* exchange(address, ["not json\n" + request])).toBe("");
    expect(yield* exchange(address, [request])).toBe("");
    expect(yield* exchange(address, ["x".repeat(5000)])).toBe("");
  }).pipe(Effect.scoped),
);
