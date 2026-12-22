import * as NodeNet from "node:net";
import { TunnelSocket, type TunnelPeer } from "@supaterm/shared/relay/tunnelNode";

const tunnelSockets = new WeakMap<
  NodeNet.Socket,
  {
    readonly peer: TunnelPeer;
    readonly currentPath: (() => TunnelPeer["transport"] | undefined) | undefined;
  }
>();
const guestSockets = new WeakMap<object, string>();

/**
 * Tunneled bytes reach the HTTP server on a loopback socket. The socket takes
 * its peer's address so nothing downstream treats the remote client as local.
 */
export function markTunnelSocket(
  socket: NodeNet.Socket,
  peer: TunnelPeer,
  currentPath?: () => TunnelPeer["transport"] | undefined,
): void {
  const remoteAddress = peer.transport === "relay" ? "relay" : peer.remoteAddress;
  const remoteFamily =
    peer.transport === "relay" ? "relay" : NodeNet.isIPv6(remoteAddress) ? "IPv6" : "IPv4";
  tunnelSockets.set(socket, { peer, currentPath });
  Object.defineProperty(socket, "remoteAddress", { value: remoteAddress });
  Object.defineProperty(socket, "remoteFamily", { value: remoteFamily });
  Object.defineProperty(socket, "remotePort", { value: 0 });
}

/** The stream came to the endpoint guest links name, so it opens guest routes and nothing else. */
export function markGuestTunnelSocket(socket: NodeNet.Socket, endpointId: string): void {
  markTunnelSocket(socket, { transport: "relay" });
  guestSockets.set(socket, endpointId);
}

/** The guest's endpoint, a new one per page, or undefined for a socket no guest link opened. */
export const guestOfTunnelSocket = (socket: unknown) =>
  socket instanceof Object ? guestSockets.get(socket) : undefined;

export const tunnelPeerOfSocket = (socket: unknown) =>
  socket instanceof NodeNet.Socket ? tunnelSockets.get(socket)?.peer : undefined;

export function tunnelTransportOfSocket(socket: unknown) {
  if (socket instanceof TunnelSocket) return socket.transport;
  if (!(socket instanceof NodeNet.Socket)) return undefined;
  const tunnel = tunnelSockets.get(socket);
  return tunnel?.currentPath?.() ?? tunnel?.peer.transport;
}
