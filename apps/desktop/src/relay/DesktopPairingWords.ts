import {
  DEFAULT_IROH_LOOKUP_URL,
  DEFAULT_IROH_RELAY_URL,
  type DesktopPairingWordsFailure,
  type DesktopPairingWordsResult,
} from "@supaterm/contracts";
import { IrohJoinError, type IrohJoin } from "@supaterm/shared/iroh/helperClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { DesktopIrohHelper } from "./DesktopIrohHelper.ts";

export class DesktopPairingWords extends Context.Service<
  DesktopPairingWords,
  {
    /**
     * Finds the host showing `words` and returns the pairing link they unlock.
     * One join runs at a time: a new one ends the one before it.
     */
    readonly join: (words: string) => Effect.Effect<DesktopPairingWordsResult>;
    readonly cancel: Effect.Effect<void>;
  }
>()("@supaterm/desktop/relay/DesktopPairingWords") {}

const isJoinError = Schema.is(IrohJoinError);

/** The helper names why the words failed. Anything else is this app failing to run the helper. */
export const pairingWordsFailure = (cause: unknown): DesktopPairingWordsFailure =>
  isJoinError(cause) ? cause.reason : "unavailable";

const make = Effect.gen(function* () {
  const helper = yield* DesktopIrohHelper;
  let current: IrohJoin | undefined;
  const cancel = Effect.sync(() => {
    current?.cancel();
    current = undefined;
  });
  const join = Effect.fn("DesktopPairingWords.join")(
    function* (words: string) {
      yield* cancel;
      const running = yield* helper
        .start(DEFAULT_IROH_RELAY_URL)
        .pipe(Effect.mapError(pairingWordsFailure));
      const joining = running.join({ words, lookupUrl: DEFAULT_IROH_LOOKUP_URL });
      current = joining;
      const pairingUrl = yield* Effect.tryPromise({
        try: () => joining.payload,
        catch: pairingWordsFailure,
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (current === joining) current = undefined;
          }),
        ),
      );
      return { _tag: "Joined", pairingUrl } satisfies DesktopPairingWordsResult;
    },
    Effect.catch((reason) => Effect.succeed<DesktopPairingWordsResult>({ _tag: "Failed", reason })),
  );
  return DesktopPairingWords.of({ join, cancel });
});

export const layer = Layer.effect(DesktopPairingWords, make);
