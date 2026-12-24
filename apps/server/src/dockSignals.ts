import type { DockSignal, DockSignalEvent } from "@supaterm/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

export class DockSignals extends Context.Service<
  DockSignals,
  {
    /** Plays on every desktop app listening now, and reports how many there are. */
    readonly send: (signal: DockSignal) => Effect.Effect<{ readonly desktops: number }>;
    readonly events: Stream.Stream<DockSignalEvent>;
  }
>()("supaterm/dockSignals") {}

const make = Effect.gen(function* () {
  // A desktop app that falls behind plays the newest signals rather than a backlog.
  const pubsub = yield* PubSub.sliding<DockSignalEvent>(4);
  let desktops = 0;
  let sentAt = 0;

  const send: DockSignals["Service"]["send"] = Effect.fn("DockSignals.send")(function* (signal) {
    sentAt = Math.max(yield* Clock.currentTimeMillis, sentAt + 1);
    const listening = desktops;
    yield* PubSub.publish(pubsub, { sentAt, signal });
    return { desktops: listening };
  });

  const events = Stream.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => {
        desktops += 1;
      }),
      () =>
        Effect.sync(() => {
          desktops -= 1;
        }),
    ).pipe(Effect.as(Stream.fromPubSub(pubsub))),
  );

  return DockSignals.of({ send, events });
});

export const layer = Layer.effect(DockSignals, make);
