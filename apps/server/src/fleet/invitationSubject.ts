import { FleetId, type FleetMemberKind } from "@supaterm/contracts/fleet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  FLEET_APP_SUBJECT_PREFIX,
  FLEET_COMPUTER_SUBJECT_PREFIX,
} from "../persistence/AuthPairingLinks.ts";

/** What a pairing credential invites someone to. Its subject carries it, so old links have none. */
export interface FleetInvitationTarget {
  readonly kind: FleetMemberKind;
  readonly fleetId: FleetId;
}

const PREFIXES = {
  app: FLEET_APP_SUBJECT_PREFIX,
  computer: FLEET_COMPUTER_SUBJECT_PREFIX,
} as const satisfies Record<FleetMemberKind, string>;

const decodeFleetId = Schema.decodeUnknownOption(FleetId);

export const fleetInvitationSubject = ({ kind, fleetId }: FleetInvitationTarget) =>
  `${PREFIXES[kind]}${fleetId}`;

export const fleetInvitationTarget = (subject: string): FleetInvitationTarget | undefined => {
  for (const kind of ["app", "computer"] as const) {
    if (!subject.startsWith(PREFIXES[kind])) continue;
    const fleetId = decodeFleetId(subject.slice(PREFIXES[kind].length));
    if (Option.isSome(fleetId)) return { kind, fleetId: fleetId.value };
  }
  return undefined;
};
