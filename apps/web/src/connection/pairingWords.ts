import type { DesktopBridge, DesktopPairingWordsResult } from "@supaterm/contracts/ipc";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";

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

/** Finds the pairing link the words unlock. A call that never reaches the main process failed here. */
export const joinPairingWords = (
  bridge: PairingWordsBridge,
  words: string,
): Promise<DesktopPairingWordsResult> =>
  bridge
    .joinPairingWords(words)
    .catch((): DesktopPairingWordsResult => ({ _tag: "Failed", reason: "unavailable" }));
