import type { GuestMessageId } from "@supaterm/contracts";
import { useGT } from "gt-react";
import { createContext, use } from "react";

/** Bubble classes for a guest's message. A queued one has a dashed edge and no fill. */
export function guestBubbleClassName(queued: boolean): string {
  return queued ? "border border-dashed border-guest/50 bg-transparent" : "bg-guest-surface";
}

const NO_MESSAGES: ReadonlySet<GuestMessageId> = new Set();

/** The guest messages this page sent. Only the guest page sets it. */
export const OwnGuestMessagesContext = createContext(NO_MESSAGES);

/** Who a guest's message says it is from: this page, a name from older links, or any guest. */
export function useGuestAuthor(id: GuestMessageId | undefined, name: string | undefined): string {
  const gt = useGT();
  const own = use(OwnGuestMessagesContext);
  if (id !== undefined && own.has(id)) return gt({ context: "the guest's own messages" })`You`;
  return name === undefined
    ? gt({ context: "author of a message sent through a share link" })`Guest`
    : gt`${{ name }} (guest)`;
}

/** The author above a guest's message, where "Sent by Supaterm" sits for server messages. */
export function GuestMessageName(props: {
  readonly id: GuestMessageId | undefined;
  readonly name: string | undefined;
}) {
  return (
    <p className="me-1 text-2xs text-guest-foreground">{useGuestAuthor(props.id, props.name)}</p>
  );
}
