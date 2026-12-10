import type {
  DesktopBridge,
  DesktopPairingWordsFailure,
  DesktopPairingWordsResult,
} from "@supaterm/contracts";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { msg } from "gt-react";

type PairingWordsBridge = Pick<DesktopBridge, "joinPairingWords">;

/**
 * The pairing words in a field that also takes a pairing link. Only the
 * desktop app can find a host from its words, so any other client has none.
 */
export function pairingWordsIn(
  text: string,
  bridge: PairingWordsBridge | undefined,
): string | null {
  const entered = text.trim();
  if (bridge === undefined || !looksLikePairingWords(entered)) return null;
  return entered
    .toLowerCase()
    .split(/[\s-]+/)
    .join("-");
}

export const PAIRING_WORDS_FAILURE_MESSAGES: Record<DesktopPairingWordsFailure, string> = {
  "invalid-words": msg("Those are not pairing words. Check each word and try again."),
  "not-found": msg(
    "No computer is waiting for these words. Check them, or get new words on the other computer.",
  ),
  used: msg("These words were already used. Get new words on the other computer."),
  closed: msg("These words are no longer open for pairing. Get new words on the other computer."),
  mismatch: msg("The words did not match. Get new words on the other computer and try again."),
  unreachable: msg(
    "Could not reach the other computer or the service that finds it. Check that both are online, then try again.",
  ),
  cancelled: msg("Pairing with these words was cancelled."),
  unavailable: msg("This app could not pair with words. Use a pairing link instead."),
};

/** Finds the pairing link the words unlock. A call that never reaches the main process failed here. */
export const joinPairingWords = (
  bridge: PairingWordsBridge,
  words: string,
): Promise<DesktopPairingWordsResult> =>
  bridge
    .joinPairingWords(words)
    .catch((): DesktopPairingWordsResult => ({ _tag: "Failed", reason: "unavailable" }));
