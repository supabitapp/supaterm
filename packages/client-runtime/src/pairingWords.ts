import { DEFAULT_IROH_LOOKUP_URL, DEFAULT_IROH_RELAY_URL } from "@supaterm/contracts";
import { irohJoinFailureOf, type IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import type { IrohJoinFailure } from "@supaterm/shared/iroh/protocol";
import { msg } from "gt-i18n";

export type PairingWordsFailure = IrohJoinFailure | "unavailable";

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

export type PairingWordsJoin =
  | { readonly _tag: "Joined"; readonly pairingUrl: string }
  | { readonly _tag: "Failed"; readonly reason: PairingWordsFailure };

/** Finds the host showing `words` and returns the pairing link they unlock. */
export async function findPairingLink(
  client: IrohHelperClient,
  words: string,
): Promise<PairingWordsJoin> {
  try {
    await client.start(DEFAULT_IROH_RELAY_URL);
    const joining = client.join({ words, lookupUrl: DEFAULT_IROH_LOOKUP_URL });
    return { _tag: "Joined", pairingUrl: await joining.payload };
  } catch (cause) {
    return { _tag: "Failed", reason: irohJoinFailureOf(cause) };
  }
}
