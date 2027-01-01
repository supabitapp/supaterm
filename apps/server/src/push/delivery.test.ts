import { assert, it } from "@effect/vitest";
import { pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import { type AlertItem, sealActivity, sealCompletion } from "./delivery.ts";
import { decrypt, openCompletion, openGroupedActivity } from "./testing/crypto.ts";
import { channel, keys, messages, readSamples } from "./testing/messages.ts";

const openers = {
  alert: (message) => decrypt(keys, message),
  clear: (message) => decrypt(keys, message),
  completion: (message) => openCompletion(keys, message),
  iosCard: (message) => openGroupedActivity(keys, channel, message),
  androidCard: (message) => decrypt(keys, message, channel),
} satisfies Record<
  (typeof messages)[number]["opens"],
  (message: { eventId: string; ciphertext: string }) => Promise<unknown>
>;

// The Swift and Kotlin tests open the same samples, so a host that drifts from them breaks phones.
it("still seals every message that released phones read", async () => {
  const samples = readSamples();
  assert.strictEqual(samples.key, Buffer.from(keys.key).toString("base64url"));
  assert.strictEqual(samples.channel, channel);
  assert.deepStrictEqual(
    samples.messages.map(({ name, since, opens }) => [name, since, opens]),
    messages.map(({ name, since, opens }) => [name, since, opens]),
  );
  for (const [index, { name, opens, seal }] of messages.entries()) {
    const sent = seal();
    const sample = samples.messages[index]!;
    assert.strictEqual(sent.ciphertext.length, sample.ciphertext.length, name);
    assert.deepStrictEqual(await openers[opens](sent), await openers[opens](sample), name);
  }
});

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

it("seals only finished turns that stay readable in a compact push", async () => {
  const keys = pushKeys(
    new Uint8Array(32).fill(1),
    pushPublicKey(new Uint8Array(32).fill(2)),
    "ab".repeat(32),
  );
  const finished = (index: number): AlertItem => ({
    kind: "completed",
    occurredAt: 1_767_225_600_000 + index,
    threadId: `${index}`.repeat(36),
    thread: "🔒".repeat(128),
    project: '"'.repeat(80),
    model: "m".repeat(64),
    run: "r".repeat(58),
  });
  const expiresAt = 1_767_225_780;
  const single = sealCompletion(keys, finished(1), expiresAt)!;
  assert.strictEqual(single.ciphertext.length, 678);
  const alert = await openCompletion(keys, single);
  assert.deepStrictEqual(
    [alert.version, alert.kind, alert.threadId, alert.run, alert.expiresAt],
    [1, "completed", "1".repeat(36), "r".repeat(58), expiresAt],
  );
  assert.match(alert.thread, /^(🔒){16,}$/u);

  const items = [1, 2, 3, 4, 5].map(finished);
  const batch = await openCompletion(
    keys,
    sealCompletion(keys, { kind: "batch", items }, expiresAt)!,
  );
  assert.deepStrictEqual(
    [batch.version, batch.kind, batch.count, batch.threadId, batch.occurredAt],
    [1, "batch", 5, "1".repeat(36), items[4]!.occurredAt],
  );
  assert.isAtLeast(batch.items.length, 2);
  assert.deepStrictEqual(batch.items[1].slice(0, 2), ["completed", "2".repeat(36)]);

  const failed = { ...finished(6), kind: "failed" } as const;
  const long = { ...finished(7), threadId: "t".repeat(282), run: "r".repeat(162) };
  for (const full of [
    { kind: "test" } as const,
    failed,
    long,
    { kind: "batch", items: [finished(1), failed] } as const,
  ])
    assert.isUndefined(sealCompletion(keys, full, expiresAt));
});
