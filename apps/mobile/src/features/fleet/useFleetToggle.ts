import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useState } from "react";

import { enrollConnectedComputers, fleetEnabledAtom } from "../../state/fleet";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/** The Labs switch. Turning it on puts the connected computers in one Fleet; off only hides Fleet. */
export function useFleetToggle() {
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const enabled = useAtomValue(fleetEnabledAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [enrolling, setEnrolling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const setEnabled = async (value: boolean) => {
    setProblem(null);
    void savePreferences({ fleetEnabled: value });
    if (!value) return;
    setEnrolling(true);
    const outcome = await enrollConnectedComputers(registry);
    setEnrolling(false);
    if (outcome._tag === "Unanswered") {
      setProblem(gt`Some computers did not answer. Turn Fleet off and on again to retry.`);
    } else if (
      outcome._tag === "Migrated" &&
      outcome.result._tag === "Failure" &&
      !isAtomCommandInterrupted(outcome.result)
    ) {
      setProblem(
        errorDisplayMessage(squashAtomCommandFailure(outcome.result), messages) ??
          gt`Could not put your computers in a Fleet.`,
      );
    }
  };

  return { enabled, enrolling, problem, setEnabled };
}
