import type { GuestShareGuest, GuestShareId } from "@supaterm/contracts";
import * as Context from "effect/Context";

/**
 * Set around a command a guest issues, so the orchestrator rechecks the guest's link under the
 * command lock. On a `message.dispatch` it marks the text as the guest's own, sent without the
 * owner. No client can set it: only the guest service provides it.
 */
export const GuestDispatch = Context.Reference<
  { readonly shareId: GuestShareId; readonly guest: GuestShareGuest } | undefined
>("supaterm/orchestration-v2/GuestDispatch", { defaultValue: () => undefined });
