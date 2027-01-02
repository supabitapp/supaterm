import type { FleetLeaveResult } from "@supaterm/contracts/fleet";
import { msg, type M } from "gt-i18n";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
} from "./runtime.ts";

type Result = AtomCommandResult<unknown, unknown>;

/** A change that ends the session it was asked through can succeed without an answer. */
const endedTheConnection = (result: Result): boolean =>
  isAtomCommandInterrupted(result) || isAtomCommandOutcomeUnknown(result);

/**
 * Signs an app out of its fleet. The fleet hears of it first, while this app still has a session
 * to say so. This app then clears its own device, which a refusal leaves as it is.
 */
export async function signOutOfFleet(input: {
  readonly isThisApp: boolean;
  /** Null when no computer can hear it, or the app is out already. */
  readonly remove: (() => Promise<Result>) | null;
  readonly clearDevice: () => Promise<Result>;
}): Promise<{ readonly result: Result | null; readonly unconfirmed: boolean }> {
  const removed = await input.remove?.();
  const unconfirmed = removed !== undefined && input.isThisApp && endedTheConnection(removed);
  if (removed?._tag === "Failure" && !unconfirmed) return { result: removed, unconfirmed: false };
  return { result: input.isThisApp ? await input.clearDevice() : null, unconfirmed };
}

export function fleetLeaveNotice(
  result: AtomCommandResult<FleetLeaveResult, unknown>,
  computer: string,
  reachedThroughFleet: boolean,
  hasPeers: boolean,
  resolve: M,
) {
  if (result._tag === "Success")
    return {
      type: "success" as const,
      title: resolve(msg`${{ computer }} left the fleet`),
      description:
        result.value.delivered || !hasPeers
          ? undefined
          : resolve(
              msg("The other computers still list it. That ends once one of them is reachable."),
            ),
    };
  if (!endedTheConnection(result)) return null;
  return reachedThroughFleet
    ? {
        type: "warning" as const,
        title: resolve(msg`${{ computer }} is leaving the fleet`),
        description: resolve(
          msg("This app reached it through the fleet, so that connection has ended."),
        ),
      }
    : {
        type: "warning" as const,
        title: resolve(msg`${{ computer }} stopped answering`),
        description: resolve(msg("It may have left already. Check again once it is connected.")),
      };
}

export const fleetSignOutNotice = (computer: string, resolve: M) => ({
  title: resolve(msg("Signed out of the fleet")),
  description: resolve(
    msg`${{ computer }} did not confirm it. Check in another app that this one is gone from Fleet.`,
  ),
});
