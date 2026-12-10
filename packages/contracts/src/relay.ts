import * as Schema from "effect/Schema";

export const DEFAULT_PUBLIC_RELAY_URL = "wss://relay.supaterm.com";

export function normalizeRelayServerUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password) return null;
  if (url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** The origin of an iroh relay, or null when `input` is not one. */
export function normalizeIrohRelayUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  if (url.search || url.hash || url.pathname !== "/") return null;
  return url.origin;
}

/** An iroh relay origin, or the empty string that turns iroh off. */
export const IrohRelayUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value: string) => value === "" || normalizeIrohRelayUrl(value) === value, {
    expected: 'an http: or https: relay origin, or "" to turn iroh off',
  }),
);

export const RelayServerUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value: string) => normalizeRelayServerUrl(value) === value, {
    expected: "a ws: or wss: relay URL without credentials, query, or fragment",
  }),
);

export const RelayHostState = Schema.Literals([
  "off",
  "idle",
  "connecting",
  "registered",
  "superseded",
  "invalid-url",
]);
export type RelayHostState = typeof RelayHostState.Type;

export const RelayHostStatus = Schema.Struct({
  state: RelayHostState,
  relayEndpoint: Schema.optionalKey(Schema.String),
  relayUrl: Schema.optionalKey(Schema.String),
  /** The iroh relay this host also answers on, while it does. */
  irohRelayUrl: Schema.optionalKey(Schema.String),
});
export type RelayHostStatus = typeof RelayHostStatus.Type;

export const RelayConnectionInfo = Schema.Struct({
  relayEndpoint: Schema.String,
  relayUrl: Schema.String,
  irohRelayUrl: Schema.optionalKey(Schema.String),
});
export type RelayConnectionInfo = typeof RelayConnectionInfo.Type;

interface RelayAdvertised {
  readonly relayEndpoint?: string;
  readonly relayUrl?: string;
  readonly irohRelayUrl?: string;
}

export function relayAdvertisementFrom(value: RelayAdvertised): RelayConnectionInfo | null {
  return value.relayEndpoint === undefined || value.relayUrl === undefined
    ? null
    : {
        relayEndpoint: value.relayEndpoint,
        relayUrl: value.relayUrl,
        ...(value.irohRelayUrl === undefined ? {} : { irohRelayUrl: value.irohRelayUrl }),
      };
}

export function withRelayAdvertisement<T extends RelayAdvertised>(
  value: T,
  advertisement: RelayConnectionInfo | null,
) {
  const { relayEndpoint: _endpoint, relayUrl: _url, irohRelayUrl: _iroh, ...rest } = value;
  return { ...rest, ...advertisement };
}

export class RelayPreparationError extends Schema.TaggedError<RelayPreparationError>()(
  "RelayPreparationError",
  {
    reason: Schema.Literals([
      "off",
      "invalid-url",
      "superseded",
      "timeout",
      "unavailable",
      "managed-policy",
    ]),
    cause: Schema.optionalKey(Schema.Defect()),
    /** For `managed-policy`: the policy's own explanation, naming its organization. */
    detail: Schema.optionalKey(Schema.String),
  },
  { httpApiStatus: 503 },
) {
  override get message(): string {
    if (this.detail !== undefined) return this.detail;
    switch (this.reason) {
      case "off":
        return "Enable Encrypted Relay before creating a relay pairing link.";
      case "invalid-url":
        return "The relay server URL is invalid.";
      case "superseded":
        return "Another host is using this relay identity. Turn Encrypted Relay off and on to reconnect here.";
      case "timeout":
        return "The relay did not connect in time. Try creating the link again.";
      case "unavailable":
        return "The relay could not be prepared. Try creating the link again.";
      case "managed-policy":
        return "Your organization's policy does not allow the Encrypted Relay.";
    }
  }
}

export const MAX_DIRECT_TUNNEL_URLS = 8;

export const DirectTunnelUrls = Schema.Array(RelayServerUrl).check(
  Schema.isMaxLength(MAX_DIRECT_TUNNEL_URLS),
);

export const MAX_PAIRING_LINK_LENGTH = 4096;

/**
 * A one-time code that stands in for a pairing link: a second device types it and receives the
 * link. `waiting` carries the words to show, and the other states say how the code ended.
 */
export const PairingCodeStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("waiting"), code: Schema.String }),
  Schema.Struct({ state: Schema.Literal("claimed") }),
  Schema.Struct({
    state: Schema.Literal("ended"),
    reason: Schema.Literals(["expired", "wrong-code", "interrupted", "unavailable"]),
  }),
]);
export type PairingCodeStatus = typeof PairingCodeStatus.Type;

export const PairingCodeClaimFailure = Schema.Literals([
  "invalid-code",
  "not-found",
  "used",
  "expired",
  "wrong-code",
  "interrupted",
  "relay-unreachable",
  "busy",
  "unavailable",
]);
export type PairingCodeClaimFailure = typeof PairingCodeClaimFailure.Type;

const CompanionRequestId = Schema.String.check(Schema.isMaxLength(64));

export const RelayCompanionRequest = Schema.Union([
  Schema.Struct({
    id: CompanionRequestId,
    action: Schema.Literals(["open", "close"]),
    address: Schema.String.check(Schema.isMaxLength(256)),
    relayUrl: Schema.optionalKey(RelayServerUrl),
    directUrls: Schema.optionalKey(DirectTunnelUrls),
  }),
  Schema.Struct({
    id: CompanionRequestId,
    action: Schema.Literal("claim"),
    code: Schema.String.check(Schema.isMaxLength(256)),
  }),
]);

export const RelayCompanionReply = Schema.Struct({
  id: Schema.String,
  origin: Schema.optionalKey(Schema.String),
  link: Schema.optionalKey(Schema.String),
  failure: Schema.optionalKey(PairingCodeClaimFailure),
  error: Schema.optionalKey(Schema.String),
});
