import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { decodeBase64, encodeBase64 } from "./relay/protocol.ts";

export const pushGateways = {
  preview: "https://push-staging.supaterm.com",
  production: "https://push.supaterm.com",
};

export const activityResultRetentionMs = 15 * 60_000;

/** Phones at this revision decode batch alerts, starting rows, row times and day-long waits. */
export const batchedPushRevision = 2;

/** Reported by native builds that cannot remove single alerts. Tells hosts whether they want any. */
export const pushClientRevision = 3;

/** Phones at this revision remove the alerts a host names as read. */
export const clearingPushRevision = 4;

/** Phones at this revision can open independently encrypted completions from several hosts. */
export const completionPushRevision = 5;

const utf8 = new TextEncoder();

export function pushTokenHash(token: string) {
  return encodeBase64(sha256(utf8.encode(token)));
}

export function pushPublicKey(secret: Uint8Array) {
  return encodeBase64(x25519.getPublicKey(secret));
}

export function pushKeys(secret: Uint8Array, publicKey: string, installation: string) {
  const shared = x25519.getSharedSecret(secret, decodeBase64(publicKey));
  const keys = hkdf(sha256, shared, utf8.encode(installation), utf8.encode("supaterm-push-v1"), 64);
  const key = keys.slice(0, 32);
  const sender = encodeBase64(keys.slice(32));
  return {
    key,
    keyId: sha256(key).slice(0, 16),
    sender,
    grant: encodeBase64(sha256(utf8.encode("send:" + sender))),
  };
}
