// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM uses the native cipher and authentication tag APIs.
import * as NodeCrypto from "node:crypto";
import { pushGateways, type pushKeys } from "@supaterm/shared/mobilePush";

export type Alert =
  | { readonly kind: "test" }
  | {
      readonly kind: "completed" | "failed" | "approval" | "user_input";
      readonly project: string;
      readonly thread: string;
      readonly threadId: string;
      readonly model: string;
    };

export function sealAlert(keys: ReturnType<typeof pushKeys>, alert: Alert, expiresAt: number) {
  const eventId = NodeCrypto.randomBytes(32).toString("base64url");
  const nonce = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", keys.key, nonce);
  cipher.setAAD(Buffer.from("supaterm-push-v1:" + eventId));
  const json = Buffer.from(JSON.stringify({ ...alert, expiresAt, version: 1 }));
  if (json.length > 2048) throw new Error("Push payload is too large");
  const plaintext = Buffer.alloc(2048, 32);
  json.copy(plaintext);
  const ciphertext = Buffer.concat([
    keys.keyId,
    nonce,
    cipher.update(plaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
  return { eventId, expiresAt, ciphertext };
}

export async function postAlert(
  fetch: typeof globalThis.fetch,
  target: { gateway: keyof typeof pushGateways; installation: string },
  sender: string,
  envelope: ReturnType<typeof sealAlert>,
  signal: AbortSignal,
) {
  const response = await fetch(pushGateways[target.gateway] + "/v1/send", {
    method: "POST",
    headers: { Authorization: "Bearer " + sender, "Content-Type": "application/json" },
    body: JSON.stringify({ installation: target.installation, ...envelope }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    redirect: "error",
  });
  await response.body?.cancel();
  return response.status;
}
