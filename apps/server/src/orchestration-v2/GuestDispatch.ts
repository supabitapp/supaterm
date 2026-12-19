import type { GuestMessageId, GuestShareId } from "@supaterm/contracts";
import * as Context from "effect/Context";

/**
 * Set around a command a guest issues, so the orchestrator rechecks the guest's link under the
 * command lock. No client can set it: only the guest service provides it.
 */
export interface GuestDispatchValue {
  readonly shareId: GuestShareId;
  /** The message a guest sends without the owner, on the `message.dispatch` that carries it. */
  readonly send?: { readonly guestMessageId: GuestMessageId; readonly text: string };
}

export const GuestDispatch = Context.Reference<GuestDispatchValue | undefined>(
  "supaterm/orchestration-v2/GuestDispatch",
  { defaultValue: () => undefined },
);
