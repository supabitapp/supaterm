// @effect-diagnostics nodeBuiltinImport:off - the helper hands iroh connections over a private loopback listener.
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { after } from "@supaterm/shared/relay/timer";
import type { TunnelPeer } from "@supaterm/shared/relay/tunnelNode";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { markIrohSocket } from "./irohPeer.ts";
import { IngressPreamble } from "./protocol.ts";

const ACKNOWLEDGEMENT = Uint8Array.of(0x06);
const MAX_PREAMBLE_BYTES = 4096;
const PREAMBLE_TIMEOUT_MS = 5_000;

export interface IrohIngressEndpoint {
  readonly address: string;
  readonly secret: string;
}

export class IrohIngressError extends Schema.TaggedError<IrohIngressError>()("IrohIngressError", {
  cause: Schema.Defect(),
}) {}

export class IrohIngress extends Context.Service<
  IrohIngress,
  {
    readonly open: Effect.Effect<IrohIngressEndpoint, IrohIngressError, Scope.Scope>;
  }
>()("supaterm/iroh/IrohIngress") {}

const decodePreamble = Schema.decodeUnknownOption(Schema.fromJsonString(IngressPreamble));

// An address the helper reports is only a peer's if it parses as one; anything else is relayed.
const peerOf = (preamble: IngressPreamble): TunnelPeer =>
  preamble.remoteAddress !== null && NodeNet.isIP(preamble.remoteAddress) !== 0
    ? { transport: "direct", remoteAddress: preamble.remoteAddress }
    : { transport: "relay" };

function secretMatches(expected: Buffer, received: string): boolean {
  const candidate = Buffer.from(received, "utf8");
  return candidate.length === expected.length && NodeCrypto.timingSafeEqual(candidate, expected);
}

function accept(socket: NodeNet.Socket, secret: Buffer, server: NodeHttp.Server): void {
  let buffered: Buffer = Buffer.alloc(0);
  const reject = () => {
    cleanup();
    socket.destroy();
  };
  const cancelTimer = after(PREAMBLE_TIMEOUT_MS, reject);
  const onData = (chunk: Buffer) => {
    buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
    const newline = buffered.indexOf(0x0a);
    if (newline === -1) {
      if (buffered.length > MAX_PREAMBLE_BYTES) reject();
      return;
    }
    if (newline > MAX_PREAMBLE_BYTES) return reject();
    const preamble = decodePreamble(buffered.subarray(0, newline).toString("utf8"));
    if (Option.isNone(preamble) || !secretMatches(secret, preamble.value.secret)) return reject();
    cleanup();
    const rest = buffered.subarray(newline + 1);
    // The HTTP server reads unshifted bytes only while the socket keeps flowing, so it is never paused here.
    if (rest.length > 0) socket.unshift(rest);
    // The helper waits for this byte before opening more, so it cannot overflow the accept queue.
    socket.write(ACKNOWLEDGEMENT);
    markIrohSocket(socket, peerOf(preamble.value));
    server.emit("connection", socket);
  };
  const cleanup = () => {
    cancelTimer();
    socket.off("data", onData);
    socket.off("error", reject);
  };
  socket.on("data", onData);
  socket.on("error", reject);
}

/**
 * Opens a loopback listener that gives the HTTP server each connection whose first line carries
 * this listener's secret, marked with the peer the helper says is on the other end.
 */
export const openIngress = (server: NodeHttp.Server) =>
  Effect.acquireRelease(
    Effect.callback<
      IrohIngressEndpoint & {
        readonly listener: NodeNet.Server;
        readonly sockets: Set<NodeNet.Socket>;
      },
      IrohIngressError
    >((resume) => {
      const secret = NodeCrypto.randomBytes(32).toString("base64url");
      const expected = Buffer.from(secret, "utf8");
      const sockets = new Set<NodeNet.Socket>();
      const listener = NodeNet.createServer((socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        accept(socket, expected, server);
      });
      listener.once("error", (cause) => resume(Effect.fail(new IrohIngressError({ cause }))));
      listener.listen(0, "127.0.0.1", () => {
        const address = listener.address() as NodeNet.AddressInfo;
        resume(Effect.succeed({ listener, sockets, secret, address: `127.0.0.1:${address.port}` }));
      });
    }),
    ({ listener, sockets }) =>
      Effect.sync(() => {
        listener.close();
        for (const socket of sockets) socket.destroy();
      }),
  ).pipe(Effect.map(({ address, secret }): IrohIngressEndpoint => ({ address, secret })));

export const layerFromServer = (server: NodeHttp.Server) =>
  Layer.succeed(IrohIngress, IrohIngress.of({ open: openIngress(server) }));
