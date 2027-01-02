import { activeConnectionRoute } from "@supaterm/client-runtime/environment-page";
import { EnvironmentRegistry, routeHttpBaseUrl } from "@supaterm/client-runtime/connection";
import { linkableMachine, type LinkableMachine } from "@supaterm/client-runtime/link-request";
import {
  createAppFleetAtoms,
  createFleetEnvironmentAtoms,
  type FleetHost,
  turnsOnWhenOpened,
} from "@supaterm/client-runtime/state/fleet";
import { createRuntimeCommand, runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import type { NavigationState, PartialState } from "@react-navigation/native";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { findLinkedRoute } from "../lib/appLinking";
import { appAtomRegistry } from "./atom-registry";
import { environmentActionLabelsAtom, environmentPresentations } from "./presentation";
import { environmentSession } from "./session";

export const fleetEnvironment = createFleetEnvironmentAtoms(connectionAtomRuntime);
export const appFleets = createAppFleetAtoms(connectionAtomRuntime, environmentCatalog);

/** The connected computers that can be in a fleet and let this app change that. */
const fleetHostIdsAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, host]) =>
    host.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.fleetComputers === true &&
    get(fleetEnvironment.create.permissionAtom(environmentId))
      ? [environmentId]
      : [],
  ),
).pipe(Atom.withLabel("mobile-fleet:host-ids"));

/** Whether there is anything to show about fleets. Asks no computer. */
export const fleetAvailableAtom = Atom.make(
  (get) => get(fleetHostIdsAtom).length > 0 || get(appFleets.appFleetsAtom).length > 0,
).pipe(Atom.withLabel("mobile-fleet:available"));

export interface ConnectedFleetHost extends FleetHost {
  /** It was asked and could not say. */
  readonly failed: boolean;
}

/** Every connected computer's own view of its fleet, followed while a screen reads this. */
export const fleetHostsAtom = Atom.make((get): ReadonlyArray<ConnectedFleetHost> => {
  const labels = get(environmentActionLabelsAtom);
  const presentations = get(environmentPresentations.presentationsAtom);
  return get(fleetHostIdsAtom).map((environmentId) => {
    const snapshot = get(fleetEnvironment.fleetSnapshot(environmentId));
    return {
      environmentId,
      label:
        labels.get(environmentId) ??
        presentations.get(environmentId)?.entry.target.label ??
        environmentId,
      snapshot: AsyncResult.getOrElse(snapshot, () => null),
      failed: snapshot._tag === "Failure",
    };
  });
}).pipe(Atom.withLabel("mobile-fleet:hosts"));

/**
 * Opening something on a fleet computer that is switched off is the user's choice to use it. Says
 * whether it turned one on, and leaves every other machine as it is.
 */
export const turnOnFleetComputerCommand = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile-fleet:turn-on-computer",
  execute: Effect.fn("FleetComputer.turnOn")(function* (environmentId: EnvironmentId) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
    if (!turnsOnWhenOpened(entry)) return false;
    yield* registry.setEnabled(environmentId, true);
    return true;
  }),
});

export const turnOnFleetComputer = (environmentId: EnvironmentId): void =>
  void runAtomCommand(appAtomRegistry, turnOnFleetComputerCommand, environmentId);

/** A link to a thread on a fleet computer that is switched off turns it on. */
export function turnOnLinkedFleetComputer(
  state: PartialState<NavigationState> | undefined,
): PartialState<NavigationState> | undefined {
  const params = findLinkedRoute(state, ["Thread"])?.params;
  if (
    params !== undefined &&
    "environmentId" in params &&
    typeof params.environmentId === "string"
  ) {
    turnOnFleetComputer(EnvironmentId.make(params.environmentId));
  }
  return state;
}

/** Where a connected computer answers, for an invitation another computer opens. */
export function readInviter(environmentId: EnvironmentId): LinkableMachine | null {
  const presentation = appAtomRegistry.get(
    environmentPresentations.presentationAtom(environmentId),
  );
  return presentation === null ? null : linkableMachine({ ...presentation, environmentId });
}

/** The same, for an invitation this app opens itself: the address it is using comes first. */
export function readInviterForThisApp(environmentId: EnvironmentId): LinkableMachine | null {
  const inviter = readInviter(environmentId);
  const entry = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  if (inviter === null || entry === undefined) return inviter;
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  const route = activeConnectionRoute(entry, true, prepared?.target ?? null);
  const current = route === null ? null : routeHttpBaseUrl(route);
  return current === null
    ? inviter
    : { ...inviter, urls: [current, ...inviter.urls.filter((url) => url !== current)] };
}
