import type { GuestMessageId, GuestShareId } from "@supaterm/contracts/baseSchemas";
import * as Context from "effect/Context";

/**
 * Set around a command a guest issues, so the orchestrator rechecks the guest's link under the
 * command lock. `messageId` marks a `message.dispatch` as the guest's own words. No client can set
 * it: only the guest service provides it.
 */
export const GuestDispatch = Context.Reference<
  { readonly shareId: GuestShareId; readonly messageId?: GuestMessageId } | undefined
>("supaterm/orchestration-v2/GuestDispatch", { defaultValue: () => undefined });
