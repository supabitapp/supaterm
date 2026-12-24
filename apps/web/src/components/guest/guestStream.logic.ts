import type { GuestMessageId, NodeId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment } from "@supaterm/contracts/chatAttachment";
import {
  GUEST_ATTACHMENT_ROUTE,
  GUEST_MEDIA_ROUTE,
  GUEST_MESSAGE_MAX_ATTACHMENT_BYTES,
  GUEST_MESSAGE_MAX_ATTACHMENTS,
} from "@supaterm/contracts/guestShare";
import {
  GuestStreamEvent,
  guestRequestAction,
  type GuestShareView,
} from "@supaterm/contracts/guestStream";
import type {
  OrchestrationV2ExecutionNode,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadHistoryPage,
} from "@supaterm/contracts/orchestrationV2";
import { imageMimeType } from "@supaterm/shared/image";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  type PendingApproval,
  type PendingUserInput,
} from "~/session-logic";
import { derivePendingThreadRequests } from "@supaterm/client-runtime/state/thread-requests";
import {
  applyThreadHistoryPage,
  applyThreadStreamItem,
  initialThreadStreamState,
  type ThreadStreamState,
} from "@supaterm/client-runtime/state/thread-stream";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { shallow } from "zustand/vanilla/shallow";

import { oneTimeApprovalOptions } from "../chat/approvalOptions";
import type { GuestFileUrls } from "./guestFiles";

export interface GuestStreamState extends ThreadStreamState {
  readonly view: GuestShareView | null;
  readonly ended: boolean;
}

export const initialGuestStreamState: GuestStreamState = {
  ...initialThreadStreamState,
  view: null,
  ended: false,
};

const decodeGuestStreamEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.toCodecJson(GuestStreamEvent)),
);

/** Returns null for anything the server would never send, so a bad frame is skipped, not fatal. */
export const parseGuestStreamEvent = (data: string): GuestStreamEvent | null =>
  Option.getOrNull(decodeGuestStreamEvent(data));

/** A page of older turns, fetched from `cursor`. */
export type GuestHistoryPageLoaded = {
  readonly type: "history-page";
  readonly cursor: string;
  readonly page: OrchestrationV2ThreadHistoryPage;
};

/**
 * Applies the share's stream: its thread items go through the reducer every stream-only view of a
 * thread shares, and the share's own state is tracked beside it.
 */
export function applyGuestStreamEvent(
  state: GuestStreamState,
  event: GuestStreamEvent | GuestHistoryPageLoaded,
): GuestStreamState {
  switch (event.type) {
    case "history-page": {
      const next = applyThreadHistoryPage(state, event.cursor, event.page);
      return next === state ? state : { ...state, ...next };
    }
    case "view":
      // The page follows the share it names; a view of another one means the link changed.
      if (state.view !== null && state.view.shareId !== event.view.shareId) {
        return { ...state, ended: true };
      }
      return { ...state, view: event.view };
    case "thread": {
      const next = applyThreadStreamItem(state, event.item);
      return next === state ? state : { ...state, ...next };
    }
    case "ended":
      return { ...state, ended: true };
  }
}

/** The requests the agent waits on that a guest whose link lets it send may answer. */
interface GuestRequests {
  /** Oldest first, each with Decline and Approve as its only options. */
  readonly approvals: ReadonlyArray<PendingApproval>;
  /** The oldest set of questions; the next one shows once this one is answered. */
  readonly question: PendingUserInput | null;
}

export const NO_GUEST_REQUESTS: GuestRequests = { approvals: [], question: null };

/**
 * Projects the requests `guestRequestAction` gives the guest, the rule the server answers by. The
 * result keeps its identity until one of those requests changes: every timeline row reads the
 * approvals, and the projection is a new object on each streamed event.
 */
export function createGuestRequestsProjector() {
  let previous: {
    readonly inputs: ReadonlyArray<unknown>;
    readonly result: GuestRequests;
  } | null = null;
  return (
    projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "nodes" | "turnItems">,
    locale: string,
    resolve: MessageResolver,
  ): GuestRequests => {
    let nodes: ReadonlyMap<NodeId, OrchestrationV2ExecutionNode> | null = null;
    const nodeOf = (nodeId: NodeId) => {
      nodes ??= new Map(projection.nodes.map((node) => [node.id, node]));
      return nodes.get(nodeId);
    };
    const runtimeRequests = projection.runtimeRequests.filter(
      (request) => guestRequestAction(request, nodeOf) !== null,
    );
    if (runtimeRequests.length === 0) return NO_GUEST_REQUESTS;
    const requestIds = new Set<string>(runtimeRequests.map((request) => request.id));
    const turnItems = projection.turnItems.filter(
      (item) =>
        (item.type === "approval_request" || item.type === "user_input_request") &&
        requestIds.has(item.requestId),
    );
    const inputs = [locale, ...runtimeRequests, ...turnItems];
    if (previous !== null && shallow(previous.inputs, inputs)) return previous.result;
    const pending = derivePendingThreadRequests({ runtimeRequests, turnItems });
    const result: GuestRequests = {
      approvals: derivePendingApprovals(pending.approvals).map((approval) => ({
        ...approval,
        options: oneTimeApprovalOptions(approval.options, resolve),
      })),
      question: derivePendingUserInputs(pending.userInputs)[0] ?? null,
    };
    previous = { inputs, result };
    return result;
  };
}

/** A guest message that waits behind running work, so it has no row in the transcript yet. */
export interface QueuedGuestMessage {
  readonly id: GuestMessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
}

const NO_QUEUED_MESSAGES: ReadonlyArray<never> = [];

/** The messages guests sent that have not started, oldest first, to show after the transcript. */
export function queuedGuestMessages(
  { runs, messages }: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): ReadonlyArray<QueuedGuestMessage> {
  const waiting = new Set(
    runs
      .filter((run) => run.status === "queued" || run.status === "starting")
      .map((run) => run.userMessageId),
  );
  if (waiting.size === 0) return NO_QUEUED_MESSAGES;
  for (const { item } of items) {
    if (item.type === "user_message") waiting.delete(item.messageId);
  }
  return messages.flatMap((message) => {
    const guest = message.context?.guest;
    return guest === undefined || !waiting.has(message.id)
      ? []
      : [{ id: guest.guestMessageId, text: guest.text, attachments: message.attachments ?? [] }];
  });
}

/** The nearest day, then hours and minutes rounded down but never below one minute before expiry. */
export function formatGuestExpiry(
  expiresAt: string,
  nowMs: number,
  resolve: MessageResolver = mSource,
): string {
  const remainingMs = Date.parse(expiresAt) - nowMs;
  if (remainingMs <= 0) return resolve(msg("Expired"));
  const minutes = Math.max(1, Math.floor(remainingMs / 60_000));
  if (minutes >= 48 * 60)
    return resolve(msg`Link expires in ${{ days: Math.round(minutes / 1440) }}d`);
  return minutes >= 60
    ? resolve(msg`Link expires in ${{ hours: Math.floor(minutes / 60) }}h`)
    : resolve(msg`Link expires in ${{ minutes }}m`);
}

/** Where the guest page loads a file of the shared thread. */
export const guestAttachmentPath = (attachmentId: string) =>
  `${GUEST_ATTACHMENT_ROUTE}?id=${encodeURIComponent(attachmentId)}`;

/** Where the guest page loads an image file on the host that agent message `itemId` embeds. */
export const guestMediaPath = (itemId: string, path: string) =>
  `${GUEST_MEDIA_ROUTE}?item=${encodeURIComponent(itemId)}&path=${encodeURIComponent(path)}`;

/**
 * Why these files cannot go with one message, or null. The server checks the same limits; this
 * only says so before the upload.
 */
export function guestFilesProblem(
  files: ReadonlyArray<Pick<File, "type" | "size">>,
  resolve: MessageResolver = mSource,
): string | null {
  if (files.length > GUEST_MESSAGE_MAX_ATTACHMENTS) {
    return resolve(
      msg`Attach up to ${{ count: GUEST_MESSAGE_MAX_ATTACHMENTS }} files to a message.`,
    );
  }
  if (files.reduce((total, file) => total + file.size, 0) > GUEST_MESSAGE_MAX_ATTACHMENT_BYTES) {
    return resolve(msg("Attached files can total up to 10 MB per message."));
  }
  const unsupported = files.some(
    (file) =>
      file.size === 0 ||
      (file.type.toLowerCase().startsWith("image/") &&
        imageMimeType({ name: "", mimeType: file.type }) === null),
  );
  return unsupported
    ? resolve(msg("This file cannot be attached. Images must be PNG, JPEG, GIF, or WebP."))
    : null;
}

/**
 * Image URLs for the thread's messages, which the timeline shows as previews. The map keeps its
 * identity while its URLs do, because the timeline rebuilds its entries when it changes.
 */
export function createGuestAttachmentUrls() {
  let previousInputs: readonly [unknown, unknown] | null = null;
  let previous: ReadonlyMap<string, string> = new Map();
  return (
    items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
    files: GuestFileUrls,
  ): ReadonlyMap<string, string> => {
    if (previousInputs !== null && shallow(previousInputs, [items, files])) return previous;
    previousInputs = [items, files];
    const next = new Map<string, string>();
    for (const { item } of items) {
      if (item.type !== "user_message") continue;
      for (const attachment of item.attachments) {
        if (attachment.type !== "image") continue;
        const url = files.url(guestAttachmentPath(attachment.id));
        if (url !== undefined) next.set(attachment.id, url);
      }
    }
    if (!shallow(previous, next)) previous = next;
    return previous;
  };
}
