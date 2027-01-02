import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import * as Option from "effect/Option";

import { deriveWsBaseUrl } from "../environment/endpoint.ts";
import {
  BearerConnectionProfile,
  type ConnectionRoute,
  type FleetRouteDetails,
} from "./catalog.ts";
import { BearerConnectionTarget } from "./model.ts";
import {
  connectionRouteId,
  credentialConnectionId,
  fleetConnectionId,
  fleetRouteDetails,
  insertRoute,
  isTailnetAddress,
  learnedConnectionId,
  routeHttpBaseUrl,
} from "./routes.ts";

/** A fleet computer as its own signed profile describes it. */
export interface FleetComputerPlacement {
  readonly environmentId: EnvironmentId;
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly pairedInClear: boolean;
  /** Absent until the computer's profile arrives. */
  readonly profile?:
    | {
        readonly revision: number;
        readonly label: string;
        readonly addresses: ReadonlyArray<string>;
        readonly irohRelayUrls?: IrohRelayUrls | undefined;
      }
    | undefined;
  /** Where the user just paired with this computer. */
  readonly pairedAt?:
    | {
        readonly httpBaseUrl: string;
        readonly label: string;
        readonly irohRelayUrls?: IrohRelayUrls | undefined;
      }
    | undefined;
}

interface FleetRoutesInput {
  readonly placement: FleetComputerPlacement;
  readonly existing: ReadonlyArray<ConnectionRoute>;
  /** The route of a live connection, which an update must not close. */
  readonly activeRouteId?: string | undefined;
  readonly allowRelay: boolean;
  /** False on an HTTPS page, where the browser blocks plain HTTP. */
  readonly allowInsecure: boolean;
}

interface Address {
  readonly origin: string;
  readonly tailnet: boolean;
}

const originOf = (route: ConnectionRoute) => {
  const address = routeHttpBaseUrl(route);
  return address === null ? null : new URL(address).origin;
};

function addressOf(value: string): (Address & { readonly url: URL }) | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return { url, origin: url.origin, tailnet: isTailnetAddress(url.hostname) };
  } catch {
    return null;
  }
}

/** The advertised addresses this app may use, in the computer's order. */
function usableAddresses(input: FleetRoutesInput): ReadonlyArray<Address> {
  const usable = new Map<string, Address>();
  for (const value of input.placement.profile?.addresses ?? []) {
    const address = addressOf(value);
    // Loopback always names this device, never the computer that advertised it.
    if (address === null || isLocalLoopbackHost(address.url.hostname)) continue;
    if (address.url.protocol === "http:") {
      if (!input.allowInsecure) continue;
      if (!address.tailnet && !input.placement.pairedInClear) continue;
    } else if (!input.allowRelay && isRelayAddress(address.origin)) continue;
    usable.set(address.origin, address);
  }
  return [...usable.values()];
}

/** The routes to save for a fleet computer, or null while it has no address this app may use. */
export function fleetComputerRoutes(
  input: FleetRoutesInput,
): ReadonlyArray<ConnectionRoute> | null {
  const { placement } = input;
  const mainId = fleetConnectionId(placement.enrollmentId);
  const own = input.existing.filter(
    (route) => credentialConnectionId(connectionRouteId(route.target)) === mainId,
  );
  const saved = fleetRouteDetails(own);
  const savedMain = own.find((route) => connectionRouteId(route.target) === mainId);
  const savedOrigins = own.flatMap((route) => originOf(route) ?? []);
  const active = own.find((route) => connectionRouteId(route.target) === input.activeRouteId);
  const activeOrigin = active === undefined ? null : originOf(active);

  const pairedAt =
    placement.pairedAt === undefined ? null : addressOf(placement.pairedAt.httpBaseUrl);
  const pairedOrigin =
    pairedAt?.origin ??
    (saved?.pairedHere === true && savedMain !== undefined ? originOf(savedMain) : null);
  const updates =
    placement.profile !== undefined && placement.profile.revision > (saved?.revision ?? -1);
  if (!updates && placement.pairedAt === undefined && own.length > 0) {
    return withFleetRouteDetails(own, ({ pairedInClear: _clear, hidden: _hidden, ...details }) =>
      placement.pairedInClear ? { ...details, pairedInClear: true } : details,
    );
  }
  const advertised = updates
    ? usableAddresses(input)
    : savedOrigins.flatMap((origin) => addressOf(origin) ?? []);
  const addresses = new Map<string, Address>();
  for (const address of [pairedAt, pairedOrigin === null ? null : addressOf(pairedOrigin)])
    if (address !== null) addresses.set(address.origin, address);
  for (const address of advertised) addresses.set(address.origin, address);
  if (activeOrigin !== null && !addresses.has(activeOrigin))
    addresses.set(activeOrigin, addressOf(activeOrigin)!);
  if (addresses.size === 0) return own.length === 0 ? null : own;

  const savedMainOrigin = savedMain === undefined ? null : originOf(savedMain);
  const mainOrigin =
    pairedOrigin ??
    (savedMainOrigin !== null && addresses.has(savedMainOrigin) ? savedMainOrigin : null) ??
    // A live learned route keeps its own ID, so another address takes over the session.
    [...addresses.keys()].find((origin) => origin !== activeOrigin) ??
    savedMainOrigin ??
    [...addresses.keys()][0]!;
  if (!addresses.has(mainOrigin)) addresses.set(mainOrigin, addressOf(mainOrigin)!);

  const label =
    placement.pairedAt?.label ??
    (updates ? placement.profile!.label : own[0]?.target.label) ??
    placement.profile?.label ??
    placement.environmentId;
  const relayUrls = placement.profile?.irohRelayUrls ?? placement.pairedAt?.irohRelayUrls;
  const details: FleetRouteDetails = {
    fleetId: placement.fleetId,
    enrollmentId: placement.enrollmentId,
    revision: updates ? placement.profile!.revision : (saved?.revision ?? -1),
    ...(pairedOrigin === null ? {} : { pairedHere: true as const }),
    ...(placement.pairedInClear ? { pairedInClear: true as const } : {}),
  };
  const routeTo = ({ origin, tailnet }: Address): ConnectionRoute => {
    const main = origin === mainOrigin;
    const connectionId = main
      ? mainId
      : learnedConnectionId(placement.environmentId, origin, mainId);
    const previous = own.find((route) => originOf(route) === origin);
    const kept = previous === undefined ? undefined : Option.getOrUndefined(previous.profile);
    const keptIroh = kept?._tag === "BearerConnectionProfile" ? kept.iroh : undefined;
    const iroh =
      updates && relayUrls !== undefined && isRelayAddress(origin)
        ? { ...keptIroh, relayUrls }
        : (keptIroh ??
          (relayUrls !== undefined && isRelayAddress(origin) ? { relayUrls } : undefined));
    const httpBaseUrl = `${origin}/`;
    return {
      target: new BearerConnectionTarget({
        environmentId: placement.environmentId,
        label,
        connectionId,
      }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId: placement.environmentId,
          label,
          httpBaseUrl,
          wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
          ...(tailnet ? { network: "tailscale" as const } : {}),
          ...(iroh === undefined ? {} : { iroh }),
          ...(main ? { fleet: details } : { learned: true as const }),
        }),
      ),
    };
  };
  if (own.length === 0) return [...addresses.values()].map(routeTo);
  // The user may have put the saved routes in their own order.
  const kept = savedOrigins.flatMap((origin) => {
    const address = addresses.get(origin);
    return address === undefined ? [] : [routeTo(address)];
  });
  return [...addresses.values()]
    .filter(({ origin }) => !savedOrigins.includes(origin))
    .reduce<ReadonlyArray<ConnectionRoute>>(
      (routes, address) => insertRoute(routes, routeTo(address)),
      kept,
    );
}

export const withFleetRouteDetails = (
  routes: ReadonlyArray<ConnectionRoute>,
  update: (details: FleetRouteDetails) => FleetRouteDetails,
): ReadonlyArray<ConnectionRoute> =>
  routes.map((route) => {
    const profile = Option.getOrNull(route.profile);
    return profile?._tag !== "BearerConnectionProfile" || !profile.fleet
      ? route
      : {
          target: route.target,
          profile: Option.some(
            new BearerConnectionProfile({ ...profile, fleet: update(profile.fleet) }),
          ),
        };
  });

/** Marks a computer as out of sight, or back in it, and leaves its addresses alone. */
export const fleetRoutesHidden = (routes: ReadonlyArray<ConnectionRoute>, hidden: boolean) =>
  withFleetRouteDetails(routes, ({ hidden: _hidden, ...details }) =>
    hidden ? { ...details, hidden: true } : details,
  );
