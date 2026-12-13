// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM uses the native cipher and authentication tag APIs.
import * as NodeCrypto from "node:crypto";
import { pushGateways, type pushKeys } from "@supaterm/shared/mobilePush";

export type Alert =
  | { readonly kind: "test" }
  | {
      readonly kind: "completed" | "failed" | "approval" | "user_input";
      readonly occurredAt: number;
      readonly project: string;
      readonly thread: string;
      readonly threadId: string;
      readonly model: string;
    };

export type LiveRow = {
  thread: string;
  threadId: string;
  project: string;
  status: "working" | "approval" | "user_input" | "completed" | "failed";
};

export type LiveSnapshot =
  | { kind: "end" }
  | (LiveRow & {
      kind: "update";
      working: number;
      waiting: number;
      model: string;
      run: string;
      others: readonly LiveRow[];
      resultUntil?: number;
    });
export function sealAlert(keys: ReturnType<typeof pushKeys>, alert: Alert, expiresAt: number) {
  return seal(keys, alert, expiresAt, "supaterm-push-v1:");
}
export function sealActivity(
  keys: ReturnType<typeof pushKeys>,
  snapshot: LiveSnapshot,
  channel: string,
  revision: number,
  keyDerivation?: "hkdf-sha256",
) {
  const now = Math.floor(revision / 1000);
  const expiresAt =
    snapshot.kind === "update" && !snapshot.working && !snapshot.waiting && snapshot.resultUntil
      ? Math.ceil(snapshot.resultUntil / 1000) + 15
      : now + 600;
  const purpose = keyDerivation ? "supaterm-live-v2" : "supaterm-live-v1";
  const key = keyDerivation
    ? new Uint8Array(NodeCrypto.hkdfSync("sha256", keys.key, channel, purpose, 32))
    : keys.key;
  const envelope = seal(
    { ...keys, key },
    keyDerivation ? compactActivity(snapshot, expiresAt) : { ...snapshot, revision },
    expiresAt,
    purpose + ":" + channel + ":",
    keyDerivation ? activitySize : 2048,
  );
  return { ...envelope, expiresAt: Math.min(now + 180, expiresAt), channel, phase: snapshot.kind };
}
const activitySize = 464;

function compactActivity(snapshot: LiveSnapshot, expiresAt: number) {
  if (snapshot.kind === "end") return snapshot;
  const rows = [snapshot, ...snapshot.others];
  const { kind, working, waiting } = snapshot;
  for (const limit of [80, 48, 32, 24, 16, 12, 8]) {
    const content = {
      kind,
      working,
      waiting,
      rows: rows.map((row) => [
        row.threadId,
        Array.from(row.thread).slice(0, limit).join(""),
        Array.from(row.project)
          .slice(0, Math.ceil(limit / 2))
          .join(""),
        row.status,
      ]),
    };
    while (content.rows.length) {
      if (Buffer.byteLength(JSON.stringify({ ...content, expiresAt, version: 1 })) <= activitySize)
        return content;
      if (limit !== 8) break;
      content.rows.pop();
    }
  }
  throw new Error("Activity row is too large");
}

function seal(
  keys: ReturnType<typeof pushKeys>,
  alert: { revision?: number; others?: readonly LiveRow[]; kind: string },
  expiresAt: number,
  purpose: string,
  size = 2048,
) {
  const eventId = NodeCrypto.randomBytes(32).toString("base64url");
  const nonce = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", keys.key, nonce);
  cipher.setAAD(Buffer.from(purpose + eventId));
  const content = { ...alert, expiresAt, version: 1 };
  let json = Buffer.from(JSON.stringify(content));
  while (json.length > size && content.others?.length) {
    content.others = content.others.slice(0, -1);
    json = Buffer.from(JSON.stringify(content));
  }
  if (json.length > size) throw new Error("Push payload is too large");
  const plaintext = Buffer.alloc(size, 32);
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
  const response = await fetch(
    pushGateways[target.gateway] + ("phase" in envelope ? "/v1/live" : "/v1/send"),
    {
      method: "POST",
      headers: { Authorization: "Bearer " + sender, "Content-Type": "application/json" },
      body: JSON.stringify({ installation: target.installation, ...envelope }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      redirect: "error",
    },
  );
  await response.body?.cancel();
  return response.status;
}
