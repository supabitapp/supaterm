import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  type DeviceInvitation,
  invitationDetails,
  invitationFromWords,
} from "@supaterm/client-runtime/environment-access";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation } from "@supaterm/contracts/fleet";
import type { PairingFleetHint } from "@supaterm/shared/remote";

/** An invitation as this client made it. One for a fleet says so in every link built from it. */
export type CreatedInvitation = DeviceInvitation & {
  readonly fleet?: PairingFleetHint;
  /** On the computer's own clock. */
  readonly createdAt?: number;
};

export function fleetAppInvitation(
  environmentId: EnvironmentId,
  { id, credential, expiresAt, relay, kind, fleetId }: FleetInvitation,
): CreatedInvitation {
  const words = relay === undefined ? null : invitationFromWords(relay);
  return {
    ...(words ?? { kind: "credential", id, credential, expiresAt }),
    fleet: { kind, fleetId },
    createdAt: toServerClock(environmentId, Date.now()),
  };
}

/** `invitationDetails`, which cannot tell by subject that an app used a fleet's invitation. */
export function createdInvitationDetails(
  invitation: CreatedInvitation,
  access: Parameters<typeof invitationDetails>[1],
  shareCredential: Parameters<typeof invitationDetails>[2],
): ReturnType<typeof invitationDetails> {
  const details = invitationDetails(invitation, access, shareCredential);
  const { fleet, createdAt } = invitation;
  if (fleet === undefined || createdAt === undefined || access.data?.type !== "snapshot")
    return details;
  return {
    ...details,
    redeemed:
      details.listed === false &&
      access.data.payload.clientSessions.some(
        ({ fleetEnrollmentId, issuedAt }) =>
          fleetEnrollmentId !== undefined && issuedAt.epochMilliseconds >= createdAt,
      ),
  };
}
