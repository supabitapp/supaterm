import {
  isLocalLoopbackHost,
  isPrivateNetworkHost,
  isSharedAddressSpaceHost,
  isTailnetHost,
} from "@supaterm/shared/hostClassification";
import {
  DEFAULT_PUBLIC_RELAY_URL,
  MAX_IROH_DIRECT_ADDRS,
  normalizeRelayServerUrl,
  relayAdvertisementFrom,
  type DesktopSshEnvironmentTarget,
  type EnvironmentId,
  type ExecutionEnvironmentDescriptor,
  type IrohRelayUrls,
  type IrohRoute,
  type RelayConnectionInfo,
  type ServerConfig,
  type ServerIrohEndpoints,
  type ServerTunnelEndpoints,
} from "@supaterm/contracts";
import type { RelayVia } from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import {
  BearerConnectionTarget,
  type ConnectionTarget,
  type PreparedConnection,
  PrimaryConnectionTarget,
  SshConnectionTarget,
} from "./model.ts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export type ConnectionRouteKind =
  | "loopback"
  | "lan"
  | "tailnet"
  | "vpn"
  | "public"
  | "relay"
  | "ssh";

export function connectionRouteId(target: ConnectionTarget): string {
  switch (target._tag) {
    case "PrimaryConnectionTarget":
      return "primary";
    case "BearerConnectionTarget":
    case "SshConnectionTarget":
      return target.connectionId;
  }
}

export function connectionRoutes(entry: ConnectionCatalogEntry): ReadonlyArray<ConnectionRoute> {
  return [{ target: entry.target, profile: entry.profile }, ...(entry.alternateRoutes ?? [])];
}

export function routeForTarget(
  routes: ReadonlyArray<ConnectionRoute>,
  target: ConnectionTarget | null | undefined,
): ConnectionRoute | undefined {
  if (!target) return undefined;
  const id = connectionRouteId(target);
  return routes.find((route) => connectionRouteId(route.target) === id);
}

export function entryWithRoutes(
  entry: ConnectionCatalogEntry,
  routes: ReadonlyArray<ConnectionRoute>,
): ConnectionCatalogEntry {
  const [first, ...rest] = routes;
  if (first === undefined) throw new Error("A saved environment needs at least one route.");
  const { alternateRoutes: _previous, ...base } = entry;
  return {
    ...base,
    target: first.target,
    profile: first.profile,
    ...(rest.length === 0 ? {} : { alternateRoutes: rest }),
  };
}

export function routeEntry(
  entry: ConnectionCatalogEntry,
  route: ConnectionRoute,
): ConnectionCatalogEntry {
  return entryWithRoutes(entry, [route]);
}

function targetWithLabel(target: ConnectionTarget, label: string): ConnectionTarget {
  switch (target._tag) {
    case "PrimaryConnectionTarget":
      return new PrimaryConnectionTarget({ ...target, label });
    case "BearerConnectionTarget":
      return new BearerConnectionTarget({ ...target, label });
    case "SshConnectionTarget":
      return new SshConnectionTarget({ ...target, label });
  }
}

/** Every route of an environment shows the name its server reports; null when all already do. */
export function routesWithLabel(
  routes: ReadonlyArray<ConnectionRoute>,
  label: string,
): ReadonlyArray<ConnectionRoute> | null {
  if (routes.every(({ target }) => target.label === label)) return null;
  return routes.map((route) => ({ ...route, target: targetWithLabel(route.target, label) }));
}

export function entryWithLabel(
  entry: ConnectionCatalogEntry,
  label: string,
): ConnectionCatalogEntry {
  const routes = routesWithLabel(connectionRoutes(entry), label);
  return routes === null ? entry : entryWithRoutes(entry, routes);
}

export function routeHttpBaseUrl(route: ConnectionRoute): string | null {
  if (route.target._tag === "PrimaryConnectionTarget") return route.target.httpBaseUrl;
  const profile = Option.getOrNull(route.profile);
  return profile?._tag === "BearerConnectionProfile" ? profile.httpBaseUrl : null;
}

function routeUrl(route: ConnectionRoute): URL | null {
  const httpBaseUrl = routeHttpBaseUrl(route);
  if (httpBaseUrl === null) return null;
  try {
    return new URL(httpBaseUrl);
  } catch {
    return null;
  }
}

function routeHostname(route: ConnectionRoute): string | null {
  return routeUrl(route)?.hostname ?? null;
}

/** The saved routes that reach `httpBaseUrl`'s origin. */
export function routesAt(
  entry: ConnectionCatalogEntry,
  httpBaseUrl: string,
): ReadonlyArray<ConnectionRoute> {
  const origin = new URL(httpBaseUrl).origin;
  return connectionRoutes(entry).filter((route) => routeUrl(route)?.origin === origin);
}

export interface PairingFallback {
  readonly environmentId: EnvironmentId;
  readonly routes: ReadonlyArray<{
    readonly httpBaseUrl: string;
    readonly relayUrl?: string;
    readonly directTunnelUrls?: ReadonlyArray<string>;
    readonly iroh?: IrohRoute;
  }>;
}

/**
 * Saved addresses to pair through when the link's own is out of reach (a LAN
 * address from cellular); a token is accepted on every address of its server.
 * Without a named environment, the link's address must route to exactly one
 * saved environment, since a private address can be a different machine per network.
 */
export function pairingFallbackRoutes(
  entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  httpBaseUrl: string,
  expectedEnvironmentId: EnvironmentId | undefined,
): PairingFallback | null {
  const owner =
    expectedEnvironmentId === undefined
      ? onlyEnvironmentAt(entries, httpBaseUrl)
      : entries.get(expectedEnvironmentId);
  if (owner === undefined) return null;
  const linkOrigin = new URL(httpBaseUrl).origin;
  const fallbacks = new Map<string, PairingFallback["routes"][number]>();
  for (const route of connectionRoutes(owner)) {
    const url = routeUrl(route);
    if (url === null || url.origin === linkOrigin || fallbacks.has(url.origin)) continue;
    const profile = Option.getOrNull(route.profile);
    const iroh = profile?._tag === "BearerConnectionProfile" ? profile.iroh : undefined;
    fallbacks.set(url.origin, {
      httpBaseUrl: url.href,
      ...(profile?._tag === "BearerConnectionProfile"
        ? {
            ...(profile.relayUrl === undefined ? {} : { relayUrl: profile.relayUrl }),
            ...(profile.directTunnelUrls === undefined
              ? {}
              : { directTunnelUrls: profile.directTunnelUrls }),
            ...(iroh === undefined ? {} : { iroh }),
          }
        : {}),
    });
  }
  return fallbacks.size === 0
    ? null
    : { environmentId: owner.target.environmentId, routes: [...fallbacks.values()] };
}

function onlyEnvironmentAt(
  entries: ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>,
  httpBaseUrl: string,
): ConnectionCatalogEntry | undefined {
  const [owner, ...others] = [...entries.values()].filter(
    (entry) => routesAt(entry, httpBaseUrl).length > 0,
  );
  return others.length === 0 ? owner : undefined;
}

const isTailnetAddress = (hostname: string) =>
  isTailnetHost(hostname) || isSharedAddressSpaceHost(hostname);

function labelledTailscale(route: ConnectionRoute): boolean {
  const profile = Option.getOrNull(route.profile);
  return profile?._tag === "BearerConnectionProfile" && profile.network === "tailscale";
}

function directAddressKind(hostname: string, tailscale = false): ConnectionRouteKind {
  if (isLocalLoopbackHost(hostname)) return "loopback";
  if (isTailnetHost(hostname) || (tailscale && isTailnetAddress(hostname))) return "tailnet";
  if (isSharedAddressSpaceHost(hostname)) return "vpn";
  return isPrivateNetworkHost(hostname) ? "lan" : "public";
}

export function connectionRouteKind(route: ConnectionRoute): ConnectionRouteKind {
  switch (route.target._tag) {
    case "SshConnectionTarget":
      return "ssh";
    case "PrimaryConnectionTarget":
    case "BearerConnectionTarget": {
      const url = routeUrl(route);
      if (url === null) return "public";
      try {
        if (canonicalRelayAddress(url.href) !== null) return "relay";
      } catch {
        return "public";
      }
      return directAddressKind(url.hostname, labelledTailscale(route));
    }
  }
}

/**
 * Whether the route's address reaches the same machine on every network: TLS
 * proves who answers, and loopback cannot move. Any other plain http address,
 * a tailnet one too once Tailscale is down, can belong to another machine after
 * a network change, so an answer from it is not kept.
 */
export function routeKeepsItsHost(route: ConnectionRoute): boolean {
  if (routeHttpBaseUrl(route)?.startsWith("https:") === true) return true;
  return connectionRouteKind(route) === "loopback";
}

/**
 * Whether uploads reach the server with no relay, tunnel, or forward between, so a file may pass
 * the usual size cap. `tailscalePeer` is the server's word that the peer has a Tailscale address,
 * as on the built-in tailnet; a short MagicDNS or custom control server name can resolve off it.
 */
export function isDirectUploadConnection(
  connection: Pick<PreparedConnection, "target" | "httpBaseUrl" | "connectionMethod"> | null,
  tailscalePeer = false,
): boolean {
  const tag = connection?.target._tag;
  if (tag !== "PrimaryConnectionTarget" && tag !== "BearerConnectionTarget") return false;
  // A relay connection dials a loopback gateway; only the host can tell whether it runs direct.
  if (connection!.connectionMethod === "relay") return tailscalePeer;
  try {
    const url = new URL(connection!.httpBaseUrl);
    if (canonicalRelayAddress(url.href) !== null) return false;
    const kind = directAddressKind(url.hostname);
    return tailscalePeer || kind === "loopback" || kind === "tailnet" || kind === "vpn";
  } catch {
    return false;
  }
}

/** A loopback or LAN host answers within a few seconds or is not there. */
export function isNearbyAddress(httpBaseUrl: string): boolean {
  try {
    const kind = directAddressKind(new URL(httpBaseUrl).hostname);
    return kind === "loopback" || kind === "lan";
  } catch {
    return false;
  }
}

const ROUTE_KIND_RANK: Record<ConnectionRouteKind, number> = {
  loopback: 0,
  lan: 1,
  tailnet: 2,
  vpn: 2,
  public: 3,
  ssh: 4,
  relay: 5,
};

export function insertRoute(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
  { aheadOfSameKind = false }: { readonly aheadOfSameKind?: boolean } = {},
): ReadonlyArray<ConnectionRoute> {
  const kind = connectionRouteKind(route);
  const rank = ROUTE_KIND_RANK[kind];
  const index = routes.findIndex((existing) => {
    const existingKind = connectionRouteKind(existing);
    return ROUTE_KIND_RANK[existingKind] > rank || (aheadOfSameKind && existingKind === kind);
  });
  return index === -1
    ? [...routes, route]
    : [...routes.slice(0, index), route, ...routes.slice(index)];
}

export function upsertRoute(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
): ReadonlyArray<ConnectionRoute> {
  const id = connectionRouteId(route.target);
  return routes.some((existing) => connectionRouteId(existing.target) === id)
    ? routes.map((existing) => (connectionRouteId(existing.target) === id ? route : existing))
    : // A route paired at a new address, such as localhost beside a saved
      // 127.0.0.1, goes first among its kind so its fresh credential connects.
      insertRoute(routes, route, { aheadOfSameKind: true });
}

export function findRouteToSameAddress(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
): ConnectionRoute | undefined {
  const key = routeAddressKey(route);
  return key === null ? undefined : routes.find((existing) => routeAddressKey(existing) === key);
}

function routeAddressKey(route: ConnectionRoute): string | null {
  const profile = Option.getOrNull(route.profile);
  switch (profile?._tag) {
    case "BearerConnectionProfile":
      return `bearer:${profile.httpBaseUrl.replace(/\/+$/, "")}`;
    case "SshConnectionProfile":
      return `ssh:${sshTargetKey(profile.target)}`;
    default:
      return null;
  }
}

export function connectionRouteLabel(route: ConnectionRoute): string {
  switch (connectionRouteKind(route)) {
    case "loopback":
      return msg("This device");
    case "lan":
      return "LAN";
    case "tailnet":
      return "Tailscale";
    case "vpn":
      return "VPN";
    case "relay":
      // oxlint-disable-next-line supaterm/no-untranslated-copy -- product name of the relay
      return "Encrypted Relay";
    case "ssh": {
      const profile = Option.getOrNull(route.profile);
      return profile?._tag === "SshConnectionProfile"
        ? `SSH ${profile.target.username ? `${profile.target.username}@` : ""}${profile.target.hostname}`
        : "SSH";
    }
    case "public":
      return routeHostname(route) ?? msg("Remote link");
  }
}

/** @public */
export function connectionRouteLabelText(route: ConnectionRoute, resolve: M = mFallback): string {
  switch (connectionRouteKind(route)) {
    case "loopback":
      return resolve(msg("This device"));
    case "public":
      return routeHostname(route) ?? resolve(msg("Remote link"));
    default:
      return connectionRouteLabel(route);
  }
}

/** Whether a relay route's doorway has left its relay for a direct path. */
export const relayPathIsDirect = (via: RelayVia | undefined) =>
  via === "direct" || via === "iroh-direct";

/**
 * For a relay route, a relay it uses: the legacy one when `via` says its doorway
 * is on it, otherwise the first the route names for the new transport. A dial
 * names them all, so the host may be at home on another.
 */
export function connectionRouteAddress(route: ConnectionRoute, via?: RelayVia): string | null {
  if (route.target._tag === "SshConnectionTarget") {
    const profile = Option.getOrNull(route.profile);
    return profile?._tag === "SshConnectionProfile" ? profile.target.alias : null;
  }
  if (connectionRouteKind(route) === "relay") {
    const profile = Option.getOrNull(route.profile);
    if (profile?._tag !== "BearerConnectionProfile") return DEFAULT_PUBLIC_RELAY_URL;
    const legacy = profile.relayUrl ?? DEFAULT_PUBLIC_RELAY_URL;
    if (via === "relay" || via === "direct") return legacy;
    return profile.iroh?.relayUrls[0].replace(/\/$/, "") ?? legacy;
  }
  return routeHttpBaseUrl(route);
}

export const hasSavedBearerRoute = (entry: ConnectionCatalogEntry) =>
  connectionRoutes(entry).some((r) => !isLearned(r) && r.target._tag === "BearerConnectionTarget");

export function advertisedConnectionRoutes(
  config: Pick<
    ServerConfig,
    "environment" | "directEndpoints" | "tunnelEndpoints" | "irohEndpoints"
  >,
) {
  const { relayEndpoint, relayUrl } = config.environment;
  const relayAdvertisement: RelayConnectionInfo | null | undefined =
    relayAdvertisementFrom(config.environment) ??
    (relayEndpoint === undefined && relayUrl === undefined ? null : undefined);
  return {
    reported: config.directEndpoints,
    relayAdvertisement,
    tunnelEndpoints: config.tunnelEndpoints ?? null,
    irohEndpoints: config.irohEndpoints ?? null,
  };
}

export type ConnectionRouteAdvertisements = ReturnType<typeof advertisedConnectionRoutes>;

function validatedRelayAdvertisement(value: RelayConnectionInfo | null | undefined) {
  if (value === undefined || value === null) return value;
  try {
    const relayEndpoint = canonicalRelayAddress(value.relayEndpoint);
    const relayUrl = normalizeRelayServerUrl(value.relayUrl);
    if (relayEndpoint === null || relayUrl === null) return undefined;
    const { irohRelayUrls } = value;
    return { relayEndpoint, relayUrl, ...(irohRelayUrls === undefined ? {} : { irohRelayUrls }) };
  } catch {
    return undefined;
  }
}

type ValidatedRelayAdvertisement = ReturnType<typeof validatedRelayAdvertisement>;

/** The marker a route paired at `httpBaseUrl` starts with, from what its host just said about itself. */
export function advertisedIrohRelayUrls(
  httpBaseUrl: string,
  descriptor: Pick<ExecutionEnvironmentDescriptor, "relayEndpoint" | "relayUrl" | "irohRelayUrls">,
): IrohRelayUrls | undefined {
  const identity = relayIdentity(httpBaseUrl);
  const relay = validatedRelayAdvertisement(relayAdvertisementFrom(descriptor));
  return identity !== null && relay?.relayEndpoint === identity ? relay.irohRelayUrls : undefined;
}

const advertisedRouteKey = (url: string) => canonicalRelayAddress(url) ?? url.replace(/\/+$/, "");

function relayIdentity(address: string): string | null {
  try {
    return canonicalRelayAddress(address);
  } catch {
    return null;
  }
}

export function mergeLearnedRoutes(input: {
  readonly entry: ConnectionCatalogEntry;
  readonly activeRoute: ConnectionRoute;
  readonly reported?: ReadonlyArray<ReportedEndpoint> | undefined;
  readonly relayAdvertisement?: RelayConnectionInfo | null | undefined;
  /** `null` when the host advertises none, which clears the saved candidates. */
  readonly tunnelEndpoints?: ServerTunnelEndpoints | null | undefined;
  /** `null` when the host advertises none, which clears the saved addresses. */
  readonly irohEndpoints?: ServerIrohEndpoints | null | undefined;
  readonly allowRelay?: boolean;
  readonly allowInsecure: boolean;
}): ReadonlyArray<ConnectionRoute> | null {
  const saved = connectionRoutes(input.entry);
  const relay = input.allowRelay
    ? validatedRelayAdvertisement(input.relayAdvertisement)
    : undefined;
  const learned = learnAdvertisedRoutes(input, saved, relay);
  const { tunnelEndpoints, irohEndpoints } = input;
  const next =
    learned?.map((route) =>
      withIrohRoute(
        tunnelEndpoints === undefined ? route : withDirectTunnelUrls(route, tunnelEndpoints),
        relay,
        irohEndpoints,
      ),
    ) ?? null;
  return next === null || Equal.equals(saved, next) ? null : next;
}

function learnAdvertisedRoutes(
  input: Parameters<typeof mergeLearnedRoutes>[0],
  saved: ReadonlyArray<ConnectionRoute>,
  relay: ValidatedRelayAdvertisement,
): ReadonlyArray<ConnectionRoute> | null {
  const { entry } = input;
  const active = input.activeRoute.target;
  if (active._tag !== "BearerConnectionTarget") return null;
  const sharedCredential = credentialConnectionId(active.connectionId);

  const reported = new Map<string, { readonly url: URL; readonly relayUrl?: string }>();
  const tailscaleOrigins = new Set<string>();
  for (const endpoint of input.reported ?? []) {
    let url: URL;
    try {
      url = new URL(endpoint.httpBaseUrl);
      if (canonicalRelayAddress(url.href) !== null) continue;
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.protocol === "http:" && !input.allowInsecure) continue;
    if (isLocalLoopbackHost(url.hostname)) continue;
    reported.set(url.origin, { url });
    if (endpoint.kind === "tailnet" && isTailnetAddress(url.hostname))
      tailscaleOrigins.add(url.origin);
  }
  if (relay !== undefined && relay !== null) {
    reported.set(relay.relayEndpoint, {
      url: new URL(relay.relayEndpoint),
      relayUrl: relay.relayUrl,
    });
  }
  const known = new Set(
    saved.flatMap((route) => {
      const url = routeHttpBaseUrl(route);
      return url === null || isLearned(route) ? [] : [advertisedRouteKey(url)];
    }),
  );
  const kept = saved.flatMap((route) => {
    const url = routeHttpBaseUrl(route);
    if (!isLearned(route)) {
      return [
        url === null || !reported.has(advertisedRouteKey(url))
          ? route
          : withNetwork(route, tailscaleOrigins.has(advertisedRouteKey(url))),
      ];
    }
    if (url === null) return [];
    const key = advertisedRouteKey(url);
    const isRelay = canonicalRelayAddress(url) !== null;
    if (isRelay ? relay === undefined : input.reported === undefined) {
      known.add(key);
      return [route];
    }
    const advertised = reported.get(key);
    if (advertised === undefined || known.has(key)) return [];
    if (sendsTokenInClear(saved, route, tailscaleOrigins.has(key))) return [];
    known.add(key);
    const profile = Option.getOrNull(route.profile);
    if (
      advertised.relayUrl !== undefined &&
      profile?._tag === "BearerConnectionProfile" &&
      (profile.relayUrl ?? DEFAULT_PUBLIC_RELAY_URL) !== advertised.relayUrl
    ) {
      return [
        {
          ...route,
          profile: Option.some(
            new BearerConnectionProfile({ ...profile, relayUrl: advertised.relayUrl }),
          ),
        },
      ];
    }
    return [withNetwork(route, tailscaleOrigins.has(key))];
  });
  const preferIroh = kept.some((route) => {
    const profile = Option.getOrNull(route.profile);
    return (
      profile?._tag === "BearerConnectionProfile" &&
      !profile.learned &&
      irohRelaysFor(profile, relay) !== undefined
    );
  });
  let next: ReadonlyArray<ConnectionRoute> = kept;
  for (const { url, relayUrl } of reported.values()) {
    if (known.has(url.origin)) continue;
    if (
      url.protocol === "http:" &&
      !plainHttpAllowed(saved, sharedCredential, tailscaleOrigins.has(url.origin))
    ) {
      continue;
    }
    const httpBaseUrl = `${url.origin}/`;
    const connectionId = learnedConnectionId(
      entry.target.environmentId,
      url.origin,
      sharedCredential,
    );
    const learned: ConnectionRoute = {
      target: new BearerConnectionTarget({
        environmentId: entry.target.environmentId,
        label: entry.target.label,
        connectionId,
      }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId: entry.target.environmentId,
          label: entry.target.label,
          httpBaseUrl,
          wsBaseUrl: `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}/`,
          learned: true,
          ...(relayUrl === undefined ? {} : { relayUrl }),
          ...(tailscaleOrigins.has(url.origin) ? { network: "tailscale" as const } : {}),
        }),
      ),
    };
    next = preferIroh ? [...next, learned] : insertRoute(next, learned);
  }
  return next;
}

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

function withDirectTunnelUrls(
  route: ConnectionRoute,
  tunnelEndpoints: ServerTunnelEndpoints | null,
): ConnectionRoute {
  const profile = Option.getOrNull(route.profile);
  if (profile?._tag !== "BearerConnectionProfile") return route;
  const identity = relayIdentity(profile.httpBaseUrl);
  if (identity === null) return route;
  const urls =
    tunnelEndpoints !== null && relayIdentity(tunnelEndpoints.address) === identity
      ? tunnelEndpoints.urls
      : [];
  const saved = profile.directTunnelUrls ?? [];
  if (sameList(saved, urls)) return route;
  const { directTunnelUrls: _previous, ...fields } = profile;
  return {
    target: route.target,
    profile: Option.some(
      new BearerConnectionProfile({
        ...fields,
        ...(urls.length === 0 ? {} : { directTunnelUrls: urls }),
      }),
    ),
  };
}

function irohRelaysFor(profile: BearerConnectionProfile, relay: ValidatedRelayAdvertisement) {
  if (relay === undefined) return profile.iroh?.relayUrls;
  return relay?.irohRelayUrls !== undefined &&
    relay.relayEndpoint === relayIdentity(profile.httpBaseUrl)
    ? relay.irohRelayUrls
    : undefined;
}

/**
 * The connected host is the authority on whether its relay routes speak the new
 * transport: it sets the marker, moves it, and clears it. An advertisement that
 * could not be read leaves the saved marker alone.
 */
function withIrohRoute(
  route: ConnectionRoute,
  relay: ValidatedRelayAdvertisement,
  endpoints: ServerIrohEndpoints | null | undefined,
): ConnectionRoute {
  const profile = Option.getOrNull(route.profile);
  if (profile?._tag !== "BearerConnectionProfile") return route;
  const identity = relayIdentity(profile.httpBaseUrl);
  if (identity === null) return route;
  const { iroh: saved, ...fields } = profile;
  const relayUrls = irohRelaysFor(profile, relay);
  const savedAddrs = saved?.directAddrs ?? [];
  const directAddrs =
    relayUrls === undefined || endpoints === null
      ? []
      : endpoints === undefined
        ? savedAddrs
        : relayIdentity(endpoints.address) === identity
          ? endpoints.addrs.slice(0, MAX_IROH_DIRECT_ADDRS)
          : [];
  if (sameList(relayUrls ?? [], saved?.relayUrls ?? []) && sameList(savedAddrs, directAddrs))
    return route;
  return {
    target: route.target,
    profile: Option.some(
      new BearerConnectionProfile({
        ...fields,
        ...(relayUrls === undefined
          ? {}
          : { iroh: { relayUrls, ...(directAddrs.length === 0 ? {} : { directAddrs }) } }),
      }),
    ),
  };
}

function credentialRoute(
  routes: ReadonlyArray<ConnectionRoute>,
  credentialId: string,
): ConnectionRoute | undefined {
  return routes.find((route) => connectionRouteId(route.target) === credentialId);
}

// A token goes to plain HTTP outside the tailnet only when it was paired that way. A
// relay-paired token stays off plain HTTP tailnet addresses too: its direct path to the
// host is the relay's end-to-end encrypted tunnel, never a bare HTTP request.
function plainHttpAllowed(
  routes: ReadonlyArray<ConnectionRoute>,
  credentialId: string,
  tailnet: boolean,
): boolean {
  const paired = credentialRoute(routes, credentialId);
  if (paired === undefined) return false;
  const kind = connectionRouteKind(paired);
  if (kind === "relay") return false;
  return (
    tailnet ||
    (routeHttpBaseUrl(paired)?.startsWith("http:") === true &&
      (kind === "lan" || kind === "public"))
  );
}

/**
 * Whether connecting over `route` would send a paired token unencrypted where
 * it wasn't paired that way. Checked against the token the route borrows, so a
 * route learned before this rule existed is refused too.
 */
export function sendsTokenInClear(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
  tailscale?: boolean,
): boolean {
  const profile = Option.getOrNull(route.profile);
  if (profile?._tag !== "BearerConnectionProfile") return false;
  if (profile.httpBaseUrl.startsWith("https:")) return profile.wsBaseUrl.startsWith("ws:");
  if (!profile.httpBaseUrl.startsWith("http:")) return false;
  const routeId = connectionRouteId(route.target);
  const credentialId = credentialConnectionId(routeId);
  if (credentialId === routeId) return false;
  const tailnet = tailscale ?? (labelledTailscale(route) && isTailnetUrl(profile.httpBaseUrl));
  return !plainHttpAllowed(routes, credentialId, tailnet);
}

function isTailnetUrl(httpBaseUrl: string): boolean {
  try {
    return isTailnetAddress(new URL(httpBaseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Loopback stays open for SSH forwards. A moved route owns its token and the
 * catalog forgets how it was paired, so a relay-paired route stays on relay
 * addresses: moving it to HTTPS first would let a later edit reach plain HTTP.
 */
export function credentialAllowsAddress(credential: ConnectionRoute, httpBaseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(httpBaseUrl);
  } catch {
    return false;
  }
  if (isLocalLoopbackHost(url.hostname)) return true;
  if (connectionRouteKind(credential) === "relay") return relayIdentity(url.href) !== null;
  if (url.protocol !== "http:") return true;
  return plainHttpAllowed(
    [credential],
    connectionRouteId(credential.target),
    isTailnetAddress(url.hostname),
  );
}

/** Routes a connect may use: none sends a paired token unencrypted where it wasn't paired that way. */
export function usableRoutes(entry: ConnectionCatalogEntry): ReadonlyArray<ConnectionRoute> {
  const routes = connectionRoutes(entry);
  return routes.filter((route) => !sendsTokenInClear(routes, route));
}

/** The relay host a relay route's tunnel reaches, or null for any other route. */
export function relayRouteIdentity(route: ConnectionRoute): string | null {
  const address = routeHttpBaseUrl(route);
  return address === null || connectionRouteKind(route) !== "relay" ? null : relayIdentity(address);
}

export interface ReportedEndpoint {
  readonly httpBaseUrl: string;
  readonly kind?: string;
}

function withNetwork(route: ConnectionRoute, tailscale: boolean): ConnectionRoute {
  const profile = Option.getOrNull(route.profile);
  if (profile?._tag !== "BearerConnectionProfile") return route;
  if ((profile.network === "tailscale") === tailscale) return route;
  const { network: _network, ...fields } = profile;
  return {
    target: route.target,
    profile: Option.some(
      new BearerConnectionProfile({
        ...fields,
        ...(tailscale ? { network: "tailscale" as const } : {}),
      }),
    ),
  };
}

function learnedConnectionId(
  environmentId: string,
  origin: string,
  sharedCredential: string,
): string {
  return `learned:${environmentId}:${origin}@${sharedCredential}`;
}

export function credentialConnectionId(connectionId: string): string {
  const at = connectionId.indexOf("@");
  return connectionId.startsWith("learned:") && at !== -1
    ? connectionId.slice(at + 1)
    : connectionId;
}

export function isLearned(route: ConnectionRoute): boolean {
  const profile = Option.getOrNull(route.profile);
  return profile?._tag === "BearerConnectionProfile" && profile.learned === true;
}

export function routesAfterRemoving(
  routes: ReadonlyArray<ConnectionRoute>,
  removedId: string,
): ReadonlyArray<ConnectionRoute> {
  const removed = routes.find((route) => connectionRouteId(route.target) === removedId);
  if (removed === undefined) return routes;
  return routes.filter((route) => {
    if (route === removed) return false;
    if (!isLearned(route)) return true;
    return credentialConnectionId(connectionRouteId(route.target)) !== removedId;
  });
}

/**
 * A route is offered for removal only when removing it leaves a route behind.
 * A learned route would be learned again unless a connect skips it, and the
 * last route a learned route borrows from would take the whole environment with it.
 */
export function canRemoveRoute(
  routes: ReadonlyArray<ConnectionRoute>,
  route: ConnectionRoute,
  unused: boolean,
): boolean {
  return (
    (!isLearned(route) || unused) &&
    routesAfterRemoving(routes, connectionRouteId(route.target)).length > 0
  );
}

/**
 * A dragged route order shows until the saved routes catch up with it. It is
 * stale, and returns null, once the saved order matches it or the saved routes
 * are no longer the same set: kept any longer, it would hide a route added
 * later whenever the count happened to match again.
 */
export function pendingRouteOrder(
  pending: ReadonlyArray<string> | null,
  savedIds: ReadonlyArray<string>,
): ReadonlyArray<string> | null {
  if (pending === null || pending.length !== savedIds.length) return null;
  const saved = new Set(savedIds);
  if (!pending.every((id) => saved.has(id))) return null;
  return pending.some((id, index) => id !== savedIds[index]) ? pending : null;
}

export function sshTargetKey(target: DesktopSshEnvironmentTarget): string {
  return JSON.stringify([target.alias, target.hostname, target.username, target.port]);
}
