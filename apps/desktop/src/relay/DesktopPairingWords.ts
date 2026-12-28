import type { DesktopPairingWordsResult } from "@supaterm/contracts/ipc";
import { pairingBootstrapRelays, parsePairingWords } from "@supaterm/shared/iroh/protocol";
import { irohJoinFailureOf, type IrohJoin } from "@supaterm/shared/iroh/helperClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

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

const make = Effect.gen(function* () {
  const helper = yield* DesktopIrohHelper;
  let current: { joining?: IrohJoin } | undefined;
  const cancel = Effect.sync(() => {
    current?.joining?.cancel();
    current = undefined;
  });
  const join = Effect.fn("DesktopPairingWords.join")(
    function* (words: string) {
      yield* cancel;
      const pairing = parsePairingWords(words);
      if (!pairing) return yield* Effect.fail("invalid-words" as const);
      const attempt: NonNullable<typeof current> = {};
      current = attempt;
      const running = yield* helper
        .start(pairingBootstrapRelays(pairing.lookupUrl))
        .pipe(Effect.mapError(irohJoinFailureOf));
      if (current !== attempt) return yield* Effect.fail("cancelled" as const);
      const joining = running.join(pairing);
      attempt.joining = joining;
      const pairingUrl = yield* Effect.tryPromise({
        try: () => joining.payload,
        catch: irohJoinFailureOf,
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (current === attempt) current = undefined;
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
