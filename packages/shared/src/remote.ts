import * as Schema from "effect/Schema";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { FleetId, type FleetMemberKind } from "@supaterm/contracts/fleet";
import { type IrohRelayUrls, normalizeIrohRelayUrls } from "@supaterm/contracts/relay";
import { deriveWsBaseUrl, normalizeHttpBaseUrl } from "./advertisedEndpoint.ts";
import { parseRelayAddress } from "./relay/protocol.ts";
import { isLocalLoopbackHost, isPrivateNetworkHost, isTailnetHost } from "./hostClassification.ts";
import { parseUrl } from "./url.ts";

const PAIRING_TOKEN_PARAM = "token";
const PAIRING_ENV_PARAM = "env";
const PAIRING_ROUTES_PARAM = "routes";
const PAIRING_IROH_PARAM = "iroh";
const PAIRING_FLEET_PARAM = "fleet";
const MAX_PAIRING_ROUTES = 6;
const PAIRING_QR_BYTE_BUDGET = 287;
const MULTI_RELAY_QR_BYTE_BUDGET = 362;
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeFleetId = Schema.decodeUnknownOption(FleetId);
const HOSTED_PAIRING_HOST_PARAM = "host";
const HOSTED_PAIRING_LABEL_PARAM = "label";
const PAIRING_APP_LINK_PARAM = "pairingUrl";
const APP_LINK_PROTOCOL = /^supaterm(?:-[a-z]+)?:$/;
const SUPPORTED_REMOTE_BACKEND_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);

const readHashParams = (url: URL): URLSearchParams =>
  new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);

export class RemoteBackendUrlMissingError extends Schema.TaggedError<RemoteBackendUrlMissingError>()(
  "RemoteBackendUrlMissingError",
  {},
) {
  override get message(): string {
    return "Enter a backend URL.";
  }
}

export class RemotePairingUrlInvalidError extends Schema.TaggedError<RemotePairingUrlInvalidError>()(
  "RemotePairingUrlInvalidError",
  {
    cause: Schema.optional(Schema.Defect()),
    protocol: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return "Pairing URL is invalid.";
  }
}

export class RemoteBackendUrlInvalidError extends Schema.TaggedError<RemoteBackendUrlInvalidError>()(
  "RemoteBackendUrlInvalidError",
  {
    source: Schema.Literals(["direct-host", "hosted-pairing-host"]),
    cause: Schema.optional(Schema.Defect()),
    protocol: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return "Backend URL is invalid.";
  }
}

export class RemotePairingTokenMissingError extends Schema.TaggedError<RemotePairingTokenMissingError>()(
  "RemotePairingTokenMissingError",
  { host: Schema.String },
) {
  override get message(): string {
    return "Pairing URL is missing its token.";
  }
}

export class RemotePairingCodeMissingError extends Schema.TaggedError<RemotePairingCodeMissingError>()(
  "RemotePairingCodeMissingError",
  { host: Schema.String },
) {
  override get message(): string {
    return "Enter a pairing code.";
  }
}

export const RemotePairingTargetError = Schema.Union([
  RemoteBackendUrlMissingError,
  RemotePairingUrlInvalidError,
  RemoteBackendUrlInvalidError,
  RemotePairingTokenMissingError,
  RemotePairingCodeMissingError,
]);
export type RemotePairingTargetError = typeof RemotePairingTargetError.Type;

const hasSupportedRemoteBackendProtocol = (url: URL): boolean =>
  SUPPORTED_REMOTE_BACKEND_PROTOCOLS.has(url.protocol);

const normalizeRemoteBaseUrl = (
  rawValue: string,
  source: RemoteBackendUrlInvalidError["source"],
): URL => {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    throw new RemoteBackendUrlMissingError();
  }

  const withoutLeadingSlashes = trimmed.replace(/^\/+/, "");
  const normalizedInput = /^[a-zA-Z][a-zA-Z\d+-]*:\/\//.test(withoutLeadingSlashes)
    ? withoutLeadingSlashes
    : `https://${withoutLeadingSlashes}`;
  let url: URL;
  try {
    url = new URL(normalizedInput);
  } catch (cause) {
    throw new RemoteBackendUrlInvalidError({ source, cause });
  }
  if (!hasSupportedRemoteBackendProtocol(url)) {
    throw new RemoteBackendUrlInvalidError({
      source,
      protocol: url.protocol,
    });
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url;
};

export interface ResolvedRemotePairingTarget extends PairingRouteHints {
  readonly credential: string;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
}

/** What a fleet invitation adds to its fleet, and which fleet that is. */
export interface PairingFleetHint {
  readonly kind: FleetMemberKind;
  readonly fleetId: FleetId;
}

export interface PairingRouteHints {
  readonly environmentId?: EnvironmentId | undefined;
  readonly routes?: ReadonlyArray<string> | undefined;
  /** The relays the host is reached through. */
  readonly irohRelayUrls?: IrohRelayUrls | undefined;
  /** Set on a fleet invitation. Readers that predate fleets skip it and pair with one computer. */
  readonly fleet?: PairingFleetHint | undefined;
}

export const readPairingEnvironmentId = (url: URL): EnvironmentId | undefined => {
  const values = readHashParams(url).getAll(PAIRING_ENV_PARAM);
  if (values.length === 0) return undefined;
  if (values.length !== 1) throw new RemotePairingUrlInvalidError({});
  const decoded = decodeEnvironmentId(values[0]);
  if (decoded._tag === "None") throw new RemotePairingUrlInvalidError({});
  return decoded.value;
};

const pairingRouteOrigin = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    if (
      isLocalLoopbackHost(url.hostname) ||
      url.hostname.endsWith(".localhost") ||
      url.hostname === "0.0.0.0" ||
      url.hostname === "[::]" ||
      url.hostname.startsWith("169.254.") ||
      !/^[a-z\d.:[\]-]+$/iu.test(url.hostname)
    )
      return null;
    if (url.protocol === "https:") return url.origin;
    if (url.protocol !== "http:" || !/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) return null;
    if (url.hostname.startsWith("0.")) return null;
    return isPrivateNetworkHost(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
};

// Shipped clients interpret a lone empty iroh value as this one relay forever.
const EMPTY_IROH_HINT_RELAY = "https://iroh.supaterm.com/";

const readPairingIrohRelayUrls = (url: URL): IrohRelayUrls | undefined => {
  const values = readHashParams(url).getAll(PAIRING_IROH_PARAM);
  if (values.length === 0) return undefined;
  if (values.length === 1 && values[0] === "") return [EMPTY_IROH_HINT_RELAY];
  const irohRelayUrls = normalizeIrohRelayUrls(values);
  if (irohRelayUrls === null) throw new RemotePairingUrlInvalidError({});
  return irohRelayUrls;
};

const readPairingFleetHint = (url: URL): PairingFleetHint | undefined => {
  const values = readHashParams(url).getAll(PAIRING_FLEET_PARAM);
  if (values.length === 0) return undefined;
  const [kind, id] = values[0]!.split(/\.(.*)/su);
  const fleetId = decodeFleetId(id);
  if (values.length !== 1 || (kind !== "app" && kind !== "computer") || fleetId._tag === "None")
    throw new RemotePairingUrlInvalidError({});
  return { kind, fleetId: fleetId.value };
};

const readPairingRouteHints = (url: URL): PairingRouteHints => {
  const fleet = readPairingFleetHint(url);
  const hints = {
    irohRelayUrls: readPairingIrohRelayUrls(url),
    ...(fleet === undefined ? {} : { fleet }),
  };
  const environmentId = readPairingEnvironmentId(url);
  if (environmentId === undefined) return hints;
  const raw = readHashParams(url).get(PAIRING_ROUTES_PARAM) ?? "";
  const routes = [
    ...new Set(
      raw.split(",", MAX_PAIRING_ROUTES).flatMap((value) => {
        const origin = pairingRouteOrigin(value);
        return origin === null ? [] : [`${origin}/`];
      }),
    ),
  ];
  return { environmentId, routes, ...hints };
};

const pairingRoutePriority = (origin: string): number => {
  if (origin.startsWith("https:")) return 0;
  return isTailnetHost(new URL(origin).hostname) ? 1 : 2;
};

export interface HostedPairingRequest {
  readonly host: string;
  readonly token: string;
  readonly label: string;
}

export const getPairingTokenFromUrl = (url: URL): string | null => {
  const hashToken = readHashParams(url).get(PAIRING_TOKEN_PARAM)?.trim() ?? "";
  return hashToken.length > 0 ? hashToken : null;
};

export const stripPairingTokenFromUrl = (url: URL): URL => {
  const next = new URL(url.toString());
  const hashParams = readHashParams(next);
  const pairingParams = [
    PAIRING_TOKEN_PARAM,
    PAIRING_ENV_PARAM,
    PAIRING_ROUTES_PARAM,
    PAIRING_IROH_PARAM,
    PAIRING_FLEET_PARAM,
  ];
  if (pairingParams.some((key) => hashParams.has(key))) {
    for (const key of pairingParams) hashParams.delete(key);
    next.hash = hashParams.toString();
  }
  return next;
};

export const setPairingTokenOnUrl = (
  url: URL,
  credential: string,
  hints: PairingRouteHints = {},
): URL => {
  const next = new URL(url.toString());
  next.hash = new URLSearchParams([[PAIRING_TOKEN_PARAM, credential]]).toString();
  const mainOrigin = new URL(next.searchParams.get(HOSTED_PAIRING_HOST_PARAM) ?? next.href).origin;
  let byteBudget = PAIRING_QR_BYTE_BUDGET;
  if (hints.irohRelayUrls !== undefined && parseRelayAddress(mainOrigin)) {
    if (hints.irohRelayUrls.length > 1) byteBudget = MULTI_RELAY_QR_BYTE_BUDGET;
    const [first, ...others] = hints.irohRelayUrls;
    const short = first === EMPTY_IROH_HINT_RELAY && others.length === 0;
    for (const value of short ? [""] : hints.irohRelayUrls)
      next.hash += `&${PAIRING_IROH_PARAM}=${encodeURIComponent(value)}`;
  }
  if (hints.fleet !== undefined)
    next.hash += `&${PAIRING_FLEET_PARAM}=${hints.fleet.kind}.${hints.fleet.fleetId}`;
  if (hints.environmentId !== undefined) {
    next.hash += `&env=${encodeURIComponent(hints.environmentId)}`;
    const origins = [
      ...new Set(
        (hints.routes ?? []).flatMap((value) => {
          const origin = pairingRouteOrigin(value);
          return origin === null || origin === mainOrigin ? [] : [origin];
        }),
      ),
    ].sort((a, b) => {
      return pairingRoutePriority(a) - pairingRoutePriority(b);
    });
    const selected: Array<string> = [];
    for (const origin of origins) {
      if (selected.length === MAX_PAIRING_ROUTES) break;
      const suffix = `&routes=${[...selected, origin].join(",")}`;
      if (new TextEncoder().encode(next.href + suffix).length <= byteBudget) selected.push(origin);
    }
    if (selected.length > 0) next.hash += `&routes=${selected.join(",")}`;
  }
  return next;
};

export const buildPairingUrl = (
  baseUrl: string,
  credential: string,
  hints: PairingRouteHints = {},
): string => {
  const url = new URL(baseUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential, hints).toString();
};

export const readHostedPairingRequest = (url: URL): HostedPairingRequest | null => {
  const host = url.searchParams.get(HOSTED_PAIRING_HOST_PARAM)?.trim() ?? "";
  const token = getPairingTokenFromUrl(url)?.trim() ?? "";
  const label = url.searchParams.get(HOSTED_PAIRING_LABEL_PARAM)?.trim() ?? "";

  if (!host || !token) {
    return null;
  }

  return {
    host,
    token,
    label,
  };
};

/** Wraps a pairing URL in the `supaterm://pair` link that desktop opens and mobile scans. */
export const buildPairingAppLink = (pairingUrl: string): string =>
  `supaterm://pair?${new URLSearchParams([[PAIRING_APP_LINK_PARAM, pairingUrl]])}`;

/** Reads the pairing URL from a `supaterm://pair` link on any app channel scheme. */
export const readPairingAppLink = (value: string): string | null => {
  const url = parseUrl(value);
  if (!url) return null;
  if (!APP_LINK_PROTOCOL.test(url.protocol) || url.host !== "pair") return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;
  return url.searchParams.get(PAIRING_APP_LINK_PARAM)?.trim() || null;
};

export const resolveRemotePairingTarget = (input: {
  readonly pairingUrl?: string;
  readonly host?: string;
  readonly pairingCode?: string;
}): ResolvedRemotePairingTarget => {
  const pairingUrl = input.pairingUrl?.trim() ?? "";
  if (pairingUrl.length > 0) {
    let url: URL;
    try {
      url = new URL(pairingUrl);
    } catch (cause) {
      throw new RemotePairingUrlInvalidError({ cause });
    }
    if (!hasSupportedRemoteBackendProtocol(url)) {
      throw new RemotePairingUrlInvalidError({
        protocol: url.protocol,
      });
    }
    const hostedPairingRequest = readHostedPairingRequest(url);
    const hints = readPairingRouteHints(url);
    if (hostedPairingRequest) {
      const hostedBackendUrl = normalizeRemoteBaseUrl(
        hostedPairingRequest.host,
        "hosted-pairing-host",
      );
      return {
        credential: hostedPairingRequest.token,
        httpBaseUrl: normalizeHttpBaseUrl(hostedBackendUrl.href),
        wsBaseUrl: deriveWsBaseUrl(hostedBackendUrl.href),
        ...hints,
      };
    }

    const credential = getPairingTokenFromUrl(url) ?? "";
    if (!credential) {
      throw new RemotePairingTokenMissingError({ host: url.host });
    }
    return {
      credential,
      httpBaseUrl: normalizeHttpBaseUrl(url.href),
      wsBaseUrl: deriveWsBaseUrl(url.href),
      ...hints,
    };
  }

  const host = input.host?.trim() ?? "";
  const pairingCode = input.pairingCode?.trim() ?? "";
  if (!host) {
    throw new RemoteBackendUrlMissingError();
  }
  const normalizedHost = normalizeRemoteBaseUrl(host, "direct-host");
  if (!pairingCode) {
    throw new RemotePairingCodeMissingError({ host: normalizedHost.host });
  }

  return {
    credential: pairingCode,
    httpBaseUrl: normalizeHttpBaseUrl(normalizedHost.href),
    wsBaseUrl: deriveWsBaseUrl(normalizedHost.href),
  };
};
