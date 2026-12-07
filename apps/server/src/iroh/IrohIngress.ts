// @effect-diagnostics nodeBuiltinImport:off - the helper hands iroh connections over a private loopback listener.
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import type { TunnelPeer } from "@supaterm/shared/relay/tunnelNode";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { openPreambleIngress, type PreambleIngressError } from "../process/preambleIngress.ts";
import { markIrohSocket } from "./irohPeer.ts";
import { IngressPreamble } from "./protocol.ts";

export interface IrohIngressEndpoint {
  readonly address: string;
  readonly secret: string;
}

export class IrohIngress extends Context.Service<
  IrohIngress,
  {
    readonly open: Effect.Effect<IrohIngressEndpoint, PreambleIngressError, Scope.Scope>;
  }
>()("supaterm/iroh/IrohIngress") {}

const decodePreamble = Schema.decodeUnknownOption(Schema.fromJsonString(IngressPreamble));

// An address the helper reports is only a peer's if it parses as one; anything else is relayed.
const peerOf = (preamble: IngressPreamble): TunnelPeer =>
  preamble.remoteAddress !== null && NodeNet.isIP(preamble.remoteAddress) !== 0
    ? { transport: "direct", remoteAddress: preamble.remoteAddress }
    : { transport: "relay" };

export const openIngress = (server: NodeHttp.Server) =>
  openPreambleIngress({
    server,
    acknowledge: true,
    decode: (line) =>
      Option.map(decodePreamble(line), (preamble) => ({
        secret: preamble.secret,
        peer: peerOf(preamble),
      })),
    mark: markIrohSocket,
  }).pipe(Effect.map(({ address, secret }) => ({ address, secret })));

export const layerFromServer = (server: NodeHttp.Server) =>
  Layer.succeed(IrohIngress, IrohIngress.of({ open: openIngress(server) }));
