// oxlint-disable effecttsgo/node-builtin-import -- the transport helper hands client streams over a private loopback listener.
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { IrohIngressPreamble, type IrohVia } from "@supaterm/shared/iroh/protocol";
import { after } from "@supaterm/shared/relay/timer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { markTunnelSocket } from "../relay/tunnelPeer.ts";

const MAX_PREAMBLE_BYTES = 4096;
const PREAMBLE_TIMEOUT_MS = 5_000;

export class IrohIngressError extends Schema.TaggedError<IrohIngressError>()("IrohIngressError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The transport ingress could not open.";
  }
}

export class IrohIngress extends Context.Service<
  IrohIngress,
  {
    readonly open: Effect.Effect<
      {
        readonly address: string;
        readonly secret: string;
        readonly onPath: (id: number, via: IrohVia | null) => void;
      },
      IrohIngressError,
      Scope.Scope
    >;
  }
>()("supaterm/iroh/IrohIngress") {}

const decodePreamble = Schema.decodeUnknownOption(Schema.fromJsonString(IrohIngressPreamble));

function secretMatches(expected: Buffer, received: string): boolean {
  const candidate = Buffer.from(received, "utf8");
  return candidate.length === expected.length && NodeCrypto.timingSafeEqual(candidate, expected);
}

function acceptConnection(input: {
  readonly socket: NodeNet.Socket;
  readonly secret: Buffer;
  readonly paths: ReadonlyMap<number, IrohVia>;
  readonly deliver: (socket: NodeNet.Socket, endpointId: string) => void;
}): void {
  const { socket, paths } = input;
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
    if (Option.isNone(preamble) || !secretMatches(input.secret, preamble.value.secret)) {
      return reject();
    }
    cleanup();
    const rest = buffered.subarray(newline + 1);
    // The HTTP server reads unshifted bytes only while the socket keeps flowing, so it is never paused here.
    if (rest.length > 0) socket.unshift(rest);
    const { via, remoteAddress, connectionId } = preamble.value;
    markTunnelSocket(
      socket,
      via === "direct" && remoteAddress !== undefined && NodeNet.isIP(remoteAddress) !== 0
        ? { transport: "direct", remoteAddress }
        : { transport: "relay" },
      connectionId === undefined ? undefined : () => paths.get(connectionId),
    );
    input.deliver(socket, preamble.value.endpointId);
  };
  const cleanup = () => {
    cancelTimer();
    socket.off("data", onData);
    socket.off("error", reject);
  };
  socket.on("data", onData);
  socket.on("error", reject);
}

export const openIrohListener = (
  deliver: (socket: NodeNet.Socket, endpointId: string) => void,
  { allowHalfOpen = false }: { readonly allowHalfOpen?: boolean } = {},
) =>
  Effect.acquireRelease(
    Effect.callback<
      {
        readonly paths: Map<number, IrohVia>;
        readonly listener: NodeNet.Server;
        readonly sockets: Set<NodeNet.Socket>;
        readonly address: string;
        readonly secret: string;
      },
      IrohIngressError
    >((resume) => {
      const secret = NodeCrypto.randomBytes(32).toString("base64url");
      const expected = Buffer.from(secret, "utf8");
      const paths = new Map<number, IrohVia>();
      const sockets = new Set<NodeNet.Socket>();
      const listener = NodeNet.createServer({ allowHalfOpen }, (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        acceptConnection({
          socket,
          secret: expected,
          paths,
          deliver,
        });
      });
      listener.once("error", (cause) => resume(Effect.fail(new IrohIngressError({ cause }))));
      listener.listen(0, "127.0.0.1", () => {
        const address = listener.address() as NodeNet.AddressInfo;
        resume(
          Effect.succeed({
            listener,
            sockets,
            secret,
            paths,
            address: `127.0.0.1:${address.port}`,
          }),
        );
      });
    }),
    ({ listener, sockets }) =>
      Effect.sync(() => {
        listener.close();
        for (const socket of sockets) socket.destroy();
      }),
  ).pipe(
    Effect.map(({ address, secret, paths }) => ({
      address,
      secret,
      onPath: (id: number, via: IrohVia | null) => {
        if (via === null) paths.delete(id);
        else paths.set(id, via);
      },
    })),
  );

export const openIngress = (server: NodeHttp.Server) =>
  openIrohListener((accepted) => server.emit("connection", accepted));

export const layerFromServer = (server: NodeHttp.Server) =>
  Layer.succeed(IrohIngress, IrohIngress.of({ open: openIngress(server) }));
