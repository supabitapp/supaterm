import { useAtomValue } from "@effect/atom-react";
import type { FleetCandidate } from "@supaterm/client-runtime/fleet";
import { createFleetAtoms } from "@supaterm/client-runtime/state/fleet";
import { sessionHasFullAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { useClientSettings } from "../hooks/useSettings";
import { environmentIdsKey } from "./environmentAtomList";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "./environments";
import { environmentPresentations } from "./presentation";
import { environmentSessionStatesAtom } from "./session";

export const fleet = createFleetAtoms(connectionAtomRuntime);

/** Only computers this client holds full access on are asked about their Fleet. */
const fleetCandidatesAtom = Atom.family((idsKey: string) => {
  const ids = idsKey === "" ? [] : (idsKey.split("\n") as EnvironmentId[]);
  const sessionsAtom = environmentSessionStatesAtom(idsKey);
  return Atom.make((get) => {
    const sessions = get(sessionsAtom);
    const configs = get(environmentPresentations.serverConfigsAtom);
    return ids.map((environmentId, index) => {
      const session = AsyncResult.getOrElse(sessions[index]!, () => null);
      const fullAccess = session !== null && sessionHasFullAccess(session);
      const supportsFleet = configs.get(environmentId)?.environment.capabilities.fleet === true;
      const view =
        fullAccess && supportsFleet
          ? AsyncResult.getOrElse(get(fleet.view({ environmentId, input: {} })), () => undefined)
          : undefined;
      return { environmentId, fullAccess, supportsFleet, view };
    });
  }).pipe(Atom.withLabel(`web-fleet-candidates:${idsKey}`));
});

export function useFleetEnabled(): boolean {
  return useClientSettings((settings) => settings.fleetEnabled);
}

/** Every connected computer, with what this client may do with its Fleet. */
export function useFleetCandidates(): ReadonlyArray<FleetCandidate> {
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const candidates = useAtomValue(fleetCandidatesAtom(environmentIdsKey(connected)));
  return candidates.map((candidate) => ({
    ...candidate,
    local: candidate.environmentId === primary,
  }));
}
