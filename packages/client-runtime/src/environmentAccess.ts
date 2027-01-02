import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthAccessSnapshot,
  type AuthAccessStreamEvent,
  type AuthClientMetadata,
  type AuthClientSession,
  AuthDiagnosticsReadScope,
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  type AuthGrantScope,
  AuthOrchestrationReadScope,
  type AuthPairingCredentialResult,
  type AuthPairingLink,
  type AuthSessionState,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type ServerAuthSessionMethod,
  sessionGrantsScope,
} from "@supaterm/contracts/auth";
import type { AuthSessionId, EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { RelayConnectionInfo, RelayPairingWords } from "@supaterm/contracts/relay";
import type { AdvertisedEndpoint } from "@supaterm/contracts/remoteAccess";
import {
  resolveEnvironmentMachineKind,
  type ServerDirectEndpoint,
} from "@supaterm/contracts/server";
import { allowsPreviewTunnel } from "@supaterm/contracts/managedPolicy";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { createAdvertisedEndpoint } from "@supaterm/shared/advertisedEndpoint";
import { isLocalLoopbackHost, isWildcardHost } from "@supaterm/shared/hostClassification";
import { parseRelayAddress } from "@supaterm/shared/relay/protocol";
import {
  buildPairingUrl,
  resolveRemotePairingTarget,
  setPairingTokenOnUrl,
  type PairingRouteHints,
} from "@supaterm/shared/remote";
import { parseUrl } from "@supaterm/shared/url";
import { sessionPermissionsUnavailableMessage } from "@supaterm/shared/authScopeOptions";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { mSource, msg, part as gtPart, plural, type M, type Msg } from "gt-i18n";

import { managedCapabilityDenial } from "./contractLabels.ts";
import { managedSettingDenial } from "./managedPolicy.ts";
import type { MatrixEnvironment } from "./environmentMatrix.ts";
import type { SwitchTarget } from "./scopedSwitch.ts";
import type { ConnectionCatalogEntry } from "./connection/catalog.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import type { PreparedConnection } from "./connection/model.ts";
import {
  addressLabelText,
  connectionRoutes,
  directAddressKind,
  isLearned,
  routeHttpBaseUrl,
} from "./connection/routes.ts";
import { formatExpiresInLabel } from "./relativeTime.ts";

export interface AccessPairingLink {
  readonly id: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly subject: string;
  readonly label?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface AccessClientSession {
  readonly sessionId: AuthSessionId;
  readonly subject: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly method: ServerAuthSessionMethod;
  readonly client: AuthClientMetadata;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly lastConnectedAt: string | null;
  readonly connected: boolean;
  readonly current: boolean;
}

/** Newest first. */
function sortPairingLinks(links: ReadonlyArray<AccessPairingLink>) {
  if (links.length < 2) return [...links];
  return links
    .map((link) => ({ link, time: Date.parse(link.createdAt) }))
    .sort((left, right) => right.time - left.time)
    .map(({ link }) => link);
}

function sortClientSessions(sessions: ReadonlyArray<AccessClientSession>) {
  if (sessions.length < 2) return [...sessions];
  return sessions
    .map((session) => ({ session, time: Date.parse(session.issuedAt) }))
    .sort(
      (left, right) =>
        Number(right.session.current) - Number(left.session.current) ||
        Number(right.session.connected) - Number(left.session.connected) ||
        right.time - left.time,
    )
    .map(({ session }) => session);
}

function toAccessPairingLink(pairingLink: AuthPairingLink): AccessPairingLink {
  return {
    ...pairingLink,
    createdAt: DateTime.formatIso(pairingLink.createdAt),
    expiresAt: DateTime.formatIso(pairingLink.expiresAt),
  };
}

function toAccessClientSession(clientSession: AuthClientSession): AccessClientSession {
  return {
    ...clientSession,
    issuedAt: DateTime.formatIso(clientSession.issuedAt),
    expiresAt: DateTime.formatIso(clientSession.expiresAt),
    lastConnectedAt:
      clientSession.lastConnectedAt === null
        ? null
        : DateTime.formatIso(clientSession.lastConnectedAt),
  };
}

export interface EnvironmentAccessLists {
  readonly pairingLinks: ReadonlyArray<AccessPairingLink>;
  readonly clientSessions: ReadonlyArray<AccessClientSession>;
}

/** An environment's access snapshot in the order clients list it. */
export function environmentAccessLists(snapshot: AuthAccessSnapshot): EnvironmentAccessLists {
  return {
    pairingLinks: sortPairingLinks(snapshot.pairingLinks.map(toAccessPairingLink)),
    clientSessions: sortClientSessions(snapshot.clientSessions.map(toAccessClientSession)),
  };
}

/**
 * Whether a link this client created was used, revoked or expired. `staleSnapshot` is the one from
 * `rereadAuthAccess` right after creating it: it can predate the link, any other cannot.
 */
export function createdPairingLinkEnded(
  created: {
    readonly id: string;
    readonly expiresAt: string;
    readonly staleSnapshot: AuthAccessSnapshot | null;
  },
  snapshot: AuthAccessSnapshot | null,
  nowMs: number,
): boolean {
  if (Date.parse(created.expiresAt) <= nowMs) return true;
  return (
    snapshot !== null &&
    snapshot !== created.staleSnapshot &&
    !snapshot.pairingLinks.some((link) => link.id === created.id)
  );
}

export interface ListedPairingLink {
  readonly link: AccessPairingLink;
  /** "gone": the server dropped it before it expired, so it was used or revoked. */
  readonly ended: "expired" | "gone" | null;
}

/**
 * The links to list: those that still work, and those in `expanded` even once they ended, so
 * nothing below an open row moves under the user's finger.
 */
export function listedPairingLinks(
  links: ReadonlyArray<AccessPairingLink>,
  expanded: ReadonlyMap<string, AccessPairingLink>,
  nowMs: number,
): ReadonlyArray<ListedPairingLink> {
  const current = new Set(links.map((link) => link.id));
  const gone = [...expanded.values()].filter((link) => !current.has(link.id));
  return sortPairingLinks([...links, ...gone]).flatMap((link): ReadonlyArray<ListedPairingLink> => {
    if (Date.parse(link.expiresAt) <= nowMs) {
      return expanded.has(link.id) ? [{ link, ended: "expired" }] : [];
    }
    return [{ link, ended: current.has(link.id) ? null : "gone" }];
  });
}

export function pairingLinkStateLabel(
  { link, ended }: ListedPairingLink,
  nowMs: number,
  resolve: M = mSource,
): string {
  return ended === "gone"
    ? resolve(msg("Used or revoked"))
    : formatExpiresInLabel(link.expiresAt, nowMs, resolve);
}

/** `expanded` after the user opened or closed `link`'s row. */
export function togglePairingLinkExpanded(
  expanded: ReadonlyMap<string, AccessPairingLink>,
  link: AccessPairingLink,
  open: boolean,
): ReadonlyMap<string, AccessPairingLink> {
  const next = new Map(expanded);
  if (open) next.set(link.id, link);
  else next.delete(link.id);
  return next;
}

export function summarizeAuthorizedClients(
  access: {
    readonly sessions: ReadonlyArray<AccessClientSession>;
    readonly links: ReadonlyArray<AccessPairingLink>;
  } | null,
  isLoading: boolean,
  resolve: M = mSource,
): string | null {
  if (access === null) return isLoading ? resolve(msg("Loading…")) : null;
  const { sessions, links } = access;
  const parts = [
    resolve(
      msg`${plural(
        { count: sessions.length },
        {
          one: gtPart`${{ count: sessions.length }} client`,
          other: gtPart`${{ count: sessions.length }} clients`,
        },
      )}`,
    ),
    links.length > 0
      ? resolve(
          msg`${plural(
            { count: links.length },
            {
              one: gtPart`${{ count: links.length }} pairing link`,
              other: gtPart`${{ count: links.length }} pairing links`,
            },
          )}`,
        )
      : null,
  ];
  return parts.filter((part): part is string => part !== null).join(" · ");
}

export function accessScopeCountLabel(
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  resolve: M = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: scopes.length },
      {
        one: gtPart`${{ count: scopes.length }} scope`,
        other: gtPart`${{ count: scopes.length }} scopes`,
      },
    )}`,
  );
}

const DEVICE_TYPE_LABELS: Record<
  Exclude<AuthClientMetadata["deviceType"], "unknown">,
  string | Msg
> = {
  desktop: msg({ context: "kind of device a signed-in client runs on" })`Desktop`,
  mobile: msg({ context: "kind of device a signed-in client runs on" })`Mobile`,
  tablet: msg({ context: "kind of device a signed-in client runs on" })`Tablet`,
  bot: msg({ context: "kind of device a signed-in client runs on" })`Bot`,
};

const clientSessionPlatform = ({ os, browser }: AuthClientMetadata) =>
  [os, browser].filter(Boolean).join(" · ");

export function clientSessionName({
  client,
  subject,
}: Pick<AccessClientSession, "client" | "subject">): string {
  return client.label ?? (clientSessionPlatform(client) || subject);
}

export const clientSessionDeviceType = ({ client }: Pick<AccessClientSession, "client">) =>
  client.deviceType;

/** What the client says it runs on and where it connects from, leaving out what names it. */
export function clientSessionDetails(
  { client }: Pick<AccessClientSession, "client">,
  resolve: M = mSource,
): ReadonlyArray<string> {
  return [
    client.deviceType === "unknown" ? null : resolve(DEVICE_TYPE_LABELS[client.deviceType]),
    client.label ? clientSessionPlatform(client) : null,
    client.ipAddress,
  ].filter((value): value is string => typeof value === "string" && value !== "");
}

export const isClientSessionLive = (
  session: Pick<AccessClientSession, "current" | "connected">,
): boolean => session.current || session.connected;

export function clientSessionStatus(
  session: Pick<AccessClientSession, "current" | "connected" | "lastConnectedAt">,
  formatTimestamp: (iso: string) => string,
  resolve: M = mSource,
): string {
  if (isClientSessionLive(session)) return resolve(msg("Connected"));
  return session.lastConnectedAt
    ? resolve(msg`Last connected at ${{ time: formatTimestamp(session.lastConnectedAt) }}`)
    : resolve(msg("Not connected yet."));
}

export function canRevokeOtherClients(
  clientSessions: ReadonlyArray<Pick<AccessClientSession, "current">> | null,
): boolean {
  return clientSessions === null || clientSessions.some((session) => !session.current);
}

/** Shown before a revoke. */
export function revokeClientConsequence(resolve: M = mSource): string {
  return resolve(msg("It disconnects now. Paired devices need a new link to reconnect."));
}

export function revokeOtherClientsConsequence(resolve: M = mSource): string {
  return resolve(msg("Other paired clients will need a new pairing link before reconnecting."));
}

/** Why an environment's access cannot be shown or changed from here, or null when it can. */
export function accessUnavailableMessage(
  input: {
    readonly connected: boolean;
    readonly session: AuthSessionState | null;
    readonly sessionFailed: boolean;
  },
  resolve: M = mSource,
): string | null {
  const { connected, session, sessionFailed } = input;
  if (!connected) return resolve(msg("Connect this environment to manage who can access it."));
  if (sessionFailed || session === null || !session.authenticated) {
    return sessionPermissionsUnavailableMessage(
      {
        connected,
        failed: sessionFailed,
        rejected: !sessionFailed && session?.authenticated === false,
      },
      resolve,
    );
  }
  return sessionGrantsScope(session, AuthAccessReadScope) ||
    sessionGrantsScope(session, AuthAccessWriteScope)
    ? null
    : resolve(msg("This connection does not have permission to manage access."));
}

/** Why a pairing link cannot be created from here, or null when it can. */
export function pairingLinkUnavailableMessage(
  access: {
    /** From `accessUnavailableMessage`. */
    readonly unavailable: string | null;
    /** Why the organization's policy turns pairing off. */
    readonly pairingDenial: string | undefined;
    readonly canWrite: boolean;
  },
  resolve: M = mSource,
): string | null {
  return (
    access.unavailable ??
    access.pairingDenial ??
    (access.canWrite
      ? null
      : resolve(msg("This connection does not have permission to manage access.")))
  );
}

export function revokedOtherClientsMessage(count: number, resolve: M = mSource): string {
  return count === 1
    ? resolve(msg("Revoked 1 other client"))
    : resolve(msg`${plural({ count }, { other: gtPart`Revoked ${{ count }} clients` })}`);
}

/** The scopes a session may hand to another client. The server checks each again. */
export function delegatableScopes(
  session: AuthSessionState | null,
): ReadonlyArray<AuthEnvironmentScope> {
  return session?.authenticated ? (session.scopes ?? []) : [];
}

/** The scopes a new pairing link starts from, or the read-only ones, that the session may grant. */
export function pairingScopePreset(
  preset: "standard" | "read-only",
  delegatable: ReadonlyArray<AuthEnvironmentScope>,
): ReadonlyArray<AuthGrantScope> {
  const scopes: ReadonlyArray<AuthGrantScope> =
    preset === "standard"
      ? AuthStandardClientScopes
      : [
          AuthOrchestrationReadScope,
          AuthFilesystemReadScope,
          AuthDiagnosticsReadScope,
          AuthTerminalReadScope,
        ];
  return scopes.filter((scope) => delegatable.includes(scope));
}

/**
 * What a new pairing link grants: the standard preset until the user picks, and never a scope the
 * session cannot grant, even one picked before the session lost it.
 */
export function selectedPairingScopes(
  picked: ReadonlyArray<AuthGrantScope> | null,
  delegatable: ReadonlyArray<AuthEnvironmentScope>,
): ReadonlyArray<AuthGrantScope> {
  return picked === null
    ? pairingScopePreset("standard", delegatable)
    : picked.filter((scope) => delegatable.includes(scope));
}

/** The preset `selected` amounts to, or null for a selection of the user's own. */
export function matchingPairingScopePreset(
  selected: ReadonlyArray<AuthGrantScope>,
  delegatable: ReadonlyArray<AuthEnvironmentScope>,
): "standard" | "read-only" | null {
  const matches = (preset: "standard" | "read-only") => {
    const scopes = pairingScopePreset(preset, delegatable);
    return (
      scopes.length > 0 &&
      scopes.length === selected.length &&
      scopes.every((scope) => selected.includes(scope))
    );
  };
  return matches("standard") ? "standard" : matches("read-only") ? "read-only" : null;
}

/** Keep terminal:read with terminal:operate to avoid creating unseen shells on every script run. */
export function togglePairingScopeSelection(
  current: ReadonlyArray<AuthGrantScope>,
  scope: AuthGrantScope,
  checked: boolean,
): ReadonlyArray<AuthGrantScope> {
  const without = (scopes: ReadonlyArray<AuthGrantScope>) =>
    scopes.filter((currentScope) => currentScope !== scope);
  if (!checked) {
    return scope === AuthTerminalReadScope
      ? without(current).filter((currentScope) => currentScope !== AuthTerminalOperateScope)
      : without(current);
  }
  const next = [...without(current), scope];
  return scope === AuthTerminalOperateScope && !next.includes(AuthTerminalReadScope)
    ? [...next, AuthTerminalReadScope]
    : next;
}

/** What handing out `scope` means beyond its description, for the scopes where that matters. */
export function pairingScopeWarning(scope: AuthGrantScope, resolve: M = mSource): string | null {
  switch (scope) {
    case AuthTerminalOperateScope:
      return resolve(
        msg("Terminal commands can read or change files within the server account’s permissions."),
      );
    case AuthAccessWriteScope:
      return resolve(msg("This client can create or revoke access for other devices."));
    default:
      return null;
  }
}

/** Never offer loopback URLs as QR targets; scanning devices would connect to themselves. */
function isQrShareableEndpoint(endpoint: AdvertisedEndpoint): boolean {
  return endpoint.status !== "unavailable" && endpoint.reachability !== "loopback";
}

export function isTailscaleHttpsEndpoint(endpoint: AdvertisedEndpoint): boolean {
  return endpoint.id.startsWith("tailscale-magicdns:");
}

/** The tailnet Tailscale HTTPS was turned on for, while Tailscale is on another one. */
export function pausedTailscaleHttpsTailnet(endpoint: AdvertisedEndpoint | null): string | null {
  return endpoint?.id.match(/^tailscale-magicdns:paused:(.+)$/u)?.[1] ?? null;
}

export function endpointDefaultPreferenceKey(endpoint: AdvertisedEndpoint): string {
  if (endpoint.id.startsWith("desktop-loopback:")) {
    return "desktop-core:loopback:http";
  }
  if (endpoint.id.startsWith("desktop-lan:")) {
    return "desktop-core:lan:http";
  }
  if (endpoint.id.startsWith("tailscale-ip:")) {
    return "tailscale:ip:http";
  }
  if (endpoint.id.startsWith("vpn-ip:")) {
    return endpoint.id;
  }
  if (isTailscaleHttpsEndpoint(endpoint)) {
    return "tailscale:magicdns:https";
  }

  let scheme = "unknown";
  try {
    scheme = new URL(endpoint.httpBaseUrl).protocol.replace(/:$/u, "");
  } catch {}

  return `${endpoint.provider.id}:${endpoint.reachability}:${scheme}:${endpoint.label}`;
}

export function selectPairingEndpoint(
  endpoints: ReadonlyArray<AdvertisedEndpoint>,
  defaultEndpointKey?: string | null,
): AdvertisedEndpoint | null {
  const availableEndpoints = endpoints.filter((endpoint) => endpoint.status !== "unavailable");
  if (defaultEndpointKey) {
    const selectedEndpoint = availableEndpoints.find(
      (endpoint) => endpointDefaultPreferenceKey(endpoint) === defaultEndpointKey,
    );
    if (selectedEndpoint) {
      return selectedEndpoint;
    }
  }
  return (
    availableEndpoints.find((endpoint) => endpoint.isDefault) ??
    availableEndpoints.find((endpoint) => endpoint.reachability !== "loopback") ??
    availableEndpoints.find((endpoint) => endpoint.compatibility.hostedHttpsApp === "compatible") ??
    null
  );
}

/** Whether `url` names the same machine on another device, rather than that device itself. */
function namesThisMachineElsewhere(url: URL): boolean {
  // The packaged desktop window loads from supaterm://app, which no other device can open.
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    isLocalLoopbackHost(url.hostname) ||
    isWildcardHost(url.hostname)
  ) {
    return false;
  }
  // Every `.localhost` name resolves to loopback (RFC 6761), so it names the scanning device.
  if (/(?:^|\.)localhost\.?$/u.test(url.hostname)) return false;
  // WHATWG URL serializes IPv4-mapped IPv6 loopback (127.0.0.0/8) and wildcard (0.0.0.0) in hex.
  return !/^\[::ffff:(?:7f[\da-f]{2}:|0:0\]$)/u.test(url.hostname);
}

/** `currentHref`'s origin, or null when another device cannot open it. */
export function resolveShareableOrigin(currentHref: string): string | null {
  const url = new URL(currentHref);
  return namesThisMachineElsewhere(url) ? url.origin : null;
}

export function resolveCurrentOriginPairingUrl(
  credential: string,
  hints: PairingRouteHints,
  currentHref: string,
): string | null {
  const origin = resolveShareableOrigin(currentHref);
  return origin === null
    ? null
    : setPairingTokenOnUrl(new URL("/pair", origin), credential, hints).toString();
}

const RELAY_PAIRING_ENDPOINT_ID = "public-relay";

export function createRelayPairingEndpoint(relayEndpoint: string) {
  return createAdvertisedEndpoint({
    id: RELAY_PAIRING_ENDPOINT_ID,
    // oxlint-disable-next-line supaterm/no-untranslated-copy -- mirrors the server-advertised relay endpoint, whose labels stay English
    label: "Encrypted Relay",
    // oxlint-disable-next-line supaterm/no-untranslated-copy -- mirrors the server-advertised relay endpoint, whose labels stay English
    provider: { id: "public-relay", label: "Encrypted Relay", kind: "tunnel", isAddon: false },
    httpBaseUrl: relayEndpoint,
    reachability: "public",
    hostedHttpsCompatibility: "compatible",
    source: "server",
    // oxlint-disable-next-line supaterm/no-untranslated-copy -- mirrors the server-advertised relay endpoint, whose labels stay English
    description: "End-to-end encrypted access through the Encrypted Relay.",
  });
}

export function resolvePairingLinkRoutes(
  endpoints: ReadonlyArray<AdvertisedEndpoint>,
  pairingHints: PairingRouteHints,
  relay: RelayConnectionInfo | undefined,
  settings: Pick<ServerSettings, "publicRelayEnabled"> | undefined,
) {
  if (relay === undefined) return { endpoints, pairingHints };
  const listed = endpoints.some((endpoint) => endpoint.id === RELAY_PAIRING_ENDPOINT_ID);
  if (!listed && !settings?.publicRelayEnabled) return { endpoints, pairingHints };
  return {
    endpoints: listed ? endpoints : [...endpoints, createRelayPairingEndpoint(relay.relayEndpoint)],
    pairingHints: {
      ...pairingHints,
      ...(relay.irohRelayUrls === undefined ? {} : { irohRelayUrls: relay.irohRelayUrls }),
    },
  };
}

/** The relay address this client saved for an environment, with the relays saved alongside it. */
export function savedRelayConnection(entry: ConnectionCatalogEntry): RelayConnectionInfo | null {
  for (const route of connectionRoutes(entry)) {
    const profile = Option.getOrNull(route.profile);
    if (profile?._tag !== "BearerConnectionProfile") continue;
    const url = parseUrl(profile.httpBaseUrl);
    if (url === null || !parseRelayAddress(url.origin)) continue;
    return {
      relayEndpoint: profile.httpBaseUrl,
      ...(profile.iroh === undefined ? {} : { irohRelayUrls: profile.iroh.relayUrls }),
    };
  }
  return null;
}

export type DeviceInvitation = AuthPairingCredentialResult &
  (
    | { readonly kind: "words"; readonly words: string; readonly qrUrl: string }
    | { readonly kind: "credential"; readonly relay?: RelayConnectionInfo }
  );

export type PairingMode = "direct" | "words";

export function invitationFromWords(offer: RelayPairingWords): DeviceInvitation | null {
  if (!offer.pairingUrl) return null;
  const { credential } = resolveRemotePairingTarget({ pairingUrl: offer.pairingUrl });
  return { ...offer, kind: "words", credential, qrUrl: offer.pairingUrl };
}

export type PairingShare =
  | ReturnType<typeof resolvePairingShareValue>
  | {
      readonly kind: "words";
      readonly value: string;
      readonly qrUrl: string;
    };

export function invitationDetails(
  invitation: DeviceInvitation,
  access: { readonly data: AuthAccessStreamEvent | null; readonly error: string | null },
  shareCredential: (invitation: Extract<DeviceInvitation, { kind: "credential" }>) => PairingShare,
) {
  const snapshot = access.data?.type === "snapshot" ? access.data.payload : undefined;
  return {
    expiresAt: invitation.expiresAt,
    listed:
      access.error === null
        ? snapshot?.pairingLinks.some((link) => link.id === invitation.id)
        : undefined,
    redeemed:
      snapshot !== undefined &&
      invitation.subject !== undefined &&
      snapshot.clientSessions.some((client) => client.subject === invitation.subject),
    result:
      invitation.kind === "words"
        ? { kind: "words" as const, value: invitation.words, qrUrl: invitation.qrUrl }
        : shareCredential(invitation),
  };
}

export function resolvePairingShareValue(
  credential: string,
  endpointUrl: string | null | undefined,
  hints: PairingRouteHints = {},
) {
  if (!endpointUrl) return { value: credential, kind: "code" as const, qrShareable: false };
  const endpoint = new URL(endpointUrl);
  if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:")
    return { value: credential, kind: "code" as const, qrShareable: false };
  return {
    value: buildPairingUrl(endpointUrl, credential, hints),
    kind: parseRelayAddress(endpoint.origin) ? ("relay" as const) : ("link" as const),
    qrShareable: !isLocalLoopbackHost(endpoint.hostname),
  };
}

function endpointShareHint(endpoint: AdvertisedEndpoint, resolve: M): string {
  switch (endpoint.reachability) {
    case "lan":
      return resolve(msg("Devices on the same network"));
    case "private-network":
      return resolve(msg("Devices on your private network"));
    case "public":
      return resolve(msg("Reachable from anywhere"));
    case "loopback":
      return resolve(msg("Clients on this machine"));
  }
}

export interface PairingShareOption {
  readonly id: string;
  /** Unique for VPN addresses, shared by type otherwise; used only to match the saved default. */
  readonly preferenceKey: string;
  readonly label: string;
  /** Carries the credential. */
  readonly url: string;
  readonly detail: string;
  readonly qrShareable: boolean;
}

/** One pairing URL per address the environment can be reached at, leaving the relay to its own share. */
export function pairingShareOptions(
  input: {
    readonly endpoints: ReadonlyArray<AdvertisedEndpoint>;
    readonly credential: string;
    readonly pairingHints: PairingRouteHints;
  },
  resolve: M = mSource,
): ReadonlyArray<PairingShareOption> {
  return input.endpoints.flatMap((endpoint) => {
    if (endpoint.status === "unavailable" || endpoint.id === RELAY_PAIRING_ENDPOINT_ID) return [];
    return [
      {
        id: endpoint.id,
        preferenceKey: endpointDefaultPreferenceKey(endpoint),
        label: endpoint.label,
        url: buildPairingUrl(endpoint.httpBaseUrl, input.credential, input.pairingHints),
        detail: endpointShareHint(endpoint, resolve),
        qrShareable: isQrShareableEndpoint(endpoint),
      },
    ];
  });
}

export function selectPairingShareOption<
  T extends Pick<PairingShareOption, "id" | "preferenceKey" | "qrShareable">,
>(
  options: ReadonlyArray<T>,
  selectedId: string | null,
  defaultPreferenceKey: string | null,
): T | null {
  return (
    (selectedId !== null ? options.find((option) => option.id === selectedId) : undefined) ??
    (defaultPreferenceKey !== null
      ? options.find((option) => option.preferenceKey === defaultPreferenceKey)
      : undefined) ??
    options.find((option) => option.qrShareable) ??
    options[0] ??
    null
  );
}

/**
 * Where another device can reach an environment this client is only connected to, for clients that
 * do not run on its machine. The address in use comes first, since it answers right now; then what
 * the server reports and what the user paired. Addresses that would name the other device itself
 * are left out, so the list can be empty.
 */
export function connectedPairingEndpoints(
  input: {
    readonly entry: ConnectionCatalogEntry;
    readonly directEndpoints: ReadonlyArray<ServerDirectEndpoint> | undefined;
    readonly prepared: Pick<PreparedConnection, "httpBaseUrl"> | null;
    /** An address only this client's own machine can open, such as a WSL distro's NAT address. */
    readonly hostOnlyHttpBaseUrl?: string | null;
  },
  resolve: M = mSource,
): ReadonlyArray<AdvertisedEndpoint> {
  const hostOnlyOrigin = parseUrl(input.hostOnlyHttpBaseUrl ?? "")?.origin;
  const reported = input.directEndpoints ?? [];
  const candidates = [
    ...(input.prepared === null ? [] : [input.prepared.httpBaseUrl]),
    ...reported.map(({ httpBaseUrl }) => httpBaseUrl),
    // Learned routes repeat what the server reported, possibly on a network it has since left.
    ...connectionRoutes(input.entry).flatMap((route) =>
      isLearned(route) ? [] : (routeHttpBaseUrl(route) ?? []),
    ),
  ];
  const tailnetOrigins = new Set(
    reported.flatMap(({ kind, httpBaseUrl }) =>
      kind === "tailnet" ? (parseUrl(httpBaseUrl)?.origin ?? []) : [],
    ),
  );
  const endpoints = new Map<string, AdvertisedEndpoint>();
  for (const httpBaseUrl of candidates) {
    const url = parseUrl(httpBaseUrl);
    if (url === null || endpoints.has(url.origin) || !namesThisMachineElsewhere(url)) continue;
    if (url.origin === hostOnlyOrigin) continue;
    if (parseRelayAddress(url.origin)) {
      endpoints.set(url.origin, createRelayPairingEndpoint(httpBaseUrl));
      continue;
    }
    const kind = directAddressKind(url.hostname, tailnetOrigins.has(url.origin));
    endpoints.set(
      url.origin,
      createAdvertisedEndpoint({
        id: `connected:${url.origin}`,
        label: addressLabelText(kind, httpBaseUrl, resolve),
        provider: { id: "connected", label: "connected", kind: "core", isAddon: false },
        httpBaseUrl,
        reachability: kind === "tailnet" || kind === "vpn" ? "private-network" : kind,
        ...(url.protocol === "https:" ? { hostedHttpsCompatibility: "compatible" as const } : {}),
        source: "server",
      }),
    );
  }
  return [...endpoints.values()];
}

export interface AccessEnvironmentChoice {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export function previewTunnelTarget(
  selected:
    | (Pick<EnvironmentPresentation, "connection" | "serverConfig"> & {
        readonly environmentId: EnvironmentId;
        readonly label: string;
      })
    | null
    | undefined,
  writable: boolean,
  resolve: M,
): SwitchTarget<MatrixEnvironment> | null {
  const config = selected?.serverConfig;
  if (
    selected?.connection.phase !== "connected" ||
    !config?.environment.capabilities.previewTunnelSetting
  )
    return null;
  const policy = config.managedPolicy;
  const blocked =
    managedCapabilityDenial(policy, "previewTunnel", resolve) ??
    managedSettingDenial([policy], ["enablePreviewTunnel"], resolve) ??
    (writable ? null : msg("This connection does not have permission to manage access."));
  return {
    environment: {
      environmentId: selected.environmentId,
      label: selected.label,
      machine: resolveEnvironmentMachineKind(config),
      online: true,
    },
    on: allowsPreviewTunnel(config),
    blocked: { on: blocked, off: blocked },
  };
}

/** The environments whose access a client can show, connected ones first and otherwise as listed. */
export function accessEnvironmentChoices(
  presentations: ReadonlyMap<EnvironmentId, Pick<EnvironmentPresentation, "entry" | "connection">>,
): ReadonlyArray<AccessEnvironmentChoice> {
  return [...presentations]
    .flatMap(([environmentId, { entry, connection }]) =>
      entry.enabled
        ? [
            {
              environmentId,
              label: entry.target.label,
              connected: connection.phase === "connected",
            },
          ]
        : [],
    )
    .sort((left, right) => Number(right.connected) - Number(left.connected));
}

/** An explicit choice while it is listed, else the primary, else a connected environment. */
export function resolveAccessEnvironmentId(input: {
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly connected: boolean;
  }>;
  readonly selected: EnvironmentId | null;
}): EnvironmentId | null {
  const isListed = (environmentId: EnvironmentId | null) =>
    input.environments.some((environment) => environment.environmentId === environmentId);
  if (isListed(input.selected)) return input.selected;
  if (isListed(input.primaryEnvironmentId)) return input.primaryEnvironmentId;
  return (
    (input.environments.find((environment) => environment.connected) ?? input.environments[0])
      ?.environmentId ?? null
  );
}
