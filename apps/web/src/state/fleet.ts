import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  connectionRoutes,
  type PairingOutcome,
  routeForTarget,
  routeHttpBaseUrl,
} from "@supaterm/client-runtime/connection";
import { linkableMachine } from "@supaterm/client-runtime/link-request";
import {
  createAppFleetAtoms,
  createFleetEnvironmentAtoms,
  turnsOnWhenOpened,
} from "@supaterm/client-runtime/state/fleet";
import { runAtomCommand, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { waitForAtomValue } from "@supaterm/client-runtime/state/wait-for-atom-value";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetId, FleetSnapshot } from "@supaterm/contracts/fleet";
import { buildPairingUrl } from "@supaterm/shared/remote";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import { useContext } from "react";

import { environmentCatalog } from "../connection/catalog";
import { connectPairing } from "../connection/onboarding";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentAtomList, environmentIdsKey } from "./environmentAtomList";
import {
  type EnvironmentPresentation,
  readEnvironment,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "./environments";
import { environmentPresentations } from "./presentation";
import { formatEnvironmentQueryError } from "./query";
import { readPreparedConnection } from "./session";

export const fleetEnvironment = createFleetEnvironmentAtoms(connectionAtomRuntime);

export const { appFleetsAtom, forgetComputer, restoreComputer, signOut } = createAppFleetAtoms(
  connectionAtomRuntime,
  environmentCatalog,
);

/** Every fleet command needs the same full access, so one stands for all of them. */
const fleetPermissionsAtom = environmentAtomList(
  "fleet:permissions",
  fleetEnvironment.create.permissionAtom,
);

const fleetSnapshotsAtom = environmentAtomList("fleet:snapshots", fleetEnvironment.fleetSnapshot);

/** The connected computers whose fleet this app may see and change, this machine's own first. */
function useFleetEnvironments(): ReadonlyArray<EnvironmentPresentation> {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isPrimary = ({ environmentId }: EnvironmentPresentation) =>
    Number(environmentId === primaryEnvironmentId);
  const candidates = environments
    .filter(
      ({ connection, serverConfig }) =>
        connection.phase === "connected" &&
        serverConfig?.environment.capabilities.fleetComputers === true,
    )
    .toSorted((left, right) => isPrimary(right) - isPrimary(left));
  const permissions = useAtomValue(
    fleetPermissionsAtom(environmentIdsKey(candidates.map(({ environmentId }) => environmentId))),
  );
  return candidates.filter((_, index) => permissions[index] === true);
}

export interface FleetComputerView {
  readonly environment: EnvironmentPresentation;
  /** Null until it first answers. */
  readonly snapshot: FleetSnapshot | null;
  readonly error: string | null;
  readonly retry: () => void;
}

/** What each of those computers says about its fleet, followed while a screen reads it. */
export function useFleetComputerViews(): ReadonlyArray<FleetComputerView> {
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const environments = useFleetEnvironments();
  const snapshots = useAtomValue(
    fleetSnapshotsAtom(environmentIdsKey(environments.map(({ environmentId }) => environmentId))),
  );
  return environments.map((environment, index) => {
    const result = snapshots[index];
    return {
      environment,
      snapshot: result === undefined ? null : AsyncResult.getOrElse(result, () => null),
      error:
        result?._tag === "Failure" && !result.waiting
          ? formatEnvironmentQueryError(result.cause, messages)
          : null,
      retry: () => registry.refresh(fleetEnvironment.fleetSnapshot(environment.environmentId)),
    };
  });
}

const fleetAppsOfferedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities
        .fleetApps === true && get(fleetEnvironment.invite.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`fleet:apps-offered:${environmentId}`)),
);

const NO_SNAPSHOT_ATOM = Atom.make(AsyncResult.initial<FleetSnapshot, never>()).pipe(
  Atom.withLabel("fleet:snapshot:none"),
);

/**
 * The fleet `environmentId` can invite an app to, or null. Follows the computer only while
 * `enabled`; `pending` until it says.
 */
export function useInvitingFleet(
  environmentId: EnvironmentId,
  enabled: boolean,
): { readonly fleetId: FleetId | null; readonly pending: boolean } {
  const offered = useAtomValue(fleetAppsOfferedAtom(environmentId));
  const asks = enabled && offered;
  const result = useAtomValue(
    asks ? fleetEnvironment.fleetSnapshot(environmentId) : NO_SNAPSHOT_ATOM,
  );
  const snapshot = AsyncResult.getOrElse(result, () => null);
  const invites = snapshot?.disabled === undefined && snapshot?.fleet?.selfStatus === "active";
  return {
    fleetId: asks && invites ? snapshot.fleet.fleetId : null,
    pending: asks && result._tag === "Initial",
  };
}

/** The computer whose pairing dialog Sharing & access opens next, asked for from Fleet. */
export const pairDeviceRequestAtom = Atom.make<EnvironmentId | null>(null).pipe(
  Atom.withLabel("fleet:pair-device-request"),
);

/** Whether Settings has anything to show about fleets. Asks no computer. */
export function useFleetAvailable(): boolean {
  const computers = useFleetEnvironments().length;
  const fleets = useAtomValue(appFleetsAtom, (held) => held.length);
  return computers > 0 || fleets > 0;
}

/**
 * Pairs this app with the fleet of a computer it already has full access to, through an invitation
 * it makes and uses at once.
 */
export async function pairThisAppWithFleet(
  environmentId: EnvironmentId,
): Promise<Result.Result<PairingOutcome, unknown>> {
  const quiet = { reportFailure: false, reportDefect: false } as const;
  const invited = await runAtomCommand(
    appAtomRegistry,
    fleetEnvironment.invite,
    { environmentId, input: { kind: "app" } },
    quiet,
  );
  if (invited._tag === "Failure") return Result.fail(squashAtomCommandFailure(invited));
  const environment = readEnvironment(environmentId);
  const prepared = readPreparedConnection(environmentId);
  if (environment === null || prepared === null)
    return Result.fail(new Error("The computer disconnected."));
  const route = routeForTarget(connectionRoutes(environment.entry), prepared.target);
  const { kind, fleetId, credential } = invited.value;
  const paired = await runAtomCommand(
    appAtomRegistry,
    connectPairing,
    {
      pairingUrl: buildPairingUrl(
        (route === undefined ? null : routeHttpBaseUrl(route)) ?? prepared.httpBaseUrl,
        credential,
        {
          environmentId,
          irohRelayUrls: linkableMachine(environment).irohRelayUrls,
          fleet: { kind, fleetId },
        },
      ),
      expectedEnvironmentId: environmentId,
    },
    quiet,
  );
  return paired._tag === "Success"
    ? Result.succeed(paired.value)
    : Result.fail(squashAtomCommandFailure(paired));
}

/** Opening something on a fleet computer that is switched off is the choice to use it here. */
export async function turnOnFleetComputer(environmentId: EnvironmentId): Promise<void> {
  const { catalogValueAtom } = environmentCatalog;
  const ready = await waitForAtomValue({
    registry: appAtomRegistry,
    atom: catalogValueAtom,
    predicate: ({ isReady }) => isReady,
    timeoutMs: 10_000,
  });
  if (!ready) return;
  if (!turnsOnWhenOpened(appAtomRegistry.get(catalogValueAtom).entries.get(environmentId))) return;
  await runAtomCommand(appAtomRegistry, environmentCatalog.setEnabled, {
    environmentId,
    enabled: true,
  });
}

/** Turns a fleet computer on and waits for it. False when it does not answer in time. */
export async function connectFleetComputer(environmentId: EnvironmentId): Promise<boolean> {
  await turnOnFleetComputer(environmentId);
  return waitForAtomValue({
    registry: appAtomRegistry,
    atom: environmentPresentations.presentationAtom(environmentId),
    predicate: (presentation) =>
      presentation?.connection.phase === "connected" && presentation.serverConfig !== null,
    timeoutMs: 20_000,
  });
}

/** Whether opening `environmentId` switches it on, so nothing needs to read it another way. */
const turnsOnWhenOpenedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    turnsOnWhenOpened(get(environmentCatalog.catalogValueAtom).entries.get(environmentId)),
  ).pipe(Atom.withLabel(`fleet:turns-on-when-opened:${environmentId}`)),
);

const neverTurnsOnAtom = Atom.make(false).pipe(Atom.withLabel("fleet:turns-on-when-opened:none"));

export const useTurnsOnWhenOpened = (environmentId: EnvironmentId | null): boolean =>
  useAtomValue(environmentId === null ? neverTurnsOnAtom : turnsOnWhenOpenedAtom(environmentId));

export const readTurnsOnWhenOpened = (environmentId: EnvironmentId): boolean =>
  appAtomRegistry.get(turnsOnWhenOpenedAtom(environmentId));
