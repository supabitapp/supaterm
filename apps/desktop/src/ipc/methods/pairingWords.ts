import { DesktopPairingWordsResult } from "@supaterm/contracts/ipc";
import { MAX_IROH_LOOKUP_URL_LENGTH } from "@supaterm/contracts/relay";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { DesktopPairingWords } from "../../relay/DesktopPairingWords.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";

export const joinPairingWords = DesktopIpc.makeIpcMethod({
  channel: Channels.JOIN_PAIRING_WORDS_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(64 + MAX_IROH_LOOKUP_URL_LENGTH)),
  result: DesktopPairingWordsResult,
  handler: Effect.fn("desktop.ipc.pairingWords.join")(function* (words) {
    return yield* (yield* DesktopPairingWords).join(words);
  }),
});

export const cancelPairingWordsJoin = DesktopIpc.makeIpcMethod({
  channel: Channels.CANCEL_PAIRING_WORDS_JOIN_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.pairingWords.cancel")(function* () {
    yield* (yield* DesktopPairingWords).cancel;
  }),
});
