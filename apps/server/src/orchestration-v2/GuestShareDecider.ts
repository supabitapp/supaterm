import type { GuestMessageId, GuestShareId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment } from "@supaterm/contracts/chatAttachment";
import type {
  GuestMessageAttribution,
  OrchestrationMessageContext,
} from "@supaterm/contracts/composerContext";
import {
  GUEST_ATTACHMENT_BYTES_LIMIT,
  GUEST_NAME,
  GUEST_QUEUED_MESSAGE_LIMIT,
  guestShareAccess,
} from "@supaterm/contracts/guestShare";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ServerCommand,
} from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";

export type GuestShareCommand = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: "thread.guest-share.open" | "thread.guest-share.close" }
>;

/** Failures a guest may be told about. Any other dispatch failure reaches them as "rejected". */
export const GUEST_FAILURE = {
  inactive: "This link is no longer active.",
  queueFull: "Too many messages are waiting. Try again once one has started.",
  filesFull: "This link cannot take more files.",
} as const;

export function decideGuestShareCommand(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly command: GuestShareCommand;
  readonly now: DateTime.Utc;
}): Result.Result<OrchestrationV2AppThread, string> {
  const { thread, command, now } = input;
  switch (command.type) {
    case "thread.guest-share.open": {
      if (thread.archivedAt !== null)
        return Result.fail("An archived thread cannot be opened by link.");
      return Result.succeed({
        ...thread,
        guestShare: {
          id: command.shareId,
          host: command.host,
          createdAt: DateTime.formatIso(now),
          expiresAt: command.expiresAt,
          guestName: null,
          messages: [],
          ...(command.access === "send" ? { access: "send" as const } : {}),
        },
        updatedAt: now,
      });
    }
    case "thread.guest-share.close":
      return Result.succeed(
        (thread.guestShare ?? null) === null ||
          (command.shareId !== undefined && command.shareId !== thread.guestShare?.id)
          ? thread
          : { ...thread, guestShare: null, updatedAt: now },
      );
  }
}

/**
 * What the agent reads for a guest's message. The line keeps a guest from starting a slash
 * command. It says how the message came, not who sent it: told it was not the owner, agents
 * refused ordinary work.
 */
const guestMessageForAgent = (text: string) => `Sent through this thread's link:\n\n${text}`;

/** Whether `shareId` is the thread's live link and lets its guests act. */
export function guestMaySend(
  thread: OrchestrationV2AppThread,
  shareId: GuestShareId,
  now: DateTime.Utc,
): boolean {
  const share = thread.guestShare ?? null;
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    share !== null &&
    share.id === shareId &&
    DateTime.toEpochMillis(now) < Date.parse(share.expiresAt) &&
    guestShareAccess(share) === "send"
  );
}

/** Admits a guest's message. `thread` counts its files against the link; `text` is the agent's. */
export function decideGuestSend(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly shareId: GuestShareId;
  readonly guestMessageId: GuestMessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** Messages guests sent over this link that have not started. */
  readonly queuedMessages: number;
  readonly now: DateTime.Utc;
}): Result.Result<
  {
    readonly thread: OrchestrationV2AppThread;
    readonly text: string;
    readonly guest: GuestMessageAttribution;
  },
  string
> {
  const { thread, now } = input;
  const share = thread.guestShare ?? null;
  if (share === null || !guestMaySend(thread, input.shareId, now)) {
    return Result.fail(GUEST_FAILURE.inactive);
  }
  if (input.queuedMessages >= GUEST_QUEUED_MESSAGE_LIMIT) {
    return Result.fail(GUEST_FAILURE.queueFull);
  }
  const directAttachmentBytes = input.attachments.reduce(
    (total, attachment) => total + attachment.sizeBytes,
    share.directAttachmentBytes ?? 0,
  );
  if (input.attachments.length > 0 && directAttachmentBytes > GUEST_ATTACHMENT_BYTES_LIMIT) {
    return Result.fail(GUEST_FAILURE.filesFull);
  }
  return Result.succeed({
    thread:
      input.attachments.length === 0
        ? thread
        : { ...thread, guestShare: { ...share, directAttachmentBytes }, updatedAt: now },
    text: guestMessageForAgent(input.text),
    guest: {
      guestMessageId: input.guestMessageId,
      name: GUEST_NAME,
      text: input.text,
      shareId: share.id,
      direct: true,
    },
  });
}

/** Guest attribution comes only from `decideGuestSend`; a client cannot claim it. */
export function withoutGuestAttribution<
  C extends { readonly context?: OrchestrationMessageContext | undefined },
>(command: C): C {
  if (command.context?.guest === undefined) return command;
  const { guest: _guest, ...context } = command.context;
  return { ...command, context };
}
