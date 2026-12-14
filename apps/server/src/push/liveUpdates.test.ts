import { assert, it } from "@effect/vitest";
import type { LiveRow } from "./delivery.ts";
import { type LiveDelivery, planLive } from "./liveUpdates.ts";

it("sends a new request at once but spaces routine changes and confirms an empty card", () => {
  const row = (status: LiveRow["status"]) => ({
    threadId: "first",
    project: "App",
    thread: "First",
    status,
    at: 0,
  });
  const card = (status: LiveRow["status"], thread = "First") => ({
    kind: "update" as const,
    ...row(status),
    thread,
    model: "model",
    run: "run",
    working: Number(status === "working"),
    waiting: Number(status === "approval"),
    others: [],
  });
  const accepted = (snapshot: ReturnType<typeof card>, ids: string[] = []): LiveDelivery => ({
    _tag: "Accepted",
    accepted: { snapshot, identities: new Set(ids) },
    sentAt: 0,
  });
  const none = new Set<string>();
  const ask = new Set(["wait|first|request"]);
  assert.deepStrictEqual(planLive(undefined, card("working"), none, undefined, 0), {
    _tag: "Send",
    urgent: false,
  });
  assert.deepStrictEqual(planLive(accepted(card("working")), card("working"), none, undefined, 1), {
    _tag: "Wait",
    until: 300_000,
  });
  assert.deepStrictEqual(planLive(accepted(card("working")), card("approval"), ask, undefined, 1), {
    _tag: "Send",
    urgent: true,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("approval"), [...ask]), card("approval"), ask, undefined, 1)._tag,
    "Wait",
  );
  assert.deepStrictEqual(planLive(accepted(card("working")), card("failed"), none, undefined, 1), {
    _tag: "Wait",
    until: 5_000,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("working")), card("working", "Renamed"), none, undefined, 6_000),
    { _tag: "Wait", until: 15_000 },
  );
  const backoff: LiveDelivery = {
    _tag: "Backoff",
    accepted: null,
    attempted: card("working"),
    retryAt: 60_000,
    delay: 60_000,
    sentAt: 0,
  };
  assert.deepStrictEqual(planLive(backoff, card("working"), none, undefined, 1), {
    _tag: "Wait",
    until: 60_000,
  });
  assert.deepStrictEqual(planLive(backoff, card("approval"), ask, undefined, 1), {
    _tag: "Send",
    urgent: true,
  });
  const urgentRetry: LiveDelivery = { ...backoff, attempted: card("approval"), retryAt: 10_000 };
  assert.deepStrictEqual(planLive(urgentRetry, card("approval"), ask, undefined, 10_000), {
    _tag: "Send",
    urgent: true,
  });
  const limited: LiveDelivery = {
    _tag: "RateLimited",
    accepted: null,
    retryAt: 30_000,
    delay: 30_000,
    sentAt: 0,
  };
  assert.deepStrictEqual(planLive(limited, card("approval"), ask, undefined, 1), {
    _tag: "Wait",
    until: 30_000,
  });
  assert.deepStrictEqual(
    planLive(accepted(card("working")), { kind: "end" }, none, 10_000, 12_000),
    {
      _tag: "Wait",
      until: 15_000,
    },
  );
  assert.deepStrictEqual(
    planLive(accepted(card("working")), { kind: "end" }, none, 10_000, 15_000),
    {
      _tag: "Send",
      urgent: false,
    },
  );
});
