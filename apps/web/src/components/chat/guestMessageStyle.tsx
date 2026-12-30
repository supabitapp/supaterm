import type { GuestMessageId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react";
import { createContext, use } from "react";

/** Bubble classes for a message sent through a share link. A queued one is dashed and unfilled. */
export function guestBubbleClassName(queued: boolean): string {
  return queued
    ? "border border-dashed border-guest/50 bg-transparent"
    : "bg-guest-surface [--code-block-backdrop:var(--guest-surface)]";
}

const NO_MESSAGES: ReadonlySet<GuestMessageId> = new Set();

/** The messages this page sent. Only the share page sets it. */
export const OwnGuestMessagesContext = createContext(NO_MESSAGES);

/** Who a message sent through a share link says it is from. */
export function useGuestAuthor(id: GuestMessageId | undefined): string {
  const gt = useGT();
  const own = use(OwnGuestMessagesContext);
  return id !== undefined && own.has(id)
    ? gt({ context: "the reader's own messages" })`You`
    : gt({ context: "label above a message sent through a thread link" })`Via link`;
}

/** The author above such a message, where "Sent by Supaterm" sits for server messages. */
export function GuestMessageName(props: { readonly id: GuestMessageId | undefined }) {
  return <p className="relative me-1 text-2xs text-guest-foreground">{useGuestAuthor(props.id)}</p>;
}
