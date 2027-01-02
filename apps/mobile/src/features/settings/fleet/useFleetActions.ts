import {
  type FleetExit,
  fleetExitText,
  type FleetMemberAction,
  isFleetEntry,
} from "@supaterm/client-runtime/state/fleet";
import {
  type AtomCommandResult,
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetEnrollmentId, FleetId } from "@supaterm/contracts/fleet";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { environmentCatalog } from "../../../connection/catalog";
import { appAtomRegistry } from "../../../state/atom-registry";
import { appFleets, fleetEnvironment } from "../../../state/fleet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { endedTheConnection, signOutOfFleet } from "./fleetSignOut";

/** A member, or a computer this app lists, as an action's subject. */
export interface FleetActionSubject {
  readonly fleetId: FleetId;
  readonly enrollmentId: FleetEnrollmentId;
  readonly label: string;
  readonly environmentId?: EnvironmentId | undefined;
  readonly isThisApp?: boolean;
  /** It is out of the fleet already, and only this device still keeps something. */
  readonly isGone?: boolean;
  /** Another active computer has to hear of a departure. */
  readonly hasPeers?: boolean;
}

const FAILURE_TITLES: Record<FleetMemberAction, string> = {
  allow: msg("Could not let it back in"),
  "turn-on": msg("Could not turn it on"),
  "turn-off": msg("Could not turn it off"),
  restore: msg("Could not show it again"),
  forget: msg("Could not remove it from this device"),
  leave: msg("Could not leave the fleet"),
  remove: msg("Could not remove it from the fleet"),
  "sign-out": msg("Could not sign out"),
};

const QUIET = { reportFailure: false, reportDefect: false } as const;
type Result = AtomCommandResult<unknown, unknown>;

/** Runs one fleet change at a time and says what went wrong with it. */
export function useFleetTask() {
  const m = useMessages();
  const inFlight = useRef(false);
  const [running, setRunning] = useState<string | null>(null);
  const run = async (id: string, failureTitle: string, task: () => Promise<Result | null>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(id);
    const result = await task();
    inFlight.current = false;
    setRunning(null);
    if (result?._tag === "Failure") {
      Dialog.alert(
        failureTitle,
        isAtomCommandInterrupted(result)
          ? m(msg("The connection dropped before this finished."))
          : atomCommandFailureMessage(result, m),
      );
    }
  };
  return { running, run };
}

/** What to ask before an action, or null for one that takes nothing away. */
function exitOf(
  action: FleetMemberAction,
  subject: FleetActionSubject,
  isHostConnected: boolean,
): FleetExit | null {
  switch (action) {
    case "allow":
    case "turn-on":
    case "turn-off":
    case "restore":
      return null;
    case "forget":
      return "remove-from-device";
    case "leave":
      return "leave";
    case "remove":
      return "remove-computer";
    case "sign-out":
      if (subject.isThisApp !== true) return "sign-out-app";
      return isHostConnected || subject.isGone === true
        ? "sign-out-this-app"
        : "sign-out-here-only";
  }
}

/** What people can do with members. `hostId` is the computer that answers, when one is connected. */
export function useFleetActions(hostId: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const { running, run } = useFleetTask();
  const setEnabled = useAtomCommand(environmentCatalog.setEnabled, QUIET);
  const forgetComputer = useAtomCommand(appFleets.forgetComputer, QUIET);
  const restoreComputer = useAtomCommand(appFleets.restoreComputer, QUIET);
  const signOut = useAtomCommand(appFleets.signOut, QUIET);
  const allow = useAtomCommand(fleetEnvironment.allow, QUIET);
  const remove = useAtomCommand(fleetEnvironment.remove, QUIET);
  const leave = useAtomCommand(fleetEnvironment.leave, QUIET);
  const forget = useAtomCommand(fleetEnvironment.forget, QUIET);

  const ask = (exit: FleetExit, label: string, onConfirm: () => void) => {
    const { title, description, action } = fleetExitText(exit, label, m);
    void Dialog.confirm({
      title,
      message: description,
      confirmText: action,
      destructive: true,
      onConfirm,
    });
  };

  const leaveFleet = async (
    environmentId: EnvironmentId,
    { label, hasPeers }: FleetActionSubject,
  ): Promise<Result | null> => {
    const entry = appAtomRegistry
      .get(environmentCatalog.catalogValueAtom)
      .entries.get(environmentId);
    const reachedThroughFleet = entry !== undefined && isFleetEntry(entry);
    const result = await leave({ environmentId, input: {} });
    if (result._tag === "Success") {
      if (!result.value.delivered && hasPeers === true) {
        Dialog.alert(
          gt`${{ computer: label }} left the fleet`,
          gt`The other computers still list it. That ends once one of them is reachable.`,
        );
      }
      return null;
    }
    if (!endedTheConnection(result)) return result;
    if (reachedThroughFleet) {
      Dialog.alert(
        gt`${{ computer: label }} is leaving the fleet`,
        gt`This app reached it through the fleet, so that connection has ended.`,
      );
    } else {
      Dialog.alert(
        gt`${{ computer: label }} stopped answering`,
        gt`It may have left already. Check again once it is connected.`,
      );
    }
    return null;
  };

  const signOutApp = ({ enrollmentId, fleetId, isGone, isThisApp }: FleetActionSubject) =>
    signOutOfFleet({
      isThisApp: isThisApp === true,
      remove:
        hostId === null || isGone === true
          ? null
          : () => remove({ environmentId: hostId, input: { enrollmentId } }),
      clearDevice: () => signOut(fleetId),
    });

  const perform = async (
    action: FleetMemberAction,
    subject: FleetActionSubject,
  ): Promise<Result | null> => {
    const { enrollmentId, environmentId } = subject;
    switch (action) {
      case "sign-out":
        return signOutApp(subject);
      case "allow":
      case "remove": {
        if (hostId === null) return null;
        const command = action === "allow" ? allow : remove;
        return command({ environmentId: hostId, input: { enrollmentId } });
      }
    }
    if (environmentId === undefined) return null;
    switch (action) {
      case "turn-on":
      case "turn-off":
        return setEnabled({ environmentId, enabled: action === "turn-on" });
      case "restore":
        return restoreComputer(environmentId);
      case "forget":
        return forgetComputer(environmentId);
      case "leave":
        return leaveFleet(environmentId, subject);
    }
  };

  return {
    /** The enrollment or computer a change is running for. */
    running,
    start: (action: FleetMemberAction, subject: FleetActionSubject) => {
      const go = () =>
        void run(subject.enrollmentId, m(FAILURE_TITLES[action]), () => perform(action, subject));
      const exit = exitOf(action, subject, hostId !== null);
      if (exit === null) go();
      else ask(exit, subject.label, go);
    },
    forgetFleet: (environmentId: EnvironmentId, label: string) =>
      ask(
        "forget-fleet",
        label,
        () =>
          void run(environmentId, gt`Could not forget the fleet`, () =>
            forget({ environmentId, input: {} }),
          ),
      ),
  };
}
