import {
  type ChatAttachment,
  GUEST_DIRECT_ATTACHMENT_BYTES_LIMIT,
  GUEST_PENDING_ATTACHMENT_BYTES_LIMIT,
  GUEST_PENDING_MESSAGE_LIMIT,
  GUEST_QUEUED_DIRECT_MESSAGE_LIMIT,
  GUEST_RESOLVED_MESSAGE_LIMIT,
  GUEST_RESOLVED_TEXT_LENGTH,
  type GuestMessageAttribution,
  type GuestMessageId,
  type GuestShareId,
  guestShareAccess,
  type OrchestrationMessageContext,
  type OrchestrationV2AppThread,
  type OrchestrationV2ServerCommand,
  type ThreadGuestMessage,
  type ThreadGuestShare,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";

export type GuestShareCommand = Extract<
  OrchestrationV2ServerCommand,
  {
    readonly type:
      | "thread.guest-share.open"
      | "thread.guest-share.redeem"
      | "thread.guest-share.close"
      | "thread.guest-message.submit"
      | "thread.guest-message.dismiss";
  }
>;

/** Failures a guest may be told about. Any other dispatch failure reaches them as "rejected". */
export const GUEST_FAILURE = {
  inactive: "This guest link is no longer active.",
  used: "This guest link was already used.",
  busy: "Wait for the owner to answer your earlier messages.",
  filesBusy: "Wait for the owner to answer your earlier messages before you attach more files.",
  queueFull: "Wait for your earlier messages to start.",
  filesFull: "This link cannot take more files.",
} as const;

const isExpired = (share: ThreadGuestShare, now: DateTime.Utc) =>
  DateTime.toEpochMillis(now) >= Date.parse(share.expiresAt);

const pendingAttachments = (share: ThreadGuestShare | null) =>
  share?.messages.flatMap((message) =>
    message.status === "pending" ? (message.attachments ?? []) : [],
  ) ?? [];

/**
 * Stored files a share change leaves behind: those of waiting messages that were dismissed or
 * dropped with the share. A sent message keeps its files, which its thread message now holds.
 */
export function releasedGuestAttachmentIds(
  before: ThreadGuestShare | null,
  after: ThreadGuestShare | null,
): ReadonlyArray<string> {
  const kept = new Set(
    after !== null && after.id === before?.id
      ? after.messages.flatMap((message) =>
          message.status === "dismissed"
            ? []
            : (message.attachments ?? []).map((attachment) => attachment.id),
        )
      : [],
  );
  return pendingAttachments(before)
    .map((attachment) => attachment.id)
    .filter((id) => !kept.has(id));
}

/** Keeps every pending message and only the newest resolved ones. */
function trimResolved(messages: ReadonlyArray<ThreadGuestMessage>): Array<ThreadGuestMessage> {
  let resolvedBudget = GUEST_RESOLVED_MESSAGE_LIMIT;
  const kept: Array<ThreadGuestMessage> = [];
  for (const message of messages.toReversed()) {
    if (message.status !== "pending") {
      if (resolvedBudget === 0) continue;
      resolvedBudget -= 1;
    }
    kept.push(message);
  }
  return kept.toReversed();
}

// Every share event stores the whole share, so a resolved message keeps only the start of a long text.
const resolvedText = (text: string) =>
  text.length <= GUEST_RESOLVED_TEXT_LENGTH
    ? text
    : `${text.slice(0, GUEST_RESOLVED_TEXT_LENGTH)}…`;

const resolveMessage = (
  share: ThreadGuestShare,
  guestMessageId: GuestMessageId,
  status: "sent" | "dismissed",
): Result.Result<ThreadGuestShare, string> => {
  const message = share.messages.find((candidate) => candidate.id === guestMessageId);
  if (message === undefined || message.status !== "pending") {
    return Result.fail(`Guest message ${guestMessageId} is not pending.`);
  }
  return Result.succeed({
    ...share,
    messages: trimResolved(
      share.messages.map((candidate) =>
        candidate.id === guestMessageId
          ? { ...candidate, status, text: resolvedText(candidate.text) }
          : candidate,
      ),
    ),
  });
};

/**
 * Applies a guest share command to the thread. The orchestrator runs commands one at a time, so
 * checking state here is what makes a link redeem once and a message send once.
 */
export function decideGuestShareCommand(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly command: GuestShareCommand;
  readonly now: DateTime.Utc;
}): Result.Result<OrchestrationV2AppThread, string> {
  const { thread, command, now } = input;
  const share = thread.guestShare ?? null;
  const withShare = (guestShare: ThreadGuestShare | null) =>
    Result.succeed({ ...thread, guestShare, updatedAt: now });

  switch (command.type) {
    case "thread.guest-share.open": {
      if (thread.archivedAt !== null) return Result.fail("Archived threads cannot be shared.");
      if (share?.messages.some((message) => message.status === "pending")) {
        return Result.fail("Answer or dismiss waiting guest messages before replacing this link.");
      }
      return withShare({
        id: command.shareId,
        host: command.host,
        ...(command.relayUrl ? { relayUrl: command.relayUrl } : {}),
        createdAt: DateTime.formatIso(now),
        expiresAt: command.expiresAt,
        guestName: null,
        messages: [],
        ...(command.access === "send" ? { access: "send" as const } : {}),
      });
    }
    case "thread.guest-share.close":
      return share === null ? Result.succeed(thread) : withShare(null);
    case "thread.guest-share.redeem": {
      if (
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        share === null ||
        share.id !== command.shareId ||
        isExpired(share, now)
      ) {
        return Result.fail(GUEST_FAILURE.inactive);
      }
      if (Boolean(share.relayUrl) !== Boolean(command.guestEndpointId))
        return Result.fail(GUEST_FAILURE.inactive);
      if (share.guestName !== null) return Result.fail(GUEST_FAILURE.used);
      return withShare({
        ...share,
        guestName: command.guestName,
        ...(command.guestEndpointId ? { guestEndpointId: command.guestEndpointId } : {}),
      });
    }
    case "thread.guest-message.submit": {
      if (
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        share === null ||
        share.id !== command.shareId ||
        share.guestName === null ||
        isExpired(share, now)
      ) {
        return Result.fail(GUEST_FAILURE.inactive);
      }
      if (
        share.messages.filter((message) => message.status === "pending").length >=
        GUEST_PENDING_MESSAGE_LIMIT
      ) {
        return Result.fail(GUEST_FAILURE.busy);
      }
      const attachments = command.attachments ?? [];
      const pendingBytes = [...pendingAttachments(share), ...attachments].reduce(
        (total, attachment) => total + attachment.sizeBytes,
        0,
      );
      if (attachments.length > 0 && pendingBytes > GUEST_PENDING_ATTACHMENT_BYTES_LIMIT) {
        return Result.fail(GUEST_FAILURE.filesBusy);
      }
      const guestShare: ThreadGuestShare = {
        ...share,
        messages: trimResolved([
          ...share.messages,
          {
            id: command.guestMessageId,
            text: command.text,
            status: "pending",
            submittedAt: DateTime.formatIso(now),
            ...(attachments.length === 0 ? {} : { attachments }),
          },
        ]),
      };
      // A request needs the owner, so a settled thread comes back as a new message brings it.
      return thread.doneOverride === "done"
        ? Result.succeed({
            ...thread,
            guestShare,
            doneOverride: null,
            doneAt: null,
            reopenedAt: now,
            updatedAt: now,
          })
        : withShare(guestShare);
    }
    case "thread.guest-message.dismiss": {
      if (share === null) return Result.fail("This thread has no guest link.");
      return Result.map(resolveMessage(share, command.guestMessageId, "dismissed"), (next) => ({
        ...thread,
        guestShare: next,
        updatedAt: now,
      }));
    }
  }
}

/**
 * What the agent reads for a guest's message. It names the guest so the agent does not mistake
 * the words for the owner's, and so a guest cannot start a slash command.
 */
export const guestMessageForAgent = (
  name: string,
  text: string,
  sent: "directly" | "by the owner",
) => `Message from guest ${name}, sent ${sent}:\n\n${text}`;

/** Whether `shareId` is the thread's live, joined link and lets its guest act without the owner. */
export function guestMaySend(
  thread: OrchestrationV2AppThread,
  shareId: GuestShareId,
  now: DateTime.Utc,
): boolean {
  const share = thread.guestShare ?? null;
  return (
    thread.deletedAt === null &&
    share !== null &&
    share.id === shareId &&
    share.guestName !== null &&
    !isExpired(share, now) &&
    guestShareAccess(share) === "send"
  );
}

/**
 * Records a message the guest sends without the owner, already sent, so it never waits as a
 * request. `text` names the guest for the agent, as an approved message's does.
 */
export function decideGuestDirectSend(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly shareId: GuestShareId;
  readonly guestMessageId: GuestMessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** The guest's direct messages that have not started. */
  readonly queuedDirectMessages: number;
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
  if (input.queuedDirectMessages >= GUEST_QUEUED_DIRECT_MESSAGE_LIMIT) {
    return Result.fail(GUEST_FAILURE.queueFull);
  }
  const directAttachmentBytes =
    (share.directAttachmentBytes ?? 0) +
    input.attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0);
  if (input.attachments.length > 0 && directAttachmentBytes > GUEST_DIRECT_ATTACHMENT_BYTES_LIMIT) {
    return Result.fail(GUEST_FAILURE.filesFull);
  }
  const name = share.guestName ?? "Guest";
  return Result.succeed({
    thread: {
      ...thread,
      guestShare: {
        ...share,
        directAttachmentBytes,
        messages: trimResolved([
          ...share.messages,
          {
            id: input.guestMessageId,
            text: resolvedText(input.text),
            status: "sent",
            submittedAt: DateTime.formatIso(now),
            ...(input.attachments.length === 0 ? {} : { attachments: input.attachments }),
          },
        ]),
      },
      updatedAt: now,
    },
    text: guestMessageForAgent(name, input.text, "directly"),
    guest: {
      guestMessageId: input.guestMessageId,
      name,
      text: input.text,
      shareId: share.id,
      direct: true,
    },
  });
}

/**
 * Marks a guest message sent. `text` is what the agent receives: it names the guest so the agent
 * does not mistake it for the owner's words, and so a guest cannot start a slash command.
 * `guest` lets clients show the guest's own text with their name beside it.
 */
export function decideGuestMessageSend(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly guestMessageId: GuestMessageId;
  readonly now: DateTime.Utc;
}): Result.Result<
  {
    readonly thread: OrchestrationV2AppThread;
    readonly text: string;
    readonly guest: GuestMessageAttribution;
  },
  string
> {
  const share = input.thread.guestShare ?? null;
  if (share === null) return Result.fail("This thread has no guest link.");
  const message = share.messages.find((candidate) => candidate.id === input.guestMessageId);
  const name = share.guestName ?? "Guest";
  const guestText = message?.text ?? "";
  return Result.map(resolveMessage(share, input.guestMessageId, "sent"), (next) => ({
    thread: { ...input.thread, guestShare: next, updatedAt: input.now },
    text: guestMessageForAgent(name, guestText, "by the owner"),
    guest: { guestMessageId: input.guestMessageId, name, text: guestText, shareId: share.id },
  }));
}

/**
 * The owner cancelled a queued send, so the agent never got the message. It becomes dismissed, so
 * the guest's page drops it instead of showing it sent with no reply ever coming. A share that
 * changed since the send is left alone.
 */
export function guestShareAfterCancelledSend(
  thread: OrchestrationV2AppThread,
  guest: Pick<GuestMessageAttribution, "guestMessageId" | "shareId">,
  now: DateTime.Utc,
): OrchestrationV2AppThread {
  const share = thread.guestShare ?? null;
  if (share === null || share.id !== guest.shareId) return thread;
  const message = share.messages.find((candidate) => candidate.id === guest.guestMessageId);
  if (message?.status !== "sent") return thread;
  return {
    ...thread,
    guestShare: {
      ...share,
      messages: share.messages.map((candidate) =>
        candidate.id === guest.guestMessageId ? { ...candidate, status: "dismissed" } : candidate,
      ),
    },
    updatedAt: now,
  };
}

/** Guest attribution comes only from the two send deciders above; a client cannot claim it. */
export function withoutGuestAttribution<
  C extends { readonly context?: OrchestrationMessageContext | undefined },
>(command: C): C {
  if (command.context?.guest === undefined) return command;
  const { guest: _guest, ...context } = command.context;
  return { ...command, context };
}
