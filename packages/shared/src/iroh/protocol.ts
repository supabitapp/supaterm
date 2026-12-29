import { bytesToHex } from "@noble/hashes/utils.js";
import {
  DEFAULT_IROH_LOOKUP_URL,
  DEFAULT_IROH_RELAY_URLS,
  IrohJoinFailure,
  normalizeIrohLookupUrl,
} from "@supaterm/contracts/relay";
import * as Schema from "effect/Schema";
import { parseRelayAddress, relayEndpointId } from "../relay/protocol.ts";

export const IROH_HELPER_PROTOCOL_VERSION = 1;

export const IrohVia = Schema.Literals(["relay", "direct"]);
export type IrohVia = typeof IrohVia.Type;

export const IrohOfferOutcome = Schema.Literals(["paired", "burned", "expired", "cancelled"]);
export type IrohOfferOutcome = typeof IrohOfferOutcome.Type;

export const IrohEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocol: Schema.Number,
    version: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("ready"), endpointId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("host.ready"), endpointId: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("host.relay"),
    state: Schema.Literals(["connecting", "connected"]),
    url: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("host.addrs"), direct: Schema.Array(Schema.String) }),
  Schema.Struct({
    type: Schema.Literal("host.path"),
    id: Schema.Number,
    via: Schema.NullOr(IrohVia),
  }),
  Schema.Struct({ type: Schema.Literal("host.duplicate") }),
  Schema.Struct({ type: Schema.Literal("host.stopped") }),
  Schema.Struct({ type: Schema.Literal("share.ready"), endpointId: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("share.relay"),
    state: Schema.Literals(["connecting", "connected"]),
  }),
  Schema.Struct({ type: Schema.Literal("dial.ready"), id: Schema.String, origin: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("dial.path"),
    id: Schema.String,
    via: Schema.NullOr(IrohVia),
    peerIp: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("dial.updated"), id: Schema.String }),
  Schema.Struct({ type: Schema.Literal("dial.closed"), id: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("pair.words"),
    id: Schema.String,
    words: Schema.String,
    expiresInMs: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("pair.done"),
    id: Schema.String,
    outcome: IrohOfferOutcome,
  }),
  Schema.Struct({ type: Schema.Literal("pair.joined"), id: Schema.String, payload: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("pair.failed"),
    id: Schema.String,
    reason: IrohJoinFailure,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    id: Schema.optionalKey(Schema.String),
    command: Schema.String,
    message: Schema.String,
  }),
]);
export type IrohEvent = typeof IrohEvent.Type;

export type IrohCommand =
  | {
      readonly type: "start";
      readonly relayUrls: ReadonlyArray<string>;
      readonly lookupUrl?: string;
    }
  | {
      readonly type: "host.start";
      readonly secretKey: string;
      readonly relayUrls: ReadonlyArray<string>;
      readonly ingress: { readonly address: string; readonly secret: string };
      readonly bindPort?: number;
      readonly lookupUrl?: string;
    }
  | { readonly type: "host.stop" }
  | {
      readonly type: "share.start";
      readonly secretKey: string;
      readonly relayUrls: ReadonlyArray<string>;
      readonly ingress: { readonly address: string; readonly secret: string };
      readonly lookupUrl?: string;
    }
  | { readonly type: "share.stop" }
  | {
      readonly type: "dial.open";
      readonly id: string;
      readonly endpointId: string;
      readonly relayUrls: ReadonlyArray<string>;
      readonly directAddrs?: ReadonlyArray<string>;
      readonly byId?: boolean;
      /** Where the host was last at home, which a dial by ID tries while it looks the host up. */
      readonly homeRelayUrl?: string;
      /** A loopback port to listen on when it is free, so the origin survives a restart. */
      readonly port?: number;
    }
  | { readonly type: "dial.close"; readonly id: string }
  | {
      readonly type: "pair.offer";
      readonly id: string;
      readonly payload: string;
      readonly lookupUrl: string;
      readonly ttlMs?: number;
    }
  | {
      readonly type: "pair.join";
      readonly id: string;
      readonly words: string;
      readonly lookupUrl: string;
    }
  | { readonly type: "pair.cancel"; readonly id: string }
  | { readonly type: "network.change" }
  | { readonly type: "stop" };

/** The line the host helper writes before each stream it hands to the server. */
export const IrohIngressPreamble = Schema.Struct({
  secret: Schema.String,
  endpointId: Schema.String,
  connectionId: Schema.optionalKey(Schema.Number),
  via: IrohVia,
  remoteAddress: Schema.optionalKey(Schema.String),
});
export type IrohIngressPreamble = typeof IrohIngressPreamble.Type;

/**
 * A relay address already names its host's endpoint: the address carries the
 * host's public key, and the host runs its endpoint on that same key.
 */
export function irohEndpointIdOfRelayAddress(address: string): string | null {
  try {
    const publicKey = parseRelayAddress(address);
    return publicKey === null ? null : bytesToHex(publicKey);
  } catch {
    return null;
  }
}

/**
 * The loopback port the phone listens on for this host. Asking for the same one
 * keeps a host's local origin, and what the app cached under it, across restarts.
 */
export function relayStableLoopbackPort(address: string): number | undefined {
  try {
    const publicKey = parseRelayAddress(address);
    if (publicKey === null) return undefined;
    return 40000 + (Number.parseInt(relayEndpointId(publicKey).slice(0, 4), 16) % 20000);
  } catch {
    return undefined;
  }
}

const PAIRING_WORDS = /^[a-z]{3,8}(?:[\s-]+[a-z]{3,8}){3}$/i;

export function parsePairingWords(text: string) {
  const separator = text.indexOf("@");
  const entered = (separator < 0 ? text : text.slice(0, separator)).trim();
  if (!PAIRING_WORDS.test(entered)) return null;
  const lookupUrl =
    separator < 0
      ? DEFAULT_IROH_LOOKUP_URL
      : normalizeIrohLookupUrl(text.slice(separator + 1).trim());
  if (lookupUrl === null) return null;
  return { words: entered.toLowerCase().replace(/[\s-]+/g, "-"), lookupUrl };
}

export function formatPairingWords({
  words,
  lookupUrl,
}: {
  readonly words: string;
  readonly lookupUrl: string;
}) {
  return lookupUrl === DEFAULT_IROH_LOOKUP_URL ? words : `${words} @${lookupUrl}`;
}

export function displayPairingWords(text: string) {
  return text.replace(/^[^@]+/, (words) => words.replaceAll("-", " "));
}

export const pairingBootstrapRelays = (lookupUrl: string) =>
  lookupUrl === DEFAULT_IROH_LOOKUP_URL ? DEFAULT_IROH_RELAY_URLS : [];

export const looksLikePairingWords = (text: string): boolean => parsePairingWords(text) !== null;
