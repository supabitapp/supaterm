import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

export interface FakeHelper<Command> {
  readonly env: Record<string, unknown> | undefined;
  readonly stdout: Queue.Queue<Uint8Array>;
  readonly commands: Queue.Queue<Command>;
  readonly exit: Deferred.Deferred<number>;
  readonly killed: Deferred.Deferred<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const emit = <Command, Event>(helper: FakeHelper<Command>, event: Event) =>
  Queue.offer(helper.stdout, encoder.encode(`${JSON.stringify(event)}\n`));

/** A spawner whose processes speak JSON lines: commands arrive on a queue and events are emitted by the test. */
export const makeFakeHelperSpawner = Effect.fnUntraced(function* <Command>() {
  const spawned = yield* Queue.unbounded<FakeHelper<Command>>();
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const helper: FakeHelper<Command> = {
        env: (
          command as unknown as { readonly options: { readonly env?: Record<string, unknown> } }
        ).options.env,
        stdout: yield* Queue.unbounded<Uint8Array>(),
        commands: yield* Queue.unbounded<Command>(),
        exit: yield* Deferred.make<number>(),
        killed: yield* Deferred.make<void>(),
      };
      yield* Queue.offer(spawned, helper);
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        stdout: Stream.fromQueue(helper.stdout),
        stderr: Stream.empty,
        all: Stream.empty,
        exitCode: Deferred.await(helper.exit).pipe(Effect.map(ChildProcessSpawner.ExitCode)),
        exitStatus: Deferred.await(helper.exit).pipe(
          Effect.map((code) => ({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) })),
        ),
        isRunning: Effect.succeed(true),
        kill: () => Deferred.succeed(helper.killed, undefined).pipe(Effect.asVoid),
        stdin: Sink.forEach((chunk: Uint8Array) =>
          Queue.offer(helper.commands, JSON.parse(decoder.decode(chunk)) as Command),
        ),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  return { spawned, spawner };
});
