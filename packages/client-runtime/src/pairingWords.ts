import type { IrohJoinFailure } from "@supaterm/contracts/relay";
import { pairingBootstrapRelays, parsePairingWords } from "@supaterm/shared/iroh/protocol";
import { irohJoinFailureOf, type IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { msg } from "gt-i18n";

type PairingWordsFailure = IrohJoinFailure | "unavailable";

export const PAIRING_WORDS_FAILURE_MESSAGES: Record<PairingWordsFailure, string> = {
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

/** Finds the host showing `words` and returns the pairing link they unlock. */
export async function findPairingLink(client: IrohHelperClient, words: string) {
  try {
    const pairing = parsePairingWords(words);
    if (!pairing) return { _tag: "Failed", reason: "invalid-words" } as const;
    await client.start(pairingBootstrapRelays(pairing.lookupUrl));
    const joining = client.join(pairing);
    return { _tag: "Joined", pairingUrl: await joining.payload } as const;
  } catch (cause) {
    return { _tag: "Failed", reason: irohJoinFailureOf(cause) } as const;
  }
}

/**
 * The words of an invitation in order, keyed so a repeated word stays unique; null when they
 * name their own lookup service, which only reads as one line of text.
 */
export function numberedPairingWords(value: string) {
  if (value.includes("@")) return null;
  const seen = new Map<string, number>();
  return value.split("-").map((word, index) => {
    const earlier = seen.get(word) ?? 0;
    seen.set(word, earlier + 1);
    return { key: `${word}:${earlier}`, word, position: index + 1 };
  });
}
