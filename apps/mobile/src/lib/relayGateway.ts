import { logDiagnostic } from "./diagnosticLog";
import * as RelayGateway from "@supaterm/client-runtime/relay";
import { answersDescriptor } from "@supaterm/shared/iroh/chooser";
import { dialIrohDoorway } from "@supaterm/shared/iroh/dial";
import { openPreferredDoorway } from "@supaterm/shared/iroh/doorway";
import { relayStableLoopbackPort } from "@supaterm/shared/iroh/protocol";
import { relayPath } from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import { directTunnelUrls, type TunnelVia } from "@supaterm/shared/relay/tunnel";
import { irohClient } from "./irohClient";

type Report = (via: TunnelVia | undefined) => void;

const answers = answersDescriptor((input, init) => globalThis.fetch(input, init));

export const layer = RelayGateway.layer({
  usesIroh: irohClient !== undefined,
  fetch: (input, init) => globalThis.fetch(input, init),
  open: async (address, relayUrl, directUrls, onPath, iroh) => {
    let started: number | undefined = performance.now();
    const report: RelayGateway.RelayReport = (path) => {
      if (path) {
        logDiagnostic("relay.path", {
          route: path.via,
          durationMs: started === undefined ? undefined : Math.round(performance.now() - started),
        });
        started = undefined;
      }
      onPath(path);
    };
    const { default: NativeRelay } = await import("../../modules/supaterm-relay-tunnel");
    const identity = canonicalRelayAddress(address);
    const watchLegacy = (onVia: Report) => {
      let via: TunnelVia | undefined;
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
      const subscription = watchLegacy((via) => report(relayPath(via)));
      return {
        prepare: startLegacy,
        close: async () => {
          subscription.remove();
          await NativeRelay.stop(address);
        },
      };
    }
    const doorway = await openPreferredDoorway({
      // The app has one transport at a time, and a new one starts after the last was released.
      iroh: (onVia) =>
        dialIrohDoorway(
          client(),
          address,
          iroh() ?? route,
          onVia,
          relayStableLoopbackPort(address),
        ),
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
      prepare: async (choosing) => {
        if (choosing === "connecting" || !doorway.alive()) await doorway.refresh();
        else if (choosing === "upgrading") await doorway.upgrade();
        return doorway.transport() === "legacy" ? startLegacy() : doorway.origin;
      },
      close: () => doorway.close(),
    };
  },
});
