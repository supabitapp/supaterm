import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { useContext, useEffect } from "react";

import { environmentCatalog } from "../../connection/catalog";
import {
  fleet,
  fleetConnectPlanAtom,
  fleetDeviceKeyAtom,
  fleetEnabledAtom,
} from "../../state/fleet";
import { foregroundReturnsAtom } from "../../state/threads";

export function FleetDiscoveryCoordinator() {
  return useAtomValue(fleetEnabledAtom) ? <FleetDiscovery /> : null;
}

function FleetDiscovery() {
  const registry = useContext(RegistryContext);
  const foregroundReturns = useAtomValue(foregroundReturnsAtom);
  const saved = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    [...catalog.entries.keys()].sort().join("\0"),
  );
  const missing = useAtomValue(fleetConnectPlanAtom, (plan) => plan.missing.join("\0"));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- opens the Fleet computers this app has not saved through one it holds full access on, once per set of missing computers so a failure does not retry on every render
  useEffect(() => {
    if (missing === "") return;
    for (const host of registry.get(fleetConnectPlanAtom).plan) {
      void runAtomCommand(registry, fleet.connectThrough, host, { reportFailure: false });
    }
  }, [registry, missing]);
  return <FleetDeviceSignIn key={`${foregroundReturns}\0${saved}`} />;
}

/** Remounts as the app opens or returns and as its saved computers change. */
function FleetDeviceSignIn() {
  const registry = useContext(RegistryContext);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- signs this device in to the Fleet computers it has not saved yet
  useEffect(() => {
    void runAtomCommand(registry, fleet.connectAsDevice, undefined, {
      reportFailure: false,
    }).then(() => registry.refresh(fleetDeviceKeyAtom));
  }, [registry]);
  return null;
}
