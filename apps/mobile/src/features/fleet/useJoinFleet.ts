import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react-native";
import { useContext } from "react";

import { fleet, fleetDeviceKeyAtom } from "../../state/fleet";
import { saveMobilePreferences } from "../../state/preferences";

/**
 * Joins the Fleet an invitation link is from as this device and turns Fleet on, so its
 * computers keep opening. Resolves to null once joined, or to what went wrong.
 */
export function useJoinFleet() {
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  return async (invitationUrl: string) => {
    const result = await runAtomCommand(registry, fleet.joinAsDevice, invitationUrl, {
      reportFailure: false,
    });
    registry.refresh(fleetDeviceKeyAtom);
    if (result._tag === "Success") {
      void runAtomCommand(registry, saveMobilePreferences, { fleetEnabled: true });
      return null;
    }
    const fallback = gt`Could not join the Fleet.`;
    return isAtomCommandInterrupted(result)
      ? fallback
      : (errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? fallback);
  };
}
