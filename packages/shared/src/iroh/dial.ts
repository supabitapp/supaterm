import type { IrohRoute } from "@supaterm/contracts";
import type { LoopbackRelay } from "../relay/loopbackPool.ts";
import type { TunnelVia } from "../relay/tunnel.ts";
import type { IrohHelperClient } from "./helperClient.ts";
import { irohEndpointIdOfRelayAddress } from "./protocol.ts";

/** A doorway on the new transport dies with its helper. A dead one is opened again, not checked. */
export interface IrohDoorway extends LoopbackRelay {
  readonly alive?: () => boolean;
}

/**
 * Opens a doorway to the host at `address` through a running helper. The helper
 * makes its home on a relay of a host it has dialed, so it never talks to a
 * relay nobody here chose.
 */
export async function dialIrohDoorway(
  running: IrohHelperClient,
  address: string,
  route: IrohRoute,
  report?: (via: TunnelVia | undefined, peerIp?: string) => void,
  port?: number,
): Promise<IrohDoorway> {
  const endpointId = irohEndpointIdOfRelayAddress(address);
  if (endpointId === null) throw new Error("Not a relay address");
  await running.start(route.relayUrls);
  const dialed = await running.dial(
    { endpointId, ...route, ...(port === undefined ? {} : { port }) },
    report,
  );
  let alive = true;
  void running.exited.then(() => {
    alive = false;
  });
  return { origin: dialed.origin, alive: () => alive, close: async () => dialed.close() };
}
