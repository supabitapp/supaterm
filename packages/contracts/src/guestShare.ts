import * as Schema from "effect/Schema";

import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "./chatAttachment.ts";
import {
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
export const GUEST_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
/** The owner's limit, less room for the line that tells the agent a guest wrote it. */
export const GUEST_MESSAGE_MAX_LENGTH = PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 200;
export const GUEST_NAME_MAX_LENGTH = 40;
/** Guests have no names. Older clients and older messages still carry one, so this stands in. */
export const GUEST_NAME = "Guest";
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

/** How guests reach the host: through the Encrypted Relay, or over its Tailscale HTTPS address. */
export const GuestShareVia = Schema.Literals(["relay", "tailscale"]);
export type GuestShareVia = typeof GuestShareVia.Type;

/** The page relay links open. It is static: the thread comes from the host, end to end encrypted. */
export const GUEST_SHARE_SITE_URL = "https://share.supaterm.com";

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /** The site (`host[:port]`) the link points at. Guest routes require it to still serve. */
  host: TrimmedNonEmptyString,
  /** Absent on a link from before relay links, which went over Tailscale. */
  via: Schema.optional(GuestShareVia),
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

export const GuestShareCreateInput = Schema.Struct({
  threadId: ThreadId,
  access: Schema.optional(GuestShareAccess),
  via: Schema.optional(GuestShareVia),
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
  connect_unavailable:
    "This guest link needs Tailscale HTTPS. Turn it on in Settings > Connections.",
  relay_off: "This guest link needs the Encrypted Relay. Turn it on in Settings > Connections.",
  relay_unavailable: "The Encrypted Relay did not connect. Try again.",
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
      "connect_unavailable",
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

/** A guest's voice recording: 16 kHz mono 16-bit PCM, five minutes at most. */
export const GUEST_VOICE_MAX_BYTES = 16_000 * 2 * 5 * 60;
export const GuestTranscription = Schema.Struct({ text: Schema.String });
export type GuestTranscription = typeof GuestTranscription.Type;

export const GUEST_ROUTE_PREFIX = "/api/guest";

/** What a guest link carries, all of it in the fragment, which browsers never send to a server. */
export interface GuestLink {
  /** Proves the link to the host: `<share id>.<signature>`. */
  readonly token: string;
  /** The host's share endpoint and the relays that reach it. Absent on a Tailscale link. */
  readonly relay?: {
    readonly endpointId: string;
    /** Empty for a host on Supaterm's relays, which the page looks up by endpoint. */
    readonly relayUrls: ReadonlyArray<string>;
  };
}

export const GUEST_PAGE_PATH = "/guest";

export function formatGuestLink(origin: string, { token, relay }: GuestLink): string {
  const fields = new URLSearchParams({ t: token });
  if (relay !== undefined) {
    fields.set("h", relay.endpointId);
    for (const url of relay.relayUrls) fields.append("r", url);
  }
  return `${origin}${GUEST_PAGE_PATH}#${fields.toString()}`;
}

/** The link a page was opened with, or null for a fragment that is not one. */
export function parseGuestLink(fragment: string): GuestLink | null {
  const fields = new URLSearchParams(fragment.replace(/^#/, ""));
  const token = fields.get("t");
  if (!token || guestLinkShareId(token) === null) return null;
  const endpointId = fields.get("h");
  if (endpointId === null) return { token };
  if (!/^[0-9a-f]{64}$/.test(endpointId)) return null;
  return { token, relay: { endpointId, relayUrls: fields.getAll("r") } };
}

/** The share a token opens. Only names it in the page; the host checks the signature. */
export function guestLinkShareId(token: string): string | null {
  const [shareId, signature, extra] = token.split(".");
  return shareId && signature && extra === undefined ? shareId : null;
}

/** Serves one HTML render in the shared thread: `?item=<turn item id>`. */
export const GUEST_RENDER_ROUTE = `${GUEST_ROUTE_PREFIX}/render`;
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
 * `?path=<absolute path>`.
 */
export const GUEST_MEDIA_ROUTE = `${GUEST_ROUTE_PREFIX}/media`;
