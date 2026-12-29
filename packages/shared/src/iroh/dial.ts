import {
  DEFAULT_IROH_RELAY_URLS,
  publishesIrohHomeRelay,
  type IrohRoute,
} from "@supaterm/contracts/relay";
import * as Equal from "effect/Equal";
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
  const targetOf = (route: IrohRoute) => ({
    endpointId,
    ...route,
    ...(publishesIrohHomeRelay(route.relayUrls) ? { byId: true } : {}),
    ...(input.port === undefined ? {} : { port: input.port }),
  });
  const dial = async () => {
    const helper = await input.helper();
    let route = input.route() ?? DEFAULT_IROH_ROUTE;
    await helper.start(route.relayUrls);
    let alive = true;
    void helper.exited.then(() => {
      alive = false;
    });
    const dialed = await helper.dial(targetOf(route), (via, peerIp, recordUpdated) => {
      if (closed) return;
      if (recordUpdated) input.report(undefined, true);
      else input.report(relayPath(via, peerIp));
    });
    return {
      ...dialed,
      alive: () => alive,
      /** A client learns a host's addresses and home relay from a connection, after it opened. */
      follow: () => {
        const latest = input.route() ?? DEFAULT_IROH_ROUTE;
        if (Equal.equals(latest, route)) return;
        route = latest;
        dialed.retarget(targetOf(route));
      },
    };
  };
  let current = dial();
  await current;
  return {
    prepare: async () => {
      const dialing = current;
      const opened = await dialing.catch(() => undefined);
      if (closed) throw new Error("Relay doorway closed");
      if (opened?.alive()) {
        opened.follow();
        return opened.origin;
      }
      if (current === dialing) current = dial();
      return (await current).origin;
    },
    close: async () => {
      closed = true;
      (await current.catch(() => undefined))?.close();
    },
  };
}
