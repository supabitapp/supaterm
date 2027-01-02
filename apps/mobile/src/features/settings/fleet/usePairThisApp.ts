import {
  fleetInvitationUrl,
  fleetConsentText,
  pairingFleetText,
} from "@supaterm/client-runtime/state/fleet";
import { mapAtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { connectPairingUrl } from "../../../connection/onboarding";
import { appAtomRegistry } from "../../../state/atom-registry";
import { appFleets, fleetEnvironment, readInviterForThisApp } from "../../../state/fleet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useFleetTask } from "./useFleetActions";

const QUIET = { reportFailure: false, reportDefect: false } as const;

/**
 * Pairs this app with the fleet of a computer it is already connected to. It invites itself, since
 * a phone cannot scan its own screen.
 */
export function usePairThisApp(hostId: EnvironmentId, hostLabel: string) {
  const gt = useGT();
  const m = useMessages();
  const { running, run } = useFleetTask();
  const invite = useAtomCommand(fleetEnvironment.invite, QUIET);
  const pair = useAtomCommand(connectPairingUrl, QUIET);
  const pairThisApp = async () => {
    const invited = await invite({ environmentId: hostId, input: { kind: "app" } });
    if (invited._tag === "Failure") return invited;
    const inviter = readInviterForThisApp(hostId);
    const pairingUrl = inviter === null ? null : fleetInvitationUrl(invited.value, inviter);
    if (pairingUrl === null) {
      Dialog.alert(
        gt`Could not pair this app`,
        gt`This app is no longer connected to ${{ computer: hostLabel }}.`,
      );
      return null;
    }
    const paired = await pair({ pairingUrl, expectedEnvironmentId: hostId });
    if (paired._tag === "Success" && paired.value.fleet?._tag === "single-computer") {
      Dialog.alert(
        gt`This app is not in the fleet`,
        pairingFleetText(paired.value.fleet, appAtomRegistry.get(appFleets.appFleetsAtom), m) ??
          undefined,
      );
    }
    return mapAtomCommandResult(paired, () => null);
  };
  return {
    pairing: running !== null,
    start: () =>
      void Dialog.confirm({
        title: gt`Pair this app with the fleet?`,
        message: fleetConsentText("app", m),
        confirmText: gt`Pair this app`,
        onConfirm: () => void run("pair", gt`Could not pair this app`, pairThisApp),
      }),
  };
}
