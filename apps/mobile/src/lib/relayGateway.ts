import { logDiagnostic } from "./diagnosticLog";
import * as RelayGateway from "@supaterm/client-runtime/relay";
import { openIrohDoorway } from "@supaterm/shared/iroh/dial";
import { relayStableLoopbackPort } from "@supaterm/shared/iroh/protocol";
import { irohClient } from "./irohClient";
import { liveFetch } from "./liveFetch";

export const layer = RelayGateway.layer({
  available: irohClient !== undefined,
  fetch: liveFetch,
  open: async (address, onPath, route) => {
    const client = irohClient;
    if (client === undefined) throw new Error("This build cannot use the Encrypted Relay.");
    let started: number | undefined = performance.now();
    return openIrohDoorway({
      address,
      // The app has one transport at a time. It is released while the app stays in the
      // background, which takes its doorways with it, and the next request opens another.
      helper: async () => client(),
      route,
      port: relayStableLoopbackPort(address),
      report: (path, recordUpdated) => {
        if (recordUpdated) return onPath(undefined, true);
        if (path) {
          logDiagnostic("relay.path", {
            route: path.via,
            durationMs: started === undefined ? undefined : Math.round(performance.now() - started),
          });
          started = undefined;
        }
        onPath(path);
      },
    });
  },
});
