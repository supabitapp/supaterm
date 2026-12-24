// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM uses the native cipher and authentication tag APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import { type ActivityStatus, compactActivityRow } from "@supaterm/shared/mobileActivity";
import { MobilePushError } from "@supaterm/contracts/rpc";
import { batchedPushRevision, pushGateways, type pushKeys } from "@supaterm/shared/mobilePush";
import * as Effect from "effect/Effect";

export type AlertKind = "completed" | "failed" | "approval" | "user_input";
export interface AlertItem {
  readonly kind: AlertKind;
  readonly occurredAt: number;
  readonly project: string;
  readonly thread: string;
  readonly threadId: string;
  readonly model: string;
  readonly run?: string;
}
export type Alert =
  | { readonly kind: "test" }
  | AlertItem
  | { readonly kind: "batch"; readonly items: ReadonlyArray<AlertItem> };

export type LiveRow = {
  thread: string;
  threadId: string;
  project: string;
  status: ActivityStatus;
  at: number;
  run?: string;
};

export type LiveSnapshot =
  | { kind: "end" }
  | (LiveRow & {
      kind: "update";
      working: number;
      waiting: number;
      completed?: number;
      failed?: number;
      model: string;
      run: string;
      others: readonly LiveRow[];
      resultUntil?: number;
    });

/** Names read alerts by event id. Never send it as an alert: iOS would show it. */
interface ClearMessage {
  readonly kind: "clear";
  readonly events: ReadonlyArray<string>;
}

const activitySize = 464;
const alertSize = 2048;

function serialize(content: object, expiresAt: number) {
  return Buffer.from(JSON.stringify({ ...content, expiresAt, version: 1 }));
}

const clip = (value: string, size: number) =>
  Array.from(value.slice(0, size * 2))
    .slice(0, size)
    .join("");

function serializeAlert(alert: Alert | ClearMessage, expiresAt: number) {
  if (alert.kind !== "batch") return serialize(alert, expiresAt);
  const [top] = alert.items;
  for (const [count, size] of [
    [4, 128],
    [4, 64],
    [4, 32],
    [3, 24],
    [2, 16],
  ] as const) {
    const items = alert.items.slice(0, count);
    const bytes = serialize(
      {
        kind: "batch",
        occurredAt: Math.max(...alert.items.map((item) => item.occurredAt)),
        count: alert.items.length,
        threadId: top?.threadId,
        thread: clip(top?.thread ?? "", size),
        project: clip(top?.project ?? "", size),
        items: items.map((item) => [item.kind, item.threadId, clip(item.thread, size)]),
      },
      expiresAt,
    );
    if (bytes.length <= alertSize) return bytes;
  }
  throw new Error("Batch alert is too large");
}

export function sealAlert(
  keys: ReturnType<typeof pushKeys>,
  alert: Alert | ClearMessage,
  expiresAt: number,
) {
  return seal(keys, serializeAlert(alert, expiresAt), expiresAt, "supaterm-push-v1:", alertSize);
}

const attentionLifetime = 86_400;

export function sealActivity(
  keys: ReturnType<typeof pushKeys>,
  snapshot: LiveSnapshot,
  channel: string,
  revision: number,
  activityFormat?: "grouped-v2",
  clientRevision = 1,
) {
  const now = Math.floor(revision / 1000);
  const current = clientRevision >= batchedPushRevision;
  const attention = current && snapshot.kind === "update" && snapshot.waiting > 0;
  const expiresAt = attention
    ? now + attentionLifetime
    : snapshot.kind === "update" && !snapshot.working && !snapshot.waiting && snapshot.resultUntil
      ? Math.ceil(snapshot.resultUntil / 1000) + 15
      : now + 600;
  const shown = current ? snapshot : legacySnapshot(snapshot);
  const envelope =
    activityFormat === "grouped-v2"
      ? sealGroupedActivity(keys, shown, channel, expiresAt, current ? now : undefined)
      : sealDeviceActivity(keys, shown, channel, revision, expiresAt);
  return {
    ...envelope,
    expiresAt: Math.min(now + 180, expiresAt),
    channel,
    phase: snapshot.kind,
    ...(attention ? { attention } : {}),
  };
}

function legacySnapshot(snapshot: LiveSnapshot): LiveSnapshot {
  if (snapshot.kind === "end") return snapshot;
  const legacy = (row: LiveRow) => ({
    ...row,
    status: row.status === "starting" ? ("working" as const) : row.status,
  });
  return { ...snapshot, ...legacy(snapshot), others: snapshot.others.map(legacy) };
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
  at?: number,
) {
  const purpose = "supaterm-live-v2";
  const key = new Uint8Array(NodeCrypto.hkdfSync("sha256", keys.key, channel, purpose, 32));
  const bytes =
    snapshot.kind === "end"
      ? NodeZlib.deflateRawSync(serialize(snapshot, expiresAt))
      : compactActivity(snapshot, expiresAt, at);
  return seal({ ...keys, key }, bytes, expiresAt, purpose + ":" + channel + ":", activitySize);
}

function compactActivity(
  snapshot: Extract<LiveSnapshot, { kind: "update" }>,
  expiresAt: number,
  at?: number,
) {
  const { kind, working, waiting, completed, failed } = snapshot;
  const entries = [snapshot, ...snapshot.others];
  const encode = (rows: Array<Array<string | number>>) =>
    NodeZlib.deflateRawSync(
      serialize(
        { kind, working, waiting, completed, failed, rows, ...(at === undefined ? {} : { at }) },
        expiresAt,
      ),
    );
  const compact = (limit: number) => entries.map((row) => compactActivityRow(row, at, limit));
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

async function postPush(
  fetch: typeof globalThis.fetch,
  path: "send" | "live" | "clear",
  target: { gateway: keyof typeof pushGateways; installation: string },
  sender: string,
  envelope: ReturnType<typeof sealAlert> & { urgent?: boolean },
  signal: AbortSignal,
) {
  const response = await fetch(`${pushGateways[target.gateway]}/v1/${path}`, {
    method: "POST",
    headers: { Authorization: "Bearer " + sender, "Content-Type": "application/json" },
    body: JSON.stringify({ installation: target.installation, ...envelope }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    redirect: "error",
  });
  await response.body?.cancel();
  const retryAfter = Number(response.headers.get("retry-after"));
  return {
    status: response.status,
    ...(retryAfter > 0 && retryAfter <= 300 ? { retryAfter: retryAfter * 1000 } : {}),
  };
}

/** Posts to a phone's gateway; one that cannot be reached counts as a 503. */
export const makePostPush =
  (fetch: typeof globalThis.fetch) =>
  (
    path: Parameters<typeof postPush>[1],
    target: Parameters<typeof postPush>[2],
    sender: string,
    envelope: Parameters<typeof postPush>[4],
  ): Effect.Effect<Awaited<ReturnType<typeof postPush>>> =>
    Effect.tryPromise({
      try: (signal) => postPush(fetch, path, target, sender, envelope, signal),
      catch: () => new MobilePushError({ reason: "delivery_failed" }),
    }).pipe(Effect.orElseSucceed(() => ({ status: 503 })));
