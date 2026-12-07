// @effect-diagnostics nodeBuiltinImport:off - marks the Node sockets that the iroh ingress hands to the HTTP server.
import * as NodeNet from "node:net";
import type { TunnelPeer } from "@supaterm/shared/relay/tunnelNode";

const peerKey = Symbol("supaterm.irohPeer");

// Named as the relay tunnel names its sockets, so a tunnelled peer reads the same on either transport.
export function markIrohSocket(socket: NodeNet.Socket, peer: TunnelPeer): void {
  const remoteAddress = peer.transport === "relay" ? "relay" : peer.remoteAddress;
  Object.defineProperty(socket, peerKey, { value: peer });
  Object.defineProperty(socket, "remoteAddress", { value: remoteAddress });
  Object.defineProperty(socket, "remoteFamily", {
    value: peer.transport === "relay" ? "relay" : NodeNet.isIPv6(remoteAddress) ? "IPv6" : "IPv4",
  });
  Object.defineProperty(socket, "remotePort", { value: 0 });
}

export function irohPeerOfSocket(socket: unknown): TunnelPeer | undefined {
  if (!(socket instanceof NodeNet.Socket) || !Object.hasOwn(socket, peerKey)) return undefined;
  return (socket as unknown as Record<typeof peerKey, TunnelPeer>)[peerKey];
}
