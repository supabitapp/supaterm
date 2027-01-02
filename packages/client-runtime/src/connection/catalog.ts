import { EnvironmentId, ForwardCompatibleOptional } from "@supaterm/contracts/baseSchemas";
import { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import { DesktopSshEnvironmentTargetSchema } from "@supaterm/contracts/ipc";
import { IrohRoute } from "@supaterm/contracts/relay";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  SshConnectionTarget,
  type ConnectionTarget,
} from "./model.ts";

const ConnectionProfileBase = {
  connectionId: Schema.String,
  environmentId: EnvironmentId,
  label: Schema.String,
};

/** Kept on the route that holds a fleet computer's session, for every route that shares it. */
const FleetRouteDetails = Schema.Struct({
  fleetId: FleetId,
  enrollmentId: FleetEnrollmentId,
  /** The computer's profile these routes came from, or -1 before one arrived. */
  revision: Schema.Int,
  /** The user paired at this address, so a later profile that leaves it out does not drop it. */
  pairedHere: Schema.optionalKey(Schema.Literal(true)),
  /** This app joined the fleet over plain HTTP, so its sessions may use plain HTTP too. */
  pairedInClear: Schema.optionalKey(Schema.Literal(true)),
  /** The computer is not an active member now. Everything saved stays, out of sight. */
  hidden: Schema.optionalKey(Schema.Literal(true)),
});
export type FleetRouteDetails = typeof FleetRouteDetails.Type;

export class BearerConnectionProfile extends Schema.TaggedClass<BearerConnectionProfile>()(
  "BearerConnectionProfile",
  {
    ...ConnectionProfileBase,
    httpBaseUrl: Schema.String,
    wsBaseUrl: Schema.String,
    /** Learned from the server's direct endpoint advertisement. */
    learned: Schema.optionalKey(Schema.Literal(true)),
    network: Schema.optionalKey(Schema.Literal("tailscale")),
    /**
     * How a relay route's host is reached: its relays, and from its `irohEndpoints` its addresses
     * and home relay. It repeats what the host last said, so one in a shape this build does not
     * write reads as none and never makes a saved catalog unreadable. A route without it is dialed
     * on Supaterm's relays.
     */
    iroh: ForwardCompatibleOptional(IrohRoute),
    fleet: ForwardCompatibleOptional(FleetRouteDetails),
  },
) {}

export class SshConnectionProfile extends Schema.TaggedClass<SshConnectionProfile>()(
  "SshConnectionProfile",
  {
    ...ConnectionProfileBase,
    target: DesktopSshEnvironmentTargetSchema,
  },
) {}

export const ConnectionProfile = Schema.Union([BearerConnectionProfile, SshConnectionProfile]);
export type ConnectionProfile = typeof ConnectionProfile.Type;

export interface ConnectionRoute {
  readonly target: ConnectionTarget;
  readonly profile: Option.Option<ConnectionProfile>;
}

export interface ConnectionCatalogEntry {
  readonly target: ConnectionTarget;
  readonly profile: Option.Option<ConnectionProfile>;
  /** Additional direct or SSH routes, in fallback order. */
  readonly alternateRoutes?: ReadonlyArray<ConnectionRoute>;
  readonly enabled: boolean;
  readonly pinned?: boolean;
  /** Protocol rejection stays visible while the saved connection is switched off. */
  readonly unsupportedReason?: string;
  readonly serverUpdateRequired?: boolean;
}

export class BearerConnectionCredential extends Schema.TaggedClass<BearerConnectionCredential>()(
  "BearerConnectionCredential",
  {
    token: Schema.String,
  },
) {}

export const ConnectionCredential = Schema.Union([BearerConnectionCredential]);
export type ConnectionCredential = typeof ConnectionCredential.Type;

export class PrimaryConnectionRegistration extends Schema.TaggedClass<PrimaryConnectionRegistration>()(
  "PrimaryConnectionRegistration",
  {
    target: PrimaryConnectionTarget,
  },
) {}

export class BearerConnectionRegistration extends Schema.TaggedClass<BearerConnectionRegistration>()(
  "BearerConnectionRegistration",
  {
    target: BearerConnectionTarget,
    profile: BearerConnectionProfile,
    credential: BearerConnectionCredential,
  },
) {}

export class SshConnectionRegistration extends Schema.TaggedClass<SshConnectionRegistration>()(
  "SshConnectionRegistration",
  {
    target: SshConnectionTarget,
    profile: SshConnectionProfile,
    /** The token from pairing over SSH, which later connects reuse. */
    credential: BearerConnectionCredential,
  },
) {}

export const ConnectionRegistration = Schema.Union([
  BearerConnectionRegistration,
  SshConnectionRegistration,
]);
export type ConnectionRegistration = typeof ConnectionRegistration.Type;

/**
 * The primary stays on same-origin cookie auth
 * (`PrimaryConnectionRegistration`); secondary local backends live on a
 * separate loopback origin and authenticate with a bearer token minted from
 * their bootstrap credential (`BearerConnectionRegistration`).
 */
export const PlatformConnectionRegistration = Schema.Union([
  PrimaryConnectionRegistration,
  BearerConnectionRegistration,
]);
export type PlatformConnectionRegistration = typeof PlatformConnectionRegistration.Type;

export function connectionRegistrationCatalogEntry(
  registration: ConnectionRegistration | PrimaryConnectionRegistration,
): ConnectionCatalogEntry {
  switch (registration._tag) {
    case "PrimaryConnectionRegistration":
      return {
        target: registration.target,
        profile: Option.none(),
        enabled: true,
      };
    case "BearerConnectionRegistration":
    case "SshConnectionRegistration":
      return {
        target: registration.target,
        profile: Option.some(registration.profile),
        enabled: true,
      };
  }
}
