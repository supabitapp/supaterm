import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
} from "@supaterm/client-runtime/state/runtime";

type Result = AtomCommandResult<unknown, unknown>;

/** A change that ends the session it was asked through can succeed without an answer. */
export const endedTheConnection = (result: Result): boolean =>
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
}): Promise<Result | null> {
  if (input.remove !== null) {
    const removed = await input.remove();
    const isOut = removed._tag === "Success" || (input.isThisApp && endedTheConnection(removed));
    if (!isOut) return removed;
  }
  return input.isThisApp ? input.clearDevice() : null;
}
