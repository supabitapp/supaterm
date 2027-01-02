import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  FleetComputerSubject,
  FleetEnrollmentId,
  FleetMemberStatus,
} from "@supaterm/contracts/fleet";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import type { FleetComputerPlacement } from "../connection/fleetRoutes.ts";
import { connectionRoutes, fleetRouteDetails } from "../connection/routes.ts";
import type { HeldFleet } from "./document.ts";
import type { HeldFleets } from "./records.ts";

/** What this app should do about one machine that is, or was, in one of its fleets. */
export type FleetComputerStep =
  | { readonly _tag: "Place"; readonly placement: FleetComputerPlacement }
  | { readonly _tag: "Hide"; readonly environmentId: EnvironmentId }
  | {
      readonly _tag: "Clear";
      readonly environmentId: EnvironmentId;
      readonly enrollmentId: FleetEnrollmentId;
    };

interface ComputerUse {
  readonly fleet: HeldFleet;
  readonly subject: FleetComputerSubject;
  readonly status: FleetMemberStatus;
  readonly joinedAt: number;
}

export const isAppActive = (fleet: HeldFleet) =>
  fleet.members.get(fleet.app.enrollmentId)?.status === "active";

export function fleetComputers(fleet: HeldFleet): ReadonlyArray<ComputerUse> {
  return [...fleet.members.values()].flatMap(({ subject, status, joinedAt }) =>
    subject.kind === "computer" ? [{ fleet, subject, status, joinedAt }] : [],
  );
}

export const fleetEnrollmentOfEntry = (entry: ConnectionCatalogEntry) =>
  fleetRouteDetails(connectionRoutes(entry))?.enrollmentId;

const usable = ({ fleet, subject, status }: ComputerUse) =>
  status === "active" &&
  isAppActive(fleet) &&
  !fleet.signingOut &&
  !fleet.forgotten.has(subject.environmentId);

/** The newest enrollment wins when a machine joined twice, and the ID settles equal times. */
const newest = (left: ComputerUse, right: ComputerUse) =>
  right.joinedAt - left.joinedAt ||
  (left.subject.enrollmentId < right.subject.enrollmentId ? -1 : 1);

/**
 * Turns membership into what this app lists. Only the user's own choice or a computer's signed
 * departure clears anything. Every other way out of a fleet can be undone by a later record.
 */
export function planFleetComputers(
  fleets: HeldFleets,
  saved: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
): ReadonlyArray<FleetComputerStep> {
  const uses = new Map<EnvironmentId, Array<ComputerUse>>();
  for (const fleet of fleets.values()) {
    for (const use of fleetComputers(fleet)) {
      const known = uses.get(use.subject.environmentId);
      if (known === undefined) uses.set(use.subject.environmentId, [use]);
      else known.push(use);
    }
  }
  return [...uses].flatMap(([environmentId, known]): ReadonlyArray<FleetComputerStep> => {
    const entry = saved.get(environmentId);
    const savedId = entry === undefined ? undefined : fleetEnrollmentOfEntry(entry);
    const current = known.find(({ subject }) => subject.enrollmentId === savedId);
    const [chosen] = known.filter(usable).sort(newest);
    if (chosen !== undefined) {
      const { enrollmentId } = chosen.subject;
      return [
        // A machine that left and came back starts clean, even when both records arrive at once.
        ...(savedId !== undefined && savedId !== enrollmentId && current?.status === "departed"
          ? [{ _tag: "Clear" as const, environmentId, enrollmentId: savedId }]
          : []),
        {
          _tag: "Place",
          placement: {
            environmentId,
            fleetId: chosen.fleet.fleetId,
            enrollmentId,
            pairedInClear: chosen.fleet.pairedInClear,
            profile: chosen.fleet.profiles.get(enrollmentId)?.body,
          },
        },
      ];
    }
    const enrollmentId = savedId;
    if (enrollmentId === undefined || current === undefined) return [];
    const { fleet } = current;
    const usedElsewhere = known.some(
      ({ subject, status }) =>
        subject.enrollmentId !== enrollmentId && status !== "departed" && status !== "removed",
    );
    const over =
      fleet.signingOut ||
      fleet.forgotten.has(environmentId) ||
      (current.status === "departed" && !usedElsewhere);
    return [
      over ? { _tag: "Clear", environmentId, enrollmentId } : { _tag: "Hide", environmentId },
    ];
  });
}
