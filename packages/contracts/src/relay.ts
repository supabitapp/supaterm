import * as Schema from "effect/Schema";

import { ForwardCompatibleOptional } from "./baseSchemas.ts";

/**
 * Clients through v26.12 save how to reach a relay host only when it also names the WebSocket
 * relay they fell back to. Hosts keep naming it for them, and nothing here reads it.
 */
export const RETIRED_RELAY_URL = "wss://relay.supaterm.com";

export const DEFAULT_IROH_RELAY_URLS: IrohRelayUrls = [
  "https://iroh.supaterm.com/",
  "https://iroh-us.supaterm.com/",
  "https://iroh-sg.supaterm.com/",
];
export const MAX_IROH_RELAY_URLS = 8;
/** Eight relays of this length still fit one pairing record. `native/iroh` pins that in its rendezvous test. */
export const MAX_IROH_RELAY_URL_LENGTH = 80;
export const DEFAULT_IROH_LOOKUP_URL = "https://pkarr.supaterm.com/pkarr";
export const MAX_IROH_LOOKUP_URL_LENGTH = 512;

export function normalizeIrohLookupUrl(input: string): string | null {
  if (!/^https?:\/\//i.test(input) || /[\s?#\\]/.test(input)) return null;
  try {
    const url = new URL(input);
    if (url.username || url.password) return null;
    const normalized = url.href.replace(/\/+$/, "");
    return normalized.length <= MAX_IROH_LOOKUP_URL_LENGTH ? normalized : null;
  } catch {
    return null;
  }
}

export const IrohLookupUrlSetting = Schema.String.check(
  Schema.makeFilter((value: string) => value === "" || normalizeIrohLookupUrl(value) !== null, {
    expected:
      "an HTTP or HTTPS lookup URL without credentials, query, or fragment, or an empty string",
  }),
);

/** A host whose relays are all Supaterm's publishes its home relay to the lookup service, so clients dial it by ID. */
export function publishesIrohHomeRelay(relayUrls: IrohRelayUrls): boolean {
  return relayUrls.every((url) => DEFAULT_IROH_RELAY_URLS.includes(url));
}

/** The relay joins its paths onto this URL, so a path always ends in a slash. */
export function normalizeIrohRelayUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  if (url.search || url.hash) return null;
  const normalized = `${url.origin}${url.pathname.replace(/\/+$/, "")}/`;
  return normalized.length > MAX_IROH_RELAY_URL_LENGTH ? null : normalized;
}

export const IrohRelayUrl = Schema.String.check(
  Schema.makeFilter((value: string) => normalizeIrohRelayUrl(value) === value, {
    expected: `an http: or https: relay URL of at most ${MAX_IROH_RELAY_URL_LENGTH} characters ending in a slash, without credentials, query, or fragment`,
  }),
);

export const IrohRelayUrls = Schema.NonEmptyArray(IrohRelayUrl).check(
  Schema.isMaxLength(MAX_IROH_RELAY_URLS),
);
export type IrohRelayUrls = typeof IrohRelayUrls.Type;

/** Null unless every entry is a relay URL. Repeats collapse before the count is checked. */
export function normalizeIrohRelayUrls(inputs: ReadonlyArray<string>): IrohRelayUrls | null {
  const urls = new Set<string>();
  for (const input of inputs) {
    const url = normalizeIrohRelayUrl(input);
    if (url === null) return null;
    urls.add(url);
  }
  const [first, ...rest] = urls;
  return first === undefined || urls.size > MAX_IROH_RELAY_URLS ? null : [first, ...rest];
}

export const MAX_IROH_DIRECT_ADDRS = 16;

/** Socket addresses a host can be reached at directly, such as `192.168.1.20:3773`. */
export const IrohDirectAddrs = Schema.Array(Schema.String.check(Schema.isMaxLength(64))).check(
  Schema.isMaxLength(MAX_IROH_DIRECT_ADDRS),
);

export const IrohRoute = Schema.Struct({
  relayUrls: IrohRelayUrls,
  directAddrs: Schema.optionalKey(IrohDirectAddrs),
  /** The relay the host was last at home on, so a dial need not wait for a lookup. */
  homeRelayUrl: Schema.optionalKey(IrohRelayUrl),
});
export type IrohRoute = typeof IrohRoute.Type;

export const IrohJoinFailure = Schema.Literals([
  "invalid-words",
  "not-found",
  "used",
  "closed",
  "mismatch",
  "unreachable",
  "cancelled",
]);
export type IrohJoinFailure = typeof IrohJoinFailure.Type;

/** The relays a host uses: the ones its settings name, or Supaterm's. Null when one is not a relay URL. */
export function effectiveIrohRelayUrls(settings: {
  readonly irohRelayUrls: ReadonlyArray<string>;
}): IrohRelayUrls | null {
  return settings.irohRelayUrls.length === 0
    ? DEFAULT_IROH_RELAY_URLS
    : normalizeIrohRelayUrls(settings.irohRelayUrls);
}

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
  irohRelayUrls: ForwardCompatibleOptional(IrohRelayUrls),
});
export type RelayHostStatus = typeof RelayHostStatus.Type;

export const RelayConnectionInfo = Schema.Struct({
  relayEndpoint: Schema.String,
  relayUrl: Schema.optionalKey(Schema.String),
  irohRelayUrls: ForwardCompatibleOptional(IrohRelayUrls),
});
export type RelayConnectionInfo = typeof RelayConnectionInfo.Type;

type RelayAdvertisementFields = Partial<RelayConnectionInfo>;

export function relayAdvertisementFrom({
  relayEndpoint,
  relayUrl,
  irohRelayUrls,
}: RelayAdvertisementFields): RelayConnectionInfo | null {
  return relayEndpoint === undefined
    ? null
    : {
        relayEndpoint,
        ...(relayUrl === undefined ? {} : { relayUrl }),
        ...(irohRelayUrls === undefined ? {} : { irohRelayUrls }),
      };
}

export function withRelayAdvertisement<T extends RelayAdvertisementFields>(
  value: T,
  advertisement: RelayConnectionInfo | null,
) {
  const { relayEndpoint: _endpoint, relayUrl: _url, irohRelayUrls: _iroh, ...rest } = value;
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

/** Words a host shows so a new device can find it and pair without a link. */
export const RelayPairingWords = Schema.Struct({
  /** The pairing link the words unlock. Revoking it ends the words too. */
  id: Schema.String,
  words: Schema.String,
  pairingUrl: Schema.optionalKey(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  /** The subject the device that proves the words signs in as, as a pairing link reports it. */
  subject: Schema.optionalKey(Schema.String),
});
export type RelayPairingWords = typeof RelayPairingWords.Type;

export const RelayCompanionRequest = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(64)),
  action: Schema.Literals(["open", "close"]),
  watchVia: Schema.optionalKey(Schema.Boolean),
  address: Schema.String.check(Schema.isMaxLength(256)),
  iroh: Schema.optionalKey(IrohRoute),
});

export const RelayCompanionPath = Schema.Struct({
  recordUpdated: Schema.optionalKey(Schema.Literal(true)),
  id: Schema.String,
  address: Schema.String,
  via: Schema.NullOr(Schema.Literals(["relay", "direct"])),
  peerIp: Schema.optionalKey(Schema.String),
});

export const RelayCompanionReply = Schema.Union([
  RelayCompanionPath,
  Schema.Struct({
    id: Schema.String,
    origin: Schema.optionalKey(Schema.String),
    error: Schema.optionalKey(Schema.String),
  }),
]);
