// @effect-diagnostics nodeBuiltinImport:off - the sidecar hands tailnet connections over a private loopback listener.
import type * as NodeHttp from "node:http";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { openPreambleIngress, type PreambleIngressError } from "../process/preambleIngress.ts";
import { IngressPreamble } from "./protocol.ts";
import { markTailnetSocket, type TailnetPeer, tailnetPeerOfSocket } from "./tailnetPeer.ts";

interface TailnetIngressEndpoint {
  readonly address: string;
  readonly secret: string;
  readonly disconnect: (refused: (peer: TailnetPeer) => boolean) => void;
}

export class TailnetIngress extends Context.Service<
  TailnetIngress,
  {
    readonly open: Effect.Effect<TailnetIngressEndpoint, PreambleIngressError, Scope.Scope>;
  }
>()("supaterm/tailnet/TailnetIngress") {}

const decodePreamble = Schema.decodeUnknownOption(Schema.fromJsonString(IngressPreamble));

export const openIngress = (server: NodeHttp.Server) =>
  openPreambleIngress({
    server,
    decode: (line) =>
      Option.map(decodePreamble(line), (preamble) => ({ secret: preamble.secret, peer: preamble })),
    mark: (socket, preamble: IngressPreamble) =>
      markTailnetSocket(socket, {
        tls: preamble.tls,
        remoteAddress: preamble.remoteAddress,
        remotePort: preamble.remotePort,
        identity: preamble.identity,
      }),
  }).pipe(
    Effect.map(({ address, secret, sockets }) => ({
      address,
      secret,
      disconnect: (refused: (peer: TailnetPeer) => boolean) => {
        for (const socket of sockets) {
          const peer = tailnetPeerOfSocket(socket);
          if (peer !== undefined && refused(peer)) socket.destroy();
        }
      },
    })),
  );

export const layerFromServer = (server: NodeHttp.Server) =>
  Layer.succeed(TailnetIngress, TailnetIngress.of({ open: openIngress(server) }));
