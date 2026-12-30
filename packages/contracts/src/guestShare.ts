import * as Schema from "effect/Schema";

import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "./chatAttachment.ts";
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
 * A guest share opens one thread to everyone who has its link, in any browser. The thread
 * projection holds this public state; the token in the link is derived from the share id with a
 * server key and never stored.
 */
export const GuestShareDuration = Schema.Literals(["hour", "day", "week"]);
export type GuestShareDuration = typeof GuestShareDuration.Type;
export const GUEST_SHARE_TTL_MS = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
} as const satisfies Record<GuestShareDuration, number>;
/** The owner's limit, less room for the line that tells the agent a guest wrote it. */
export const GUEST_MESSAGE_MAX_LENGTH = PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 200;
export const GUEST_NAME_MAX_LENGTH = 40;
/** Guests have no names. Only clients from before share links show this one. */
export const GUEST_NAME = "Share link";
/** Files a guest can attach to one message, and their total size. */
export const GUEST_MESSAGE_MAX_ATTACHMENTS = 4;
export const GUEST_MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Guest messages over one link that have not started yet. */
export const GUEST_QUEUED_MESSAGE_LIMIT = 10;
/** Total size of the files guests can send over one link, so they cannot fill the disk. */
export const GUEST_ATTACHMENT_BYTES_LIMIT = 100 * 1024 * 1024;

/**
 * What a link lets its guests do. `view`: read the thread. `send`: also send messages, stop the
 * run and answer one-time requests.
 */
export const GuestShareAccess = Schema.Literals(["view", "send"]);
export type GuestShareAccess = typeof GuestShareAccess.Type;

/** The page links open. It is static: the thread comes from the host, end to end encrypted. */
export const GUEST_SHARE_SITE_URL = "https://share.supaterm.com";

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /** The site (`host[:port]`) the link points at. */
  host: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** Always null and empty now. Clients from before anonymous guests fail to decode without them. */
  guestName: Schema.NullOr(Schema.String),
  messages: Schema.Array(Schema.Json),
  /** Only ever `send`. A link that lets its guests view has none, which every client can read. */
  access: Schema.optional(Schema.Literals(["suggest", "send"])),
  /** Bytes of files guests sent over this link. */
  directAttachmentBytes: Schema.optional(Schema.Number),
});
export type ThreadGuestShare = typeof ThreadGuestShare.Type;

export const guestShareAccess = (
  share: Pick<ThreadGuestShare, "access"> | null | undefined,
): GuestShareAccess => (share?.access === "send" ? "send" : "view");

/** How long the link was made to last, whatever is left of it. */
export function guestShareDuration(
  share: Pick<ThreadGuestShare, "createdAt" | "expiresAt">,
): GuestShareDuration {
  const lastsMs = Date.parse(share.expiresAt) - Date.parse(share.createdAt);
  if (lastsMs < GUEST_SHARE_TTL_MS.day / 2) return "hour";
  return lastsMs < GUEST_SHARE_TTL_MS.week / 2 ? "day" : "week";
}

export const GuestShareCreateInput = Schema.Struct({
  threadId: ThreadId,
  access: Schema.optional(GuestShareAccess),
  /** Unset, the live link keeps its own and a new one lasts a day. */
  duration: Schema.optional(GuestShareDuration),
  /** Asks for this link alone. One that ended or changed fails with `changed`, and none is made. */
  shareId: Schema.optional(GuestShareId),
});
export type GuestShareCreateInput = typeof GuestShareCreateInput.Type;

export const GuestShareCreateResult = Schema.Struct({
  url: TrimmedNonEmptyString,
  share: ThreadGuestShare,
});
export type GuestShareCreateResult = typeof GuestShareCreateResult.Type;

/** Threads with a link that has not expired on the host's clock, used or not. */
export const GuestShareListResult = Schema.Struct({
  shares: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      shareId: GuestShareId,
      title: Schema.String,
      expiresAt: Schema.optionalKey(ThreadGuestShare.fields.expiresAt),
    }),
  ),
});
export type GuestShareListResult = typeof GuestShareListResult.Type;

const GUEST_SHARE_CREATE_MESSAGES = {
  disabled: "Open on another device is off. Turn it on in Settings > Labs.",
  policy: "Your organization does not allow opening threads by link.",
  relay_off: "The link needs the Encrypted Relay. Turn it on in Settings > Sharing & access.",
  relay_unavailable: "The Encrypted Relay did not connect. Try again.",
  thread_unavailable: "This thread cannot be opened by link.",
  read_failed: "Could not create the link. Try again.",
  changed: "The link changed. Try again.",
} as const;

export class GuestShareCreateError extends Schema.TaggedError<GuestShareCreateError>()(
  "GuestShareCreateError",
  {
    reason: Schema.Literals([
      "disabled",
      "policy",
      "relay_off",
      "relay_unavailable",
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

/**
 * The fields of a guest message. The page posts them as multipart form data, with each file as a
 * `file` part; text can be empty when files are attached.
 */
export const GuestSubmitRequest = Schema.Struct({
  text: TrimmedString.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH)),
  /**
   * The page's own id for this message. Sending the same one again, after a reply that never
   * arrived, repeats nothing: the first send stands.
   */
  submissionId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{8,64}$/)),
});
export type GuestSubmitRequest = typeof GuestSubmitRequest.Type;

/** Withdraws a message this link sent that has not started. One that started makes it a no-op. */
export const GuestCancelRequest = Schema.Struct({ messageId: GuestMessageId });
export type GuestCancelRequest = typeof GuestCancelRequest.Type;

/** Stops the run the page shows as active. A run that already ended makes it a no-op. */
export const GuestStopRequest = Schema.Struct({ runId: RunId });
export type GuestStopRequest = typeof GuestStopRequest.Type;

/** The two answers a guest may give an approval: both cover this one action and nothing after it. */
export const GuestApprovalDecision = Schema.Literals(["accept", "decline"]);

/** A guest's answer to one request the agent waits on: a decision, or answers to its questions. */
export const GuestRespondRequest = Schema.Struct({
  requestId: RuntimeRequestId,
  decision: Schema.optional(GuestApprovalDecision),
  answers: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  ),
});
export type GuestRespondRequest = typeof GuestRespondRequest.Type;

/** Keeps a question from lapsing while the guest writes an answer. */
export const GuestHoldRequest = Schema.Struct({
  requestId: RuntimeRequestId,
});
export type GuestHoldRequest = typeof GuestHoldRequest.Type;

export const GUEST_ROUTE_PREFIX = "/api/guest";

/** What a guest link carries, all of it in the fragment, which browsers never send to a server. */
export interface GuestLink {
  /** Proves the link to the host: `<share id>.<signature>`. */
  readonly token: string;
  /** The host's share endpoint. */
  readonly endpointId: string;
  /** Empty for a host on Supaterm's relays, which the page looks up by endpoint. */
  readonly relayUrls: ReadonlyArray<string>;
}

export function formatGuestLink(
  origin: string,
  { token, endpointId, relayUrls }: GuestLink,
): string {
  const fields = new URLSearchParams({ t: token, h: endpointId });
  for (const url of relayUrls) fields.append("r", url);
  return `${origin}/#${fields.toString()}`;
}

/** The link a page was opened with, or null for a fragment that is not one. */
export function parseGuestLink(fragment: string): GuestLink | null {
  const fields = new URLSearchParams(fragment.replace(/^#/, ""));
  const token = fields.get("t");
  const endpointId = fields.get("h");
  if (!token || guestLinkShareId(token) === null) return null;
  if (endpointId === null || !/^[0-9a-f]{64}$/.test(endpointId)) return null;
  return { token, endpointId, relayUrls: fields.getAll("r") };
}

/** The share a token opens. Only names it in the page; the host checks the signature. */
export function guestLinkShareId(token: string): string | null {
  const [shareId, signature, extra] = token.split(".");
  return shareId && signature && extra === undefined ? shareId : null;
}

/** Serves one HTML render in the shared thread: `?item=<turn item id>`. */
export const GUEST_RENDER_ROUTE = `${GUEST_ROUTE_PREFIX}/render`;
/** The skills a message can name, for a link that lets its guests send. */
export const GUEST_SKILLS_ROUTE = `${GUEST_ROUTE_PREFIX}/skills`;
/** One item of the shared thread, as an expanded row loads it: `?item=<id>`. */
export const GUEST_ITEM_ROUTE = `${GUEST_ROUTE_PREFIX}/item`;
/**
 * Older turns of the shared thread, as the owner's "Load earlier turns" pages them:
 * `?cursor=<history cursor>`.
 */
export const GUEST_HISTORY_ROUTE = `${GUEST_ROUTE_PREFIX}/history`;
/** Server-sent output frames of one command in the shared thread: `?item=<id>`. */
export const GUEST_COMMAND_OUTPUT_ROUTE = `${GUEST_ROUTE_PREFIX}/command-output`;
/**
 * A file in the shared thread: `?id=<attachment id>`.
 * Images load inline; other files download.
 */
export const GUEST_ATTACHMENT_ROUTE = `${GUEST_ROUTE_PREFIX}/attachment`;
/**
 * An image file on the host that an agent message in the shared thread embeds:
 * `?item=<message id>&path=<absolute path>`.
 */
export const GUEST_MEDIA_ROUTE = `${GUEST_ROUTE_PREFIX}/media`;
