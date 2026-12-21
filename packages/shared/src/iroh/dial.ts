import {
  DEFAULT_IROH_RELAY_URLS,
  type IrohRoute,
  publishesIrohHomeRelay,
} from "@supaterm/contracts";
import { relayPath, type RelayDoorway, type RelayReport } from "../relay/loopbackPool.ts";
import type { IrohHelperClient } from "./helperClient.ts";
import { irohEndpointIdOfRelayAddress } from "./protocol.ts";

/** How to reach a host nobody has said anything about. */
export const DEFAULT_IROH_ROUTE: IrohRoute = { relayUrls: DEFAULT_IROH_RELAY_URLS };

/**
 * Opens a doorway to the host at `address`, and another once the helper that ran it is gone. The
 * helper makes its home on a relay of a host it has dialed, so it never talks to a relay nobody
 * here chose.
 */
export async function openIrohDoorway(input: {
  readonly address: string;
  readonly helper: () => Promise<IrohHelperClient>;
  readonly route: () => IrohRoute | undefined;
  readonly report: RelayReport;
  readonly port?: number | undefined;
}): Promise<RelayDoorway> {
  const endpointId = irohEndpointIdOfRelayAddress(input.address);
  if (endpointId === null) throw new Error("Not a relay address");
  let closed = false;
  const dial = async () => {
    const helper = await input.helper();
    const route = input.route() ?? DEFAULT_IROH_ROUTE;
    await helper.start(route.relayUrls);
    let alive = true;
    void helper.exited.then(() => {
      alive = false;
    });
    const dialed = await helper.dial(
      {
        endpointId,
        ...route,
        ...(publishesIrohHomeRelay(route.relayUrls) ? { byId: true } : {}),
        ...(input.port === undefined ? {} : { port: input.port }),
      },
      (via, peerIp) => {
        if (!closed) input.report(relayPath(via, peerIp));
      },
    );
    return { ...dialed, alive: () => alive };
  };
  let current = dial();
  await current;
  return {
    prepare: async () => {
      if (closed) throw new Error("Relay doorway closed");
      const dialing = current;
      const opened = await dialing.catch(() => undefined);
      if (opened?.alive()) return opened.origin;
      if (current === dialing) current = dial();
      return (await current).origin;
    },
    close: async () => {
      closed = true;
      (await current.catch(() => undefined))?.close();
    },
  };
}
