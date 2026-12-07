// @effect-diagnostics nodeBuiltinImport:off - a helper process hands its connections over a private loopback listener.
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { after } from "@supaterm/shared/relay/timer";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ACKNOWLEDGEMENT = Uint8Array.of(0x06);
const MAX_PREAMBLE_BYTES = 4096;
const PREAMBLE_TIMEOUT_MS = 5_000;

export class PreambleIngressError extends Schema.TaggedError<PreambleIngressError>()(
  "PreambleIngressError",
  { cause: Schema.Defect() },
) {}

function secretMatches(expected: Buffer, received: string): boolean {
  const candidate = Buffer.from(received, "utf8");
  return candidate.length === expected.length && NodeCrypto.timingSafeEqual(candidate, expected);
}

function acceptConnection<Peer>(input: {
  readonly socket: NodeNet.Socket;
  readonly secret: Buffer;
  readonly acknowledge: boolean;
  readonly decode: (
    line: string,
  ) => Option.Option<{ readonly secret: string; readonly peer: Peer }>;
  readonly deliver: (socket: NodeNet.Socket, peer: Peer) => void;
}): void {
  const { socket } = input;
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
    const preamble = input.decode(buffered.subarray(0, newline).toString("utf8"));
    if (Option.isNone(preamble) || !secretMatches(input.secret, preamble.value.secret)) {
      return reject();
    }
    cleanup();
    const rest = buffered.subarray(newline + 1);
    // The HTTP server reads unshifted bytes only while the socket keeps flowing, so it is never paused here.
    if (rest.length > 0) socket.unshift(rest);
    if (input.acknowledge) socket.write(ACKNOWLEDGEMENT);
    input.deliver(socket, preamble.value.peer);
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
 * this listener's secret, after `mark` records who the helper says is on the other end.
 *
 * With `acknowledge`, the helper gets one byte back per accepted connection. A helper that waits
 * for it before opening more cannot fill this listener's accept queue, which the system resets.
 */
export const openPreambleIngress = <Peer>(input: {
  readonly server: NodeHttp.Server;
  readonly acknowledge?: boolean;
  readonly decode: (
    line: string,
  ) => Option.Option<{ readonly secret: string; readonly peer: Peer }>;
  readonly mark: (socket: NodeNet.Socket, peer: Peer) => void;
}) =>
  Effect.acquireRelease(
    Effect.callback<
      {
        readonly listener: NodeNet.Server;
        readonly sockets: Set<NodeNet.Socket>;
        readonly address: string;
        readonly secret: string;
      },
      PreambleIngressError
    >((resume) => {
      const secret = NodeCrypto.randomBytes(32).toString("base64url");
      const expected = Buffer.from(secret, "utf8");
      const sockets = new Set<NodeNet.Socket>();
      const listener = NodeNet.createServer((socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        acceptConnection({
          socket,
          secret: expected,
          acknowledge: input.acknowledge ?? false,
          decode: input.decode,
          deliver: (accepted, peer) => {
            input.mark(accepted, peer);
            input.server.emit("connection", accepted);
          },
        });
      });
      listener.once("error", (cause) => resume(Effect.fail(new PreambleIngressError({ cause }))));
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
  ).pipe(Effect.map(({ address, secret, sockets }) => ({ address, secret, sockets })));
