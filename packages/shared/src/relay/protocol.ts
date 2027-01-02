import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import * as Schema from "effect/Schema";

import { readPlainHttpUrl } from "../url.ts";

export const RELAY_COMPANION_META_NAME = "supaterm-relay-companion";
export const RELAY_COMPANION_REQUEST_LIMIT = 64;
export const RELAY_ERROR_HEADER = "x-supaterm-relay-error";
export const RelayTunnelFailure = Schema.Literals(["host-offline", "relay-unreachable"]);
export type RelayTunnelFailure = typeof RelayTunnelFailure.Type;
const suffix = ".relay.supaterm.alt";
export const encodeBase64 = (data: Uint8Array): string => {
  let value = "";
  for (let i = 0; i < data.length; i += 8192) {
    value += String.fromCharCode(...data.subarray(i, i + 8192));
  }
  return btoa(value).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const decodeBase64 = (value: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error("Invalid relay encoding");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
};
export const relayPublicKey = (secret: Uint8Array) => ed25519.getPublicKey(secret);
export const relayEndpointId = (publicKey: Uint8Array) => bytesToHex(sha256(publicKey));
export const relayHttpBaseUrl = (publicKey: Uint8Array) => {
  const hex = bytesToHex(publicKey);
  return `https://${hex.slice(0, 32)}.${hex.slice(32)}${suffix}/`;
};
export const parseRelayAddress = (input: string): Uint8Array | null => {
  if (readPlainHttpUrl(input)?.hostname.endsWith(suffix) === false) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (!url.hostname.endsWith(suffix)) return null;
  if (!["https:", "wss:"].includes(url.protocol) || url.port || url.username || url.password) {
    throw new Error("Invalid relay address");
  }
  const key = url.hostname.slice(0, -suffix.length);
  if (!/^[0-9a-f]{32}\.[0-9a-f]{32}$/.test(key)) throw new Error("Invalid relay identity");
  return hexToBytes(key.replace(".", ""));
};
export const canonicalRelayAddress = (input: string): string | null => {
  const publicKey = parseRelayAddress(input);
  return publicKey === null ? null : new URL(relayHttpBaseUrl(publicKey)).origin;
};
/** The relay address `url` names, or null for any other address, a malformed relay one included. */
export const relayAddressOf = (url: string) => {
  try {
    return canonicalRelayAddress(url);
  } catch {
    return null;
  }
};
export const isRelayAddress = (address: string) => relayAddressOf(address) !== null;
