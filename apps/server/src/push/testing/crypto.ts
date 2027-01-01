import * as NodeZlib from "node:zlib";
import { assert } from "@effect/vitest";
import type { pushKeys } from "@supaterm/shared/mobilePush";

interface Message {
  ciphertext: string;
  eventId: string;
}

export const decrypt = (keys: ReturnType<typeof pushKeys>, message: Message, channel?: string) =>
  open(keys, message, channel ? "supaterm-live-v1:" + channel + ":" : "supaterm-push-v1:", 2092);

export const openCompletion = (keys: ReturnType<typeof pushKeys>, message: Message) =>
  open(keys, message, "supaterm-completion-v1:", 508);

async function open(
  keys: ReturnType<typeof pushKeys>,
  message: Message,
  prefix: string,
  size: number,
) {
  const raw = Buffer.from(message.ciphertext, "base64url");
  assert.strictEqual(raw.length, size);
  assert.deepStrictEqual(new Uint8Array(raw.subarray(0, 16)), keys.keyId);
  const key = await crypto.subtle.importKey("raw", new Uint8Array(keys.key), "AES-GCM", false, [
    "decrypt",
  ]);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: raw.subarray(16, 28),
      additionalData: new TextEncoder().encode(prefix + message.eventId),
    },
    key,
    raw.subarray(28),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

export async function openGroupedActivity(
  keys: ReturnType<typeof pushKeys>,
  channel: string,
  snapshot: { eventId: string; ciphertext: string },
) {
  const live = Buffer.from(snapshot.ciphertext, "base64url");

  const secret = await crypto.subtle.importKey("raw", new Uint8Array(keys.key), "HKDF", false, [
    "deriveKey",
  ]);
  const liveKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(channel),
      info: new TextEncoder().encode("supaterm-live-v2"),
    },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: live.subarray(16, 28),
      additionalData: new TextEncoder().encode(
        "supaterm-live-v2:" + channel + ":" + snapshot.eventId,
      ),
    },
    liveKey,
    live.subarray(28),
  );

  return JSON.parse(NodeZlib.inflateRawSync(new Uint8Array(decrypted)).toString());
}
