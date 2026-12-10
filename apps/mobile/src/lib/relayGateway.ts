import * as RelayGateway from "@supaterm/client-runtime/relay";
import { answersDescriptor, type IrohRoute } from "@supaterm/shared/iroh/chooser";
import { openPreferredDoorway, type IrohDoorway } from "@supaterm/shared/iroh/doorway";
import type { IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import {
  irohEndpointIdOfRelayAddress,
  relayStableLoopbackPort,
} from "@supaterm/shared/iroh/protocol";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import { directTunnelUrls } from "@supaterm/shared/relay/tunnel";
import { irohClient } from "./irohClient";

type Report = (via: RelayGateway.RelayTransport | undefined) => void;

const answers = answersDescriptor((input, init) => globalThis.fetch(input, init));

async function dialIroh(
  client: () => IrohHelperClient,
  address: string,
  route: IrohRoute,
  report: Report,
): Promise<IrohDoorway> {
  const endpointId = irohEndpointIdOfRelayAddress(address);
  if (endpointId === null) throw new Error("Not a relay address");
  // The app has one transport at a time, and a new one starts after the last was released.
  const running = client();
  await running.start(route.relayUrl);
  const port = relayStableLoopbackPort(address);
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

export const layer = RelayGateway.layer({
  usesIroh: irohClient !== undefined,
  fetch: (input, init) => globalThis.fetch(input, init),
  open: async (address, relayUrl, directUrls, report, iroh) => {
    const { default: NativeRelay } = await import("../../modules/supaterm-relay-tunnel");
    const identity = canonicalRelayAddress(address);
    const watchLegacy = (onVia: Report) => {
      let via: RelayGateway.RelayTransport | undefined;
      return NativeRelay.addListener("onStatus", (status) => {
        if (canonicalRelayAddress(status.hostAddress) !== identity || status.via === via) return;
        via = status.via;
        onVia(via);
      });
    };
    // Starting again is how the legacy tunnel resumes after the app was in the background.
    const startLegacy = async () =>
      (
        await NativeRelay.start({
          hostAddress: address,
          relayUrl,
          directUrls: directTunnelUrls(directUrls(), relayUrl),
        })
      ).origin;
    const route = iroh();
    const client = irohClient;
    if (route === undefined || client === undefined) {
      const subscription = watchLegacy(report);
      return {
        prepare: startLegacy,
        close: async () => {
          subscription.remove();
          await NativeRelay.stop(address);
        },
      };
    }
    const doorway = await openPreferredDoorway({
      iroh: (onVia) => dialIroh(client, address, iroh() ?? route, onVia),
      legacy: async (onVia) => {
        const subscription = watchLegacy(onVia);
        const close = async () => {
          subscription.remove();
          await NativeRelay.stop(address);
        };
        try {
          return { origin: await startLegacy(), close };
        } catch (error) {
          subscription.remove();
          throw error;
        }
      },
      answers,
      report,
    });
    return {
      // The transport is released while the app stays in the background, which
      // takes its doorway with it. The next request opens another.
      prepare: async (connecting) => {
        if (connecting === true || !doorway.alive()) await doorway.refresh();
        return doorway.transport() === "legacy" ? startLegacy() : doorway.origin;
      },
      close: () => doorway.close(),
    };
  },
});
