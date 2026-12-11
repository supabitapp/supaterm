import { expect, it } from "@effect/vitest";
import { IrohJoinFailure } from "@supaterm/contracts";
import {
  IrohHelperError,
  IrohJoinError,
  type IrohHelperClient,
} from "@supaterm/shared/iroh/helperClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

import { DesktopIrohHelper, DesktopIrohHelperError } from "./DesktopIrohHelper.ts";
import * as DesktopPairingWords from "./DesktopPairingWords.ts";

/** A desktop whose helper holds each join open until the test settles it. */
function desktop(
  helper: "running" | "missing" = "running",
  started: Effect.Effect<void> = Effect.void,
) {
  const joins: Array<{
    readonly input: Parameters<IrohHelperClient["join"]>[0];
    readonly settle: PromiseWithResolvers<string>;
    cancelled: boolean;
  }> = [];
  const running: Pick<IrohHelperClient, "join"> = {
    join: (input) => {
      const join = { input, settle: Promise.withResolvers<string>(), cancelled: false };
      joins.push(join);
      return {
        payload: join.settle.promise,
        cancel: () => {
          join.cancelled = true;
          join.settle.reject(new IrohJoinError({ reason: "cancelled" }));
        },
      };
    },
  };
  const layer = DesktopPairingWords.layer.pipe(
    Layer.provide(
      Layer.succeed(DesktopIrohHelper, {
        available: helper === "running",
        start: () =>
          helper === "running"
            ? Effect.as(started, running as IrohHelperClient)
            : Effect.fail(new DesktopIrohHelperError({ reason: "binary-missing" })),
      }),
    ),
  );
  return { joins, layer };
}

it.effect("joins through the helper at the default lookup and returns the link it unlocks", () => {
  const { joins, layer } = desktop();
  return Effect.gen(function* () {
    const words = yield* DesktopPairingWords.DesktopPairingWords;
    const joining = yield* words
      .join("amber-lake-fern-moss")
      .pipe(Effect.forkChild({ startImmediately: true }));
    expect(joins.map(({ input }) => input)).toEqual([
      { words: "amber-lake-fern-moss", lookupUrl: "https://pkarr.supaterm.com/pkarr" },
    ]);
    joins[0]!.settle.resolve("https://host.example/pair#token=one");
    expect(yield* Fiber.join(joining)).toEqual({
      _tag: "Joined",
      pairingUrl: "https://host.example/pair#token=one",
    });
  }).pipe(Effect.provide(layer));
});

it.effect("spends no words on a join cancelled while the helper was still starting", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const { joins, layer } = desktop("running", Deferred.await(started));
    yield* Effect.gen(function* () {
      const words = yield* DesktopPairingWords.DesktopPairingWords;
      const joining = yield* words
        .join("amber-lake-fern-moss")
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* words.cancel;
      yield* Deferred.succeed(started, undefined);
      expect(yield* Fiber.join(joining)).toEqual({ _tag: "Failed", reason: "cancelled" });
      expect(joins).toEqual([]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect.each(IrohJoinFailure.literals)("reports the helper's own reason: %s", (reason) => {
  const { joins, layer } = desktop();
  return Effect.gen(function* () {
    const words = yield* DesktopPairingWords.DesktopPairingWords;
    const joining = yield* words
      .join("amber-lake-fern-moss")
      .pipe(Effect.forkChild({ startImmediately: true }));
    joins[0]!.settle.reject(new IrohJoinError({ reason }));
    expect(yield* Fiber.join(joining)).toEqual({ _tag: "Failed", reason });
  }).pipe(Effect.provide(layer));
});

it.effect("reports a helper that is missing or died mid-join as unavailable", () =>
  Effect.gen(function* () {
    const missing = desktop("missing");
    expect(
      yield* Effect.gen(function* () {
        return yield* (yield* DesktopPairingWords.DesktopPairingWords).join("a-b-c-d");
      }).pipe(Effect.provide(missing.layer)),
    ).toEqual({ _tag: "Failed", reason: "unavailable" });

    const { joins, layer } = desktop();
    yield* Effect.gen(function* () {
      const words = yield* DesktopPairingWords.DesktopPairingWords;
      const joining = yield* words
        .join("amber-lake-fern-moss")
        .pipe(Effect.forkChild({ startImmediately: true }));
      joins[0]!.settle.reject(new IrohHelperError({ detail: "The transport helper exited" }));
      expect(yield* Fiber.join(joining)).toEqual({ _tag: "Failed", reason: "unavailable" });
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("ends the join in flight when cancelled or replaced by another", () => {
  const { joins, layer } = desktop();
  return Effect.gen(function* () {
    const words = yield* DesktopPairingWords.DesktopPairingWords;
    const start = (text: string) =>
      words.join(text).pipe(Effect.forkChild({ startImmediately: true }));
    const first = yield* start("amber-lake-fern-moss");
    const second = yield* start("coral-dune-iris-wren");
    expect(yield* Fiber.join(first)).toEqual({ _tag: "Failed", reason: "cancelled" });
    yield* words.cancel;
    expect(yield* Fiber.join(second)).toEqual({ _tag: "Failed", reason: "cancelled" });
    yield* words.cancel;
    expect(joins.map(({ cancelled }) => cancelled)).toEqual([true, true]);
  }).pipe(Effect.provide(layer));
});
