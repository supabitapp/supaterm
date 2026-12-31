import {
  fleetBaseEnvironment,
  fleetComputersToConnect,
  fleetConnectPlan,
  fleetEnrollable,
  type FleetCandidate,
  type FleetHostView,
} from "@supaterm/client-runtime/fleet";
import { createFleetAtoms } from "@supaterm/client-runtime/state/fleet";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { waitForAtomValue } from "@supaterm/client-runtime/state/wait-for-atom-value";
import { sessionHasFullAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { mobilePreferencesAtom } from "./preferences";
import { environmentPresentations } from "./presentation";
import { environmentSession } from "./session";

export const fleet = createFleetAtoms(connectionAtomRuntime);

export const fleetEnabledAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) && preferences.value.fleetEnabled === true;
}).pipe(Atom.withLabel("mobile-fleet:enabled"));

/** This phone's member key, or null while it is not a Fleet device. Refresh it after joining or leaving. */
export const fleetDeviceKeyAtom = Atom.make((get) =>
  fleet.deviceKey.run(get.registry, undefined),
).pipe(Atom.keepAlive, Atom.withLabel("mobile-fleet:device-key"));

/**
 * Every connected computer as Fleet chooses among them. `loading` holds while a session or a
 * Fleet view that decides the choice has not answered yet.
 */
export const fleetCandidatesAtom = Atom.make((get) => {
  let loading = false;
  const candidates = [...get(environmentPresentations.presentationsAtom)].flatMap(
    ([environmentId, host]): ReadonlyArray<FleetCandidate> => {
      if (host.connection.phase !== "connected") return [];
      const sessionResult = get(environmentSession.sessionStateAtom(environmentId));
      if (AsyncResult.isInitial(sessionResult)) loading = true;
      const session = AsyncResult.getOrElse(sessionResult, () => null);
      const fullAccess = session !== null && sessionHasFullAccess(session);
      const supportsFleet = host.serverConfig?.environment.capabilities.fleet === true;
      const viewResult =
        fullAccess && supportsFleet ? get(fleet.view({ environmentId, input: {} })) : null;
      if (viewResult !== null && AsyncResult.isInitial(viewResult)) loading = true;
      const view =
        viewResult === null ? undefined : AsyncResult.getOrElse(viewResult, () => undefined);
      return [{ environmentId, local: false, fullAccess, supportsFleet, view }];
    },
  );
  return { candidates, loading };
}).pipe(Atom.withLabel("mobile-fleet:candidates"));

const savedEnvironmentIdsAtom = Atom.make(
  (get): ReadonlySet<EnvironmentId> =>
    new Set(get(environmentCatalog.catalogValueAtom).entries.keys()),
).pipe(Atom.withLabel("mobile-fleet:saved"));

/** The Fleet computers to open, each through one computer this app holds full access on. */
export const fleetConnectPlanAtom = Atom.make((get) => {
  const hosts = get(fleetCandidatesAtom).candidates.flatMap(
    ({ environmentId, view }): ReadonlyArray<FleetHostView> =>
      view?.self == null ? [] : [{ environmentId, view }],
  );
  const saved = get(savedEnvironmentIdsAtom);
  const plan = fleetConnectPlan(hosts, saved);
  const missing = [
    ...new Set(
      plan.flatMap(({ view }) =>
        fleetComputersToConnect(view, saved).map((computer) => computer.environmentId),
      ),
    ),
  ].sort();
  return { plan, missing };
}).pipe(Atom.withLabel("mobile-fleet:connect-plan"));

const CANDIDATES_ANSWER_MS = 15_000;

/**
 * Puts the connected computers in one Fleet: the one already in a Fleet, or else the first, and
 * every other one in none yet. Waits for each to say which Fleet it is in, since choosing before
 * then could start a second Fleet.
 */
export async function enrollConnectedComputers(registry: AtomRegistry.AtomRegistry) {
  const release = registry.mount(fleetCandidatesAtom);
  try {
    const answered = await waitForAtomValue({
      registry,
      atom: fleetCandidatesAtom,
      predicate: ({ loading }) => !loading,
      timeoutMs: CANDIDATES_ANSWER_MS,
    });
    if (!answered) return { _tag: "Unanswered" } as const;
    const { candidates } = registry.get(fleetCandidatesAtom);
    const base = fleetBaseEnvironment(candidates);
    if (base === null) return { _tag: "NoComputer" } as const;
    const result = await runAtomCommand(
      registry,
      fleet.migrate,
      { base, others: fleetEnrollable(candidates, base) },
      { reportFailure: false },
    );
    return { _tag: "Migrated", result } as const;
  } finally {
    release();
  }
}
