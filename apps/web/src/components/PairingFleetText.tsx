import { useAtomValue } from "@effect/atom-react";
import type { PairingFleetOutcome } from "@supaterm/client-runtime/connection";
import { pairingFleetText } from "@supaterm/client-runtime/state/fleet";
import { useMessages } from "gt-react";

import { appFleetsAtom } from "../state/fleet";

/** What pairing did about a fleet. Live, since the fleet's other computers arrive a moment later. */
export function PairingFleetText({ outcome }: { readonly outcome: PairingFleetOutcome }) {
  return pairingFleetText(outcome, useAtomValue(appFleetsAtom), useMessages());
}
