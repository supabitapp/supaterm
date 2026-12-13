// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM uses the native cipher and authentication tag APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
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

const activitySize = 464;
const alertSize = 2048;

function serialize(content: object, expiresAt: number) {
  return Buffer.from(JSON.stringify({ ...content, expiresAt, version: 1 }));
}

export function sealAlert(keys: ReturnType<typeof pushKeys>, alert: Alert, expiresAt: number) {
  return seal(keys, serialize(alert, expiresAt), expiresAt, "supaterm-push-v1:", alertSize);
}

export function sealActivity(
  keys: ReturnType<typeof pushKeys>,
  snapshot: LiveSnapshot,
  channel: string,
  revision: number,
  activityFormat?: "grouped-v2",
) {
  const now = Math.floor(revision / 1000);
  const expiresAt =
    snapshot.kind === "update" && !snapshot.working && !snapshot.waiting && snapshot.resultUntil
      ? Math.ceil(snapshot.resultUntil / 1000) + 15
      : now + 600;
  const envelope =
    activityFormat === "grouped-v2"
      ? sealGroupedActivity(keys, snapshot, channel, expiresAt)
      : sealDeviceActivity(keys, snapshot, channel, revision, expiresAt);
  return { ...envelope, expiresAt: Math.min(now + 180, expiresAt), channel, phase: snapshot.kind };
}

function sealDeviceActivity(
  keys: ReturnType<typeof pushKeys>,
  snapshot: LiveSnapshot,
  channel: string,
  revision: number,
  expiresAt: number,
) {
  const content = { ...snapshot, revision };
  let bytes = serialize(content, expiresAt);
  while (bytes.length > alertSize && content.kind === "update" && content.others.length) {
    content.others = content.others.slice(0, -1);
    bytes = serialize(content, expiresAt);
  }
  return seal(keys, bytes, expiresAt, "supaterm-live-v1:" + channel + ":", alertSize);
}

function sealGroupedActivity(
  keys: ReturnType<typeof pushKeys>,
  snapshot: LiveSnapshot,
  channel: string,
  expiresAt: number,
) {
  const purpose = "supaterm-live-v2";
  const key = new Uint8Array(NodeCrypto.hkdfSync("sha256", keys.key, channel, purpose, 32));
  const bytes =
    snapshot.kind === "end"
      ? NodeZlib.deflateRawSync(serialize(snapshot, expiresAt))
      : compactActivity(snapshot, expiresAt);
  return seal({ ...keys, key }, bytes, expiresAt, purpose + ":" + channel + ":", activitySize);
}

function compactActivity(snapshot: Extract<LiveSnapshot, { kind: "update" }>, expiresAt: number) {
  const { kind, working, waiting } = snapshot;
  const entries = [snapshot, ...snapshot.others];
  const encode = (rows: string[][]) =>
    NodeZlib.deflateRawSync(serialize({ kind, working, waiting, rows }, expiresAt));
  const compact = (limit: number) =>
    entries.map((row) => [
      row.threadId,
      Array.from(row.thread).slice(0, limit).join(""),
      Array.from(row.project)
        .slice(0, Math.ceil(limit / 2))
        .join(""),
      row.status,
    ]);
  for (const limit of [80, 48, 32, 24, 16, 12, 10]) {
    const bytes = encode(compact(limit));
    if (bytes.length <= activitySize) return bytes;
  }
  const rows = compact(8);
  while (rows.length) {
    const bytes = encode(rows);
    if (bytes.length <= activitySize) return bytes;
    rows.pop();
  }
  throw new Error("Activity row is too large");
}

function seal(
  keys: ReturnType<typeof pushKeys>,
  bytes: Buffer,
  expiresAt: number,
  purpose: string,
  size: number,
) {
  const eventId = NodeCrypto.randomBytes(32).toString("base64url");
  const nonce = NodeCrypto.randomBytes(12);
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", keys.key, nonce);
  cipher.setAAD(Buffer.from(purpose + eventId));
  if (bytes.length > size) throw new Error("Push payload is too large");
  const plaintext = Buffer.alloc(size, 32);
  bytes.copy(plaintext);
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
