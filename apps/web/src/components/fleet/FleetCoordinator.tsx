import { fleetComputersToConnect, fleetConnectPlan } from "@supaterm/client-runtime/fleet";
import { useEffect, useEffectEvent } from "react";

import { useEnvironments } from "~/state/environments";
import { fleet, useFleetCandidates, useFleetEnabled } from "~/state/fleet";
import { useAtomCommand } from "~/state/use-atom-command";

/** Opens every Fleet computer this client has not saved yet, through one it holds full access on. */
export function FleetCoordinator() {
  return useFleetEnabled() ? <FleetDiscovery /> : null;
}

function FleetDiscovery() {
  const candidates = useFleetCandidates();
  const { environments } = useEnvironments();
  const connectThrough = useAtomCommand(fleet.connectThrough, { reportFailure: false });
  const saved = new Set(environments.map((environment) => environment.environmentId));
  const plan = fleetConnectPlan(
    candidates.flatMap((candidate) =>
      candidate.fullAccess && candidate.view?.self != null
        ? [{ environmentId: candidate.environmentId, view: candidate.view }]
        : [],
    ),
    saved,
  );
  const missing = plan
    .map(
      (host) =>
        `${host.environmentId}:${fleetComputersToConnect(host.view, saved)
          .map((computer) => computer.key)
          .join(",")}`,
    )
    .join("|");
  const openMissing = useEffectEvent(() => {
    for (const host of plan) {
      void connectThrough({ environmentId: host.environmentId, view: host.view });
    }
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- signs in to Fleet computers on other servers once per change in which ones this client is missing, so a failure waits for the next change
  useEffect(() => {
    if (missing !== "") openMissing();
  }, [missing]);
  return null;
}
