import * as NodeNet from "node:net";
import { TunnelSocket, type TunnelPeer } from "@supaterm/shared/relay/tunnelNode";

const livePaths = new WeakMap<NodeNet.Socket, () => TunnelPeer["transport"] | undefined>();
const peerKey = Symbol("supaterm.tunnelPeer");

/**
 * Tunneled bytes reach the HTTP server on a loopback socket. The socket takes
 * its peer's address so nothing downstream treats the remote client as local.
 */
export function markTunnelSocket(
  socket: NodeNet.Socket,
  peer: TunnelPeer,
  currentPath?: () => TunnelPeer["transport"] | undefined,
): void {
  if (currentPath) livePaths.set(socket, currentPath);
  const remoteAddress = peer.transport === "relay" ? "relay" : peer.remoteAddress;
  const remoteFamily =
    peer.transport === "relay" ? "relay" : NodeNet.isIPv6(remoteAddress) ? "IPv6" : "IPv4";
  Object.defineProperty(socket, peerKey, { value: peer });
  Object.defineProperty(socket, "remoteAddress", { value: remoteAddress });
  Object.defineProperty(socket, "remoteFamily", { value: remoteFamily });
  Object.defineProperty(socket, "remotePort", { value: 0 });
}

export function tunnelPeerOfSocket(socket: unknown): TunnelPeer | undefined {
  if (!(socket instanceof NodeNet.Socket) || !Object.hasOwn(socket, peerKey)) return undefined;
  return (socket as unknown as Record<typeof peerKey, TunnelPeer>)[peerKey];
}

export const tunnelTransportOfSocket = (socket: unknown) =>
  socket instanceof TunnelSocket ? socket.transport : tunnelPeerOfSocket(socket)?.transport;

export const mediaPath = (socket: NodeNet.Socket) =>
  livePaths.get(socket)?.() ?? tunnelTransportOfSocket(socket) ?? "untunneled";
