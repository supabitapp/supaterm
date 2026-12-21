import * as Schema from "effect/Schema";

import { ChatAttachment, PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "./chatAttachment.ts";
import {
  GuestId,
  GuestMessageId,
  GuestShareId,
  IsoDateTime,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

/**
 * A guest share is a thread's one link. Anyone who has it can join from a browser without an
 * account, and everyone who joins gets the link's permission. The thread projection holds this
 * public state; the credentials are derived from the share id with a server key and never stored.
 */

/** How long "Can send" lasts before the link falls back to "Can suggest". */
export const GUEST_SEND_TTL_MS = 24 * 60 * 60 * 1000;
/** How long a browser remembers who it joined a link as. The link itself does not expire. */
export const GUEST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Apps from before links stayed on need an expiry. This is as long as their timers can run.
export const LEGACY_GUEST_SHARE_TTL_MS = 24 * GUEST_SEND_TTL_MS;
/** The owner's limit, less room for the line that names the guest to the agent. */
export const GUEST_MESSAGE_MAX_LENGTH = PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 200;
/** How much of a sent or dismissed message's text the share keeps; the timeline holds a sent one. */
export const GUEST_RESOLVED_TEXT_LENGTH = 2_000;
export const GUEST_NAME_MAX_LENGTH = 40;
/** Messages one guest, and all of a link's guests together, can have waiting for the owner. */
export const GUEST_PENDING_MESSAGE_LIMIT = 3;
export const GUEST_LINK_PENDING_MESSAGE_LIMIT = 30;
/** Resolved messages kept so guests can see what happened to what they sent. */
export const GUEST_RESOLVED_MESSAGE_LIMIT = 20;
/** Files a guest can attach to one message, and their total size. */
export const GUEST_MESSAGE_MAX_ATTACHMENTS = 4;
export const GUEST_MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Total size of the files in a share's waiting messages, so guests cannot fill the disk. */
export const GUEST_PENDING_ATTACHMENT_BYTES_LIMIT = 100 * 1024 * 1024;
/** Messages one guest, and all of a link's guests together, sent that have not started yet. */
export const GUEST_QUEUED_DIRECT_MESSAGE_LIMIT = 3;
export const GUEST_LINK_QUEUED_DIRECT_MESSAGE_LIMIT = 10;
/** Total size of the files guests can send without the owner each time "Can send" is turned on. */
export const GUEST_DIRECT_ATTACHMENT_BYTES_LIMIT = 500 * 1024 * 1024;

/**
 * What a link lets its guests do. `view`: watch. `suggest`: propose messages the owner sends or
 * dismisses. `send`: messages run at once, and guests may stop the run and answer one-time
 * requests.
 */
export const GuestShareAccess = Schema.Literals(["view", "suggest", "send"]);
export type GuestShareAccess = typeof GuestShareAccess.Type;

export const GuestShareGuest = Schema.Struct({ id: GuestId, name: TrimmedNonEmptyString });
export type GuestShareGuest = typeof GuestShareGuest.Type;

export const ThreadGuestMessageStatus = Schema.Literals(["pending", "sent", "dismissed"]);
export type ThreadGuestMessageStatus = typeof ThreadGuestMessageStatus.Type;

export const ThreadGuestMessage = Schema.Struct({
  id: GuestMessageId,
  text: Schema.String,
  status: ThreadGuestMessageStatus,
  submittedAt: IsoDateTime,
  /** Who wrote it. Absent on messages from one-time links, which had one guest. */
  guest: Schema.optional(GuestShareGuest),
  /** The thread's attachments, deleted if the message is dismissed. Absent on older messages. */
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
});
export type ThreadGuestMessage = typeof ThreadGuestMessage.Type;

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /** The guest address (`host[:port]`) the link points at. Guest routes require it to still serve. */
  host: TrimmedNonEmptyString,
  relayUrl: Schema.optional(TrimmedNonEmptyString),
  /** The host's own endpoint for this link on that relay. */
  relayEndpointId: Schema.optional(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  /** Absent on a one-time link from before links stayed on. Such a link no longer opens. */
  permission: Schema.optional(GuestShareAccess),
  /** Set with `send`: when the link falls back to `suggest`. */
  sendUntil: Schema.optional(IsoDateTime),
  messages: Schema.Array(ThreadGuestMessage),
  /** Bytes of files guests sent since `send` was turned on. Sent messages are trimmed, so it is kept apart. */
  directAttachmentBytes: Schema.optional(Schema.Number),
  /** Only apps from before links stayed on read these two. */
  expiresAt: IsoDateTime,
  guestName: Schema.NullOr(TrimmedNonEmptyString),
});
export type ThreadGuestShare = typeof ThreadGuestShare.Type;

/** What the link lets its guests do at `nowMs`, or null when nobody can open it. */
export function guestShareAccess(
  share: Pick<ThreadGuestShare, "permission" | "sendUntil"> | null | undefined,
  nowMs: number,
): GuestShareAccess | null {
  if (!share?.permission) return null;
  return share.permission === "send" && !(nowMs < Date.parse(share.sendUntil ?? ""))
    ? "suggest"
    : share.permission;
}

export const pendingGuestMessageCount = (share: ThreadGuestShare | null | undefined): number =>
  share?.messages.filter((message) => message.status === "pending").length ?? 0;

export const GUEST_PAGE_ORIGIN = "https://guest.supaterm.com";

export const GuestShareCreateInput = Schema.Struct({
  viaRelay: Schema.optional(Schema.Boolean),
  threadId: ThreadId,
  access: Schema.optional(GuestShareAccess),
});
export type GuestShareCreateInput = typeof GuestShareCreateInput.Type;

/** Names the share as well as the thread, so an answer never applies to a link that replaced it. */
export const GuestShareTarget = Schema.Struct({ threadId: ThreadId, shareId: GuestShareId });
export type GuestShareTarget = typeof GuestShareTarget.Type;

export const GuestShareLink = Schema.Struct({ url: TrimmedNonEmptyString });

export const GuestShareSetAccessInput = Schema.Struct({
  ...GuestShareTarget.fields,
  access: GuestShareAccess,
});
export type GuestShareSetAccessInput = typeof GuestShareSetAccessInput.Type;

/** Who has the shared thread open now, in the order they came. */
export const GuestSharePresence = Schema.Struct({ guests: Schema.Array(GuestShareGuest) });
export type GuestSharePresence = typeof GuestSharePresence.Type;

export const GuestShareCreateResult = Schema.Struct({
  url: TrimmedNonEmptyString,
  share: ThreadGuestShare,
});
export type GuestShareCreateResult = typeof GuestShareCreateResult.Type;

const GUEST_SHARE_CREATE_MESSAGES = {
  disabled: "Guest links are off. Turn them on in Settings > Labs.",
  policy: "Your organization does not allow this guest link.",
  relay_limit:
    "This host has reached its guest relay limit. Stop sharing another thread and try again.",
  relay_unavailable:
    "Could not reach the guest relay. Check Encrypted Relay in Settings > Connections.",
  connect_unavailable: "Guest links need Tailscale HTTPS. Turn it on in Settings > Connections.",
  thread_unavailable: "This thread cannot be shared.",
  read_failed: "Failed to read the shared thread.",
  changed: "The guest link changed. Try again.",
} as const;

export class GuestShareCreateError extends Schema.TaggedError<GuestShareCreateError>()(
  "GuestShareCreateError",
  {
    reason: Schema.Literals([
      "disabled",
      "policy",
      "relay_unavailable",
      "relay_limit",
      "connect_unavailable",
      "thread_unavailable",
      "read_failed",
      "changed",
    ]),
  },
) {
  override get message(): string {
    return GUEST_SHARE_CREATE_MESSAGES[this.reason];
  }
}

// The name lands in the agent's attribution line, so it must stay one plain line, and the owner
// reads it, so direction overrides cannot make it look like another name.
const NAME_BREAKING_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export const GuestJoinRequest = Schema.Struct({
  credential: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString.check(
    Schema.isMaxLength(GUEST_NAME_MAX_LENGTH),
    Schema.makeFilter((name) => !NAME_BREAKING_CHARACTER.test(name), {
      description: "a single line of text",
    }),
  ),
});
export type GuestJoinRequest = typeof GuestJoinRequest.Type;

/**
 * The fields of a guest message. The page posts them as multipart form data, with each file as a
 * `file` part; text can be empty when files are attached.
 */
export const GuestSubmitRequest = Schema.Struct({
  /** The share the page shows, so a message from a page for a replaced link is refused instead
      of reaching the new one. */
  shareId: GuestShareId,
  text: TrimmedString.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH)),
  /**
   * The page's own id for this message. Sending the same one again, after a reply that never
   * arrived, repeats nothing: the first send stands.
   */
  submissionId: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{8,64}$/))),
});
export type GuestSubmitRequest = typeof GuestSubmitRequest.Type;

/** Stops the run the page shows as active. A run that already ended makes it a no-op. */
export const GuestStopRequest = Schema.Struct({ shareId: GuestShareId, runId: RunId });
export type GuestStopRequest = typeof GuestStopRequest.Type;

/** The two answers a guest may give an approval: both cover this one action and nothing after it. */
export const GuestApprovalDecision = Schema.Literals(["accept", "decline"]);

/** A guest's answer to one request the agent waits on: a decision, or answers to its questions. */
export const GuestRespondRequest = Schema.Struct({
  shareId: GuestShareId,
  requestId: RuntimeRequestId,
  decision: Schema.optional(GuestApprovalDecision),
  answers: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  ),
});
export type GuestRespondRequest = typeof GuestRespondRequest.Type;

/** Keeps a question from lapsing while the guest writes an answer. */
export const GuestHoldRequest = Schema.Struct({
  shareId: GuestShareId,
  requestId: RuntimeRequestId,
});
export type GuestHoldRequest = typeof GuestHoldRequest.Type;

/** A guest's voice recording: 16 kHz mono 16-bit PCM, five minutes at most. */
export const GUEST_VOICE_MAX_BYTES = 16_000 * 2 * 5 * 60;
export const GuestTranscription = Schema.Struct({ text: Schema.String });
export type GuestTranscription = typeof GuestTranscription.Type;

export const GUEST_ROUTE_PREFIX = "/api/guest";
/** The guest page and guest routes name the share they mean with this query parameter. */
export const GUEST_SHARE_PARAM = "share";

/** What joining returns: proof of who this browser joined as. */
export const GuestJoinResult = Schema.Struct({ session: TrimmedNonEmptyString });

/**
 * One session cookie per share, so a guest keeps every link they joined on a host, and a page
 * for one share never acts with another share's session.
 */
export const guestSessionCookieName = (shareId: string) => `supaterm_guest_${shareId}`;
/** Serves one HTML render in the shared thread: `?share=<share id>&item=<turn item id>`. */
export const GUEST_RENDER_ROUTE = `${GUEST_ROUTE_PREFIX}/render`;
/** One item of the shared thread, as an expanded row loads it: `?share=<share id>&item=<id>`. */
export const GUEST_ITEM_ROUTE = `${GUEST_ROUTE_PREFIX}/item`;
/**
 * Older turns of the shared thread, as the owner's "Load earlier turns" pages them:
 * `?share=<share id>&cursor=<history cursor>`.
 */
export const GUEST_HISTORY_ROUTE = `${GUEST_ROUTE_PREFIX}/history`;
/** Server-sent output frames of one command in the shared thread: `?share=<share id>&item=<id>`. */
export const GUEST_COMMAND_OUTPUT_ROUTE = `${GUEST_ROUTE_PREFIX}/command-output`;
/**
 * A file in the shared thread or a guest's waiting message: `?share=<share id>&id=<attachment id>`.
 * Images load inline; other files download.
 */
export const GUEST_ATTACHMENT_ROUTE = `${GUEST_ROUTE_PREFIX}/attachment`;
/**
 * An image file on the host that an agent message in the shared thread embeds:
 * `?share=<share id>&path=<absolute path>`.
 */
export const GUEST_MEDIA_ROUTE = `${GUEST_ROUTE_PREFIX}/media`;

const GuestRelayFile = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(512)),
  contentType: Schema.String.check(Schema.isMaxLength(256)),
  size: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: GUEST_MESSAGE_MAX_ATTACHMENT_BYTES }),
  ),
});

export const GuestRelayRequest = Schema.Union([
  Schema.Struct({ op: Schema.Literal("join"), body: GuestJoinRequest }),
  Schema.Struct({ op: Schema.Literals(["session", "stream"]) }),
  Schema.Struct({ op: Schema.Literal("history"), cursor: Schema.NonEmptyString }),
  Schema.Struct({
    op: Schema.Literals(["item", "command-output", "attachment"]),
    id: Schema.NonEmptyString,
  }),
  Schema.Struct({
    op: Schema.Literal("messages"),
    body: GuestSubmitRequest,
    files: Schema.Array(GuestRelayFile).check(Schema.isMaxLength(GUEST_MESSAGE_MAX_ATTACHMENTS)),
  }),
  Schema.Struct({ op: Schema.Literal("stop"), body: GuestStopRequest }),
  Schema.Struct({ op: Schema.Literal("respond"), body: GuestRespondRequest }),
  Schema.Struct({ op: Schema.Literal("hold"), body: GuestHoldRequest }),
  Schema.Struct({
    op: Schema.Literal("transcribe"),
    size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: GUEST_VOICE_MAX_BYTES })),
  }),
  Schema.Struct({ op: Schema.Literal("media"), path: Schema.NonEmptyString }),
]);
export type GuestRelayRequest = typeof GuestRelayRequest.Type;

/** The first line a guest's browser sends on each relay stream. Only `join` comes without a session. */
export const GuestRelayFrame = Schema.Struct({
  session: Schema.optional(Schema.String.check(Schema.isMaxLength(4096))),
  request: GuestRelayRequest,
});
