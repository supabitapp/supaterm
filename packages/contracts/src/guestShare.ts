import * as Schema from "effect/Schema";

import { ChatAttachment, PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "./chatAttachment.ts";
import {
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
 * A guest share lets one unauthenticated browser watch a thread and propose
 * messages the owner must send or dismiss. The thread projection holds this public state; the
 * credentials are derived from the share id with a server key and never stored.
 */
export const GUEST_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
/** The owner's limit, less room for the line that names the guest to the agent. */
export const GUEST_MESSAGE_MAX_LENGTH = PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 200;
/** How much of a sent or dismissed message's text the share keeps; the timeline holds a sent one. */
export const GUEST_RESOLVED_TEXT_LENGTH = 2_000;
export const GUEST_NAME_MAX_LENGTH = 40;
export const GUEST_PENDING_MESSAGE_LIMIT = 3;
/** Resolved messages kept so the guest can see what happened to what they sent. */
export const GUEST_RESOLVED_MESSAGE_LIMIT = 20;
/** Files a guest can attach to one message, and their total size. */
export const GUEST_MESSAGE_MAX_ATTACHMENTS = 4;
export const GUEST_MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Total size of the files in a share's waiting messages, so a guest cannot fill the disk. */
export const GUEST_PENDING_ATTACHMENT_BYTES_LIMIT = 20 * 1024 * 1024;
/** Messages a guest sent without the owner that have not started yet. */
export const GUEST_QUEUED_DIRECT_MESSAGE_LIMIT = 3;
/** Total size of the files a guest can send without the owner over one link. */
export const GUEST_DIRECT_ATTACHMENT_BYTES_LIMIT = 100 * 1024 * 1024;

/**
 * What a link lets its guest do. `suggest`: propose messages the owner sends or dismisses.
 * `send`: messages run at once, and the guest may stop the run and answer one-time requests.
 */
export const GuestShareAccess = Schema.Literals(["suggest", "send"]);
export type GuestShareAccess = typeof GuestShareAccess.Type;

export const ThreadGuestMessageStatus = Schema.Literals(["pending", "sent", "dismissed"]);
export type ThreadGuestMessageStatus = typeof ThreadGuestMessageStatus.Type;

export const ThreadGuestMessage = Schema.Struct({
  id: GuestMessageId,
  text: Schema.String,
  status: ThreadGuestMessageStatus,
  submittedAt: IsoDateTime,
  /** The thread's attachments, deleted if the message is dismissed. Absent on older messages. */
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
});
export type ThreadGuestMessage = typeof ThreadGuestMessage.Type;

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /** The guest address (`host[:port]`) the link points at. Guest routes require it to still serve. */
  host: TrimmedNonEmptyString,
  relayUrl: Schema.optional(TrimmedNonEmptyString),
  guestEndpointId: Schema.optional(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** Set once, when the guest redeems the link. */
  guestName: Schema.NullOr(TrimmedNonEmptyString),
  messages: Schema.Array(ThreadGuestMessage),
  /** Absent on a link made before access levels, which lets its guest suggest. */
  access: Schema.optional(GuestShareAccess),
  /** Bytes of files the guest sent without the owner. Sent messages are trimmed, so it is kept apart. */
  directAttachmentBytes: Schema.optional(Schema.Number),
});
export type ThreadGuestShare = typeof ThreadGuestShare.Type;

export const guestShareAccess = (
  share: Pick<ThreadGuestShare, "access"> | null | undefined,
): GuestShareAccess => share?.access ?? "suggest";

export const pendingGuestMessageCount = (share: ThreadGuestShare | null | undefined): number =>
  share?.messages.filter((message) => message.status === "pending").length ?? 0;

export const GUEST_PAGE_ORIGIN = "https://guest.supaterm.com";

export const GuestShareCreateInput = Schema.Struct({
  viaRelay: Schema.optional(Schema.Boolean),
  threadId: ThreadId,
  access: Schema.optional(GuestShareAccess),
});
export type GuestShareCreateInput = typeof GuestShareCreateInput.Type;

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
  changed: "The guest link changed while it was being created.",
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

export const GuestRedeemRequest = Schema.Struct({
  credential: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString.check(
    Schema.isMaxLength(GUEST_NAME_MAX_LENGTH),
    Schema.makeFilter((name) => !NAME_BREAKING_CHARACTER.test(name), {
      description: "a single line of text",
    }),
  ),
});
export type GuestRedeemRequest = typeof GuestRedeemRequest.Type;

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
  Schema.Struct({ op: Schema.Literal("redeem"), body: GuestRedeemRequest }),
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
