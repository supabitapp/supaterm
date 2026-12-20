import { assert, it } from "@effect/vitest";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import { sealActivity } from "./delivery.ts";
import { decrypt, openGroupedActivity } from "./testing/crypto.ts";

it("bounds multi-thread activity without truncating the primary request or expiring active work early", async () => {
  const keys = pushKeys(
    new Uint8Array(32).fill(1),
    pushPublicKey(new Uint8Array(32).fill(2)),
    "ab".repeat(32),
  );
  const channel = "b".repeat(43);
  const title = "🔒".repeat(80);
  const row = {
    threadId: "first",
    project: title,
    thread: title,
    status: "approval",
    at: 1000,
  } as const;
  const snapshot = {
    ...row,
    kind: "update",
    working: 1,
    waiting: 1,
    model: "model",
    run: "run",
    resultUntil: 61_000,
    others: Array.from({ length: 4 }, (_, index) => ({
      ...row,
      threadId: String(index),
      status: "completed" as const,
    })),
  } as const;
  const message = sealActivity(keys, snapshot, channel, 1000);
  const decoded = await decrypt(keys, message, channel);
  assert.strictEqual(decoded.thread, title);
  assert.deepStrictEqual(decoded.others, snapshot.others.slice(0, 1));
  assert.strictEqual(decoded.expiresAt, 601);
  const grouped = sealActivity(
    keys,
    { ...snapshot, completed: 9, failed: 0 },
    channel,
    1000,
    "grouped-v2",
  );
  assert.strictEqual(grouped.ciphertext.length, 678);
  const activity = await openGroupedActivity(keys, channel, grouped);
  assert.strictEqual(activity.rows.length, 5);
  assert.deepStrictEqual(activity.rows[0], ["first", title, "🔒".repeat(40), "approval"]);
  assert.strictEqual(activity.waiting, 1);
  assert.strictEqual(activity.completed, 9);
  const final = sealActivity(
    keys,
    { ...snapshot, status: "failed", working: 0, waiting: 0 },
    channel,
    1000,
  );
  assert.strictEqual(final.expiresAt, 76);
});
