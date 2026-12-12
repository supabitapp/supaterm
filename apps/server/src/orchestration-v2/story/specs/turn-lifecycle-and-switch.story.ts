import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../Story.ts";

describe("Spec: Turn Lifecycle & Runtime Requests", () => {
  const story = Story.make({ name: "turn-lifecycle" });

  it.effect("completes a turn with an approval request round-trip", () => {
    const t1 = Thread.ref("approval-round-trip");
    return story(
      Story.runningTurn(t1, "run tests"),

      Story.emit(Provider.approvalRequest(t1, { id: "req-1" })),
      Story.projection(t1, (p) => {
        assert.equal(p.runtimeRequests.length, 1);
        assert.equal(p.runtimeRequests[0]?.status, "pending");
      }),

      Story.when(Thread.respond(t1, "req-1", { decision: "accept" })),
      Story.call(Provider.respondToRuntimeRequest, { threadId: t1, decision: "accept" }),
      Story.succeed(Provider.respondToRuntimeRequest),

      Story.emit(Provider.assistantMessage(t1, "All tests passed.")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed"]),
      Story.projection(t1, (p) => {
        assert.equal(p.runtimeRequests[0]?.status, "resolved");
        assert.equal(p.messages.find((m) => m.role === "assistant")?.text, "All tests passed.");
      }),
    );
  });

  it.effect("reports an ignored provider event at the emitting step after the turn ends", () =>
    Effect.gen(function* () {
      const thread = Thread.ref("ended-stream");
      const failure = yield* story(
        Story.runningTurn(thread, "finish"),
        Story.emit(Provider.turnCompleted(thread)),
        Story.emit(Provider.backgroundTasks(thread, [{ taskId: "too-late", kind: "command" }])),
        Story.runs(thread, ["completed"]),
      ).pipe(Effect.flip);
      assert.equal(failure.steps.at(-2)?.status, "failed");
      assert.equal(failure.steps.at(-1)?.status, "not-run");
      assert.include(failure.reason, "no matching persisted event");
    }),
  );
});
