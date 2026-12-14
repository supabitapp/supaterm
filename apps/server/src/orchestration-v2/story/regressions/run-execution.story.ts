import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@supaterm/contracts";
import * as Quiescence from "@supaterm/shared/Quiescence";
import * as Effect from "effect/Effect";
import { CodexAppServerRequestError } from "effect-codex-app-server/errors";
import { vi } from "vite-plus/test";

import * as McpAppModelContext from "../../../mcpApps/McpAppModelContext.ts";
import { Provider, Story, Thread } from "../Story.ts";

const errorText = (projection: OrchestrationV2ThreadProjection) =>
  projection.turnItems.flatMap((item) => (item.type === "error" ? [item.failure.message] : []));

describe("Regressions: Run Execution", () => {
  const story = Story.make({ name: "run-execution-regressions" });

  it.effect("Stop during the app context read releases the agent's browser focus", () =>
    Effect.gen(function* () {
      const thread = Thread.ref("stop-during-context");
      using _context = vi
        .spyOn(McpAppModelContext, "forProvider")
        .mockReturnValueOnce(
          Effect.flatMap(Quiescence.Quiescence, (tracker) => tracker.waiting(Effect.never)),
        );
      yield* story(
        Story.when(Thread.create(thread)),
        Story.when(Thread.send(thread, "first")),
        Story.browserFocus(thread, true),
        Story.when(Thread.stop(thread)),
        Story.runs(thread, ["interrupted"]),
        Story.browserFocus(thread, false),
        Story.when(Thread.send(thread, "follow-up")),
        Story.turnStarts(thread, /follow-up$/),
        Story.emit(Provider.turnCompleted(thread)),
        Story.runs(thread, ["interrupted", "completed"]),
        Story.browserFocus(thread, false),
      );
    }),
  );

  it.effect("Stop interrupts an in-flight start and reserves its ordinal on resend", () => {
    const t1 = Thread.ref("stop-during-start");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      Story.call(Provider.startTurn, { threadId: t1, text: "first" }),

      Story.when(Thread.stop(t1)),
      Story.runs(t1, ["interrupted"]),

      Story.when(Thread.send(t1, "second")),
      Story.turnStarts(t1, /second/),
      Story.projection(t1, ({ providerTurns }) => {
        assert.deepEqual(
          providerTurns.map((turn) => turn.ordinal),
          [2],
        );
      }),
    );
  });

  it.effect(
    "keeps Stop when the provider reports completion while the interrupt is in flight",
    () => {
      const t1 = Thread.ref("stop-wins-finalization");
      return story(
        Story.runningTurn(t1, "first"),
        Story.when(Thread.stop(t1)),
        Story.call(Provider.interruptTurn, { threadId: t1 }),
        Story.emit(Provider.noWait(Provider.turnCompleted(t1))),
        Story.succeed(Provider.interruptTurn),
        Story.runs(t1, ["interrupted"]),
      );
    },
  );

  it.effect("a failed first turn keeps its checkpoint and the thread baseline", () => {
    const t1 = Thread.ref("failed-turn-checkpoint");
    return story(
      Story.runningTurn(t1, "first"),
      Story.emit(Provider.turnFailed(t1, { message: "model overloaded" })),
      Story.runs(t1, ["failed"]),
      Story.projection(t1, (p) => {
        const run = p.runs[0]!;
        assert.isNotNull(run.checkpointId);
        assert.deepEqual(
          p.checkpoints.map((checkpoint) => checkpoint.ordinalWithinScope).toSorted(),
          [0, 1],
        );
      }),
    );
  });

  it.effect("records a provider's input rejection at turn start as the run's failure", () => {
    const t1 = Thread.ref("start-rejected");
    const rejection = "goal objective must be at most 4000 characters";
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "set a long goal")),
      Story.call(Provider.startTurn, { threadId: t1 }),
      Story.fail(
        Provider.startTurn,
        Provider.startError(
          new CodexAppServerRequestError({
            code: -32600,
            errorMessage: rejection,
            method: "thread/goal/set",
          }),
        ),
      ),
      Story.runs(t1, ["failed"]),
      Story.projection(t1, (p) => {
        assert.isTrue(errorText(p).some((message) => message.includes(rejection)));
      }),
    );
  });

  it.effect("fails the run and ends its running command when the provider process exits", () => {
    const t1 = Thread.ref("process-exit");
    return story(
      Story.runningTurn(t1, "run the tests"),
      Story.emit(Provider.turnRunning(t1, 100)),
      Story.emit(Provider.noWait(Provider.turnRunning(t1, 125))),
      Story.emit(Provider.commandItem(t1, { id: "cmd:tests", command: "vp test" })),
      Story.emit(Provider.streamFailed(t1, { cause: "provider process exited" })),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.fail(Provider.interruptTurn, Provider.interruptError("provider already exited")),
      Story.runs(t1, ["failed"]),
      Story.projection(t1, (p) => {
        assert.isTrue(
          errorText(p).some((message) =>
            message.includes("provider event stream closed unexpectedly"),
          ),
        );
        assert.notEqual(p.turnItems.find((item) => item.id === "cmd:tests")?.status, "running");
        assert.equal(p.providerTurns[0]?.tokenUsage?.usedTokens, 125);
        assert.equal(p.providerTurns[0]?.status, "running");
      }),
    );
  });

  it.effect("keeps a late reply while a background command outlives the root turn", () => {
    const thread = Thread.ref("late-reply");
    const command = { id: "render", command: "render image" };
    const text = "Done.\n\n![](</tmp/generated-dog.png>)";
    return story(
      Story.runningTurn(thread, "Render an image"),
      Story.emit(Provider.commandItem(thread, command)),
      Story.emit(Provider.turnCompleted(thread)),
      Story.emit(Provider.assistantMessage(thread, text)),
      Story.emit(Provider.commandItem(thread, { ...command, status: "completed" })),
      Story.projection(thread, ({ messages, turnItems }) => {
        const reply = turnItems.find((item) => item.type === "assistant_message");
        assert.equal(reply?.text, text);
        assert.equal(messages.find((message) => message.id === reply?.messageId)?.text, text);
      }),
    );
  });

  it.effect("fails the run when its event stream ends without a terminal", () => {
    const t1 = Thread.ref("stream-eof");
    return story(
      Story.runningTurn(t1, "work"),
      Story.emit(Provider.turnRunning(t1, 100)),
      Story.emit(Provider.noWait(Provider.turnRunning(t1, 125))),
      Story.emit(Provider.streamEnded(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.runs(t1, ["failed"]),
      Story.projection(t1, (p) => {
        assert.equal(p.providerTurns[0]?.tokenUsage?.usedTokens, 125);
        assert.equal(p.providerTurns[0]?.status, "interrupted");
        assert.isTrue(
          p.providerThreads.every((providerThread) => providerThread.status === "idle"),
        );
      }),
    );
  });

  it.effect("cancels an in-flight run on shutdown without recording a provider failure", () => {
    const t1 = Thread.ref("stream-shutdown");
    const recovering = Story.make({
      name: "run-execution-shutdown",
      continueThreadsAfterServerUpdate: false,
    });
    return recovering(
      Story.runningTurn(t1, "work"),
      Story.reconcile("shutdown"),
      Story.runs(t1, ["cancelled"]),
      Story.projection(t1, (p) => assert.deepEqual(errorText(p), [])),
    );
  });

  const streamEnds: ReadonlyArray<{
    readonly name: string;
    readonly raisedBySupaterm: boolean;
    readonly expected: "failed" | "running";
  }> = [
    { name: "a dead provider fails it", raisedBySupaterm: false, expected: "failed" },
    {
      name: "a release Supaterm started leaves it to Stop",
      raisedBySupaterm: true,
      expected: "running",
    },
  ];
  it.effect.each(streamEnds)(
    "a native child that outlived its root when the stream ends: $name",
    ({ raisedBySupaterm, expected }) => {
      const parent = Thread.ref(`outlived-parent-${raisedBySupaterm ? "released" : "dead"}`);
      const child = Thread.ref(`outlived-child-${raisedBySupaterm ? "released" : "dead"}`);
      return story(
        Story.runningTurn(parent, "spawn and finish"),
        Story.emit(Provider.nativeChild(parent, { child, status: "running" })),
        Story.emit(Provider.turnCompleted(parent)),
        Story.emit(
          Provider.streamFailed(parent, { cause: "provider process exited", raisedBySupaterm }),
        ),
        Story.runs(parent, ["completed"]),
        Story.projection(parent, (p) => {
          assert.equal(p.subagents[0]?.status, expected);
        }),
      );
    },
  );

  it.effect(
    "a superseded attempt's late terminal cannot overwrite its replacement or cascade into its children",
    () => {
      const t1 = Thread.ref("stale-attempt");
      const child = Thread.ref("stale-attempt-child");
      let checkpointsBefore = 0;
      return story(
        Story.runningTurn(t1, "first"),
        Story.when(Thread.restart(t1, "replacement")),
        Story.turnInterrupts(t1),
        Story.turnStarts(t1, "replacement"),
        Story.emit(Provider.nativeChild(t1, { child, status: "running" })),
        Story.projection(t1, (p) => {
          checkpointsBefore = p.checkpoints.length;
        }),

        Story.emit(Provider.noWait(Provider.fromPreviousTurn(Provider.turnCompleted(t1)))),
        Story.projection(t1, (p) => {
          assert.equal(p.runs.at(-1)?.status, "running");
          assert.equal(p.subagents[0]?.status, "running");
          assert.equal(p.checkpoints.length, checkpointsBefore);
        }),
        Story.emit(Provider.nativeChild(t1, { child, status: "completed" })),
        Story.emit(Provider.turnCompleted(t1)),
      );
    },
  );

  it.effect("captures a fork's baseline before prompting the provider", () => {
    const forkStory = Story.make({ name: "run-execution-fork-baseline" });
    const parent = Thread.ref("baseline-parent");
    const fork = Thread.ref("baseline-fork");
    return forkStory(
      Story.runningTurn(parent, "explore"),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.fork(parent, fork)),
      Story.when(Thread.send(fork, "try another approach")),
      Story.call(Provider.forkThread, { threadId: fork }),
      Story.succeed(Provider.forkThread),
      Story.turnStarts(fork),
      Story.emit(Provider.turnCompleted(fork)),
      Story.projection(fork, (p) => {
        const baseline = p.checkpoints.find((checkpoint) => checkpoint.ordinalWithinScope === 0);
        assert.equal(baseline?.status, "ready");
      }),
    );
  });

  it.effect(
    "Stop settles a run's native children and a late child completion cannot reopen them",
    () => {
      const parent = Thread.ref("stop-cascade-parent");
      const child = Thread.ref("stop-cascade-child");
      return story(
        Story.runningTurn(parent, "spawn a helper"),
        Story.emit(Provider.nativeChild(parent, { child, status: "running" })),
        Story.when(Thread.stop(parent)),
        Story.turnInterrupts(parent),
        Story.projection(parent, (p) => assert.equal(p.subagents[0]?.status, "interrupted")),
        Story.emit(
          Provider.noWait(
            Provider.nativeChild(parent, {
              child,
              status: "completed",
              result: "should-not-apply",
            }),
          ),
        ),
        Story.projection(parent, (p) => {
          assert.equal(p.subagents[0]?.status, "interrupted");
          assert.isNull(p.subagents[0]?.result ?? null);
        }),
      );
    },
  );
});
