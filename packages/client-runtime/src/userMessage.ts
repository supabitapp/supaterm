import { msg, part, plural, type M } from "gt-i18n";
import type { RunId, ScheduledTaskId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment, ChatFileAttachment } from "@supaterm/contracts/chatAttachment";
import type {
  ComposerContextRecord,
  GuestMessageAttribution,
  OrchestrationMessageContext,
  ReviewCommentContextRecord,
} from "@supaterm/contracts/composerContext";
import type {
  OrchestrationV2Actor,
  OrchestrationV2CreationSource,
  OrchestrationV2TurnItem,
  OrchestrationV2UserMessageInputIntent,
} from "@supaterm/contracts/orchestrationV2";
import {
  collectComposerContextReferences,
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@supaterm/shared/composerContextReferences";
import { composerPreviewWithCitations } from "@supaterm/shared/composerPreview";
import { filePreviewKind } from "@supaterm/shared/filePreview";
import { imageMimeType } from "@supaterm/shared/image";
import { trimMessageText } from "@supaterm/shared/messageText";
import {
  isFileQuoteReviewComment,
  isFileReviewSectionId,
} from "@supaterm/shared/reviewCommentFormat";
import { splitTriageMessage } from "@supaterm/shared/triagePrompt";
import { videoMimeType } from "@supaterm/shared/video";
import { linkPastedSecretReferences } from "./secretRequest.ts";

export function queuedMessagePreview(text: string) {
  return isAttachmentOnlyBootstrapPrompt(text)
    ? ""
    : trimMessageText(composerPreviewWithCitations(linkPastedSecretReferences(text).text));
}

// Only a list, heading or quote marker on every line. A marker with text after it is real Markdown.
const BARE_MARKERS = /^(?:(?: {0,3}(?:[-+*]|>+|#{1,6}|\d{1,9}[.)]))?[ \t]*(?:\r?\n|$))+$/;

/** Markdown draws a message like "1." or "#" as an empty block, so its markers are escaped. */
export function withLiteralBareMarkers(text: string): string {
  return BARE_MARKERS.test(text) ? text.replace(/[-+*>#.)]+/g, "\\$&") : text;
}

export function fileCommentFirstLine(
  record: Pick<ReviewCommentContextRecord, "rangeLabel" | "startIndex">,
): number {
  // A selection within an excerpt can have a zero-based index relative to that excerpt.
  return Number(/^L(\d+)/u.exec(record.rangeLabel)?.[1]) || record.startIndex + 1;
}

/** Where a comment on a file points, or null for a comment on a diff or pull request. */
export function commentedFileTarget(
  record: Pick<ReviewCommentContextRecord, "sectionId" | "filePath" | "rangeLabel" | "startIndex">,
): { readonly path: string; readonly line: number } | null {
  return isFileReviewSectionId(record.sectionId)
    ? { path: record.filePath, line: fileCommentFirstLine(record) }
    : null;
}

export function fileQuotePreview(record: ReviewCommentContextRecord) {
  const firstLine = fileCommentFirstLine(record);
  const lines = record.diff.split(/\r?\n/, 2).map((text, offset) => ({
    number: firstLine + offset,
    text,
  }));
  return {
    lines,
    code: lines.some((line) => line.text.length > 1_000)
      ? null
      : lines.map((line) => line.text).join("\n"),
  };
}

export function splitUserMessageFileQuotes(
  source: string,
  records?: readonly ComposerContextRecord[],
) {
  const quotes: { record: ReviewCommentContextRecord; start: number }[] = [];
  if (!records?.some((record) => record.kind === "review-comment")) {
    return { text: source, quotes };
  }
  let text = "";
  let cursor = 0;
  for (const ref of collectComposerContextReferences(source)) {
    if (ref.kind !== "review-comment") continue;
    const record = records.find((item) => item.contextId === ref.contextId);
    if (
      record?.kind !== "review-comment" ||
      !("sectionId" in record) ||
      record.pullRequest ||
      !isFileQuoteReviewComment(record)
    ) {
      continue;
    }
    quotes.push({ record, start: ref.start });
    text += source.slice(cursor, ref.start);
    cursor = ref.end;
    if (source[cursor] === " " && (!text || text.endsWith(" "))) cursor++;
  }
  return { text: text + source.slice(cursor), quotes };
}

export function resolveUserMessageFileCards(message: {
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly context?: OrchestrationMessageContext | undefined;
}): ReadonlyArray<ChatFileAttachment> | null {
  const files = message.attachments.filter(
    (attachment): attachment is ChatFileAttachment =>
      attachment.type === "file" &&
      imageMimeType(attachment) === null &&
      videoMimeType(attachment) === null &&
      filePreviewKind(attachment) !== "audio",
  );
  if (files.length === 0 || files.length !== message.attachments.length) return null;
  const fileIds = new Set(files.map((file) => file.id));
  const remaining = replaceComposerContextReferences(message.text, (reference) => {
    const record = message.context?.records.find((item) => item.contextId === reference.contextId);
    return reference.kind === "file" &&
      record?.kind === "file" &&
      "attachmentId" in record &&
      fileIds.has(record.attachmentId)
      ? ""
      : reference.label || reference.kind;
  });
  return remaining.trim() === "" ? files : null;
}

const MOVED_MESSAGE_ID = /^thread:import:[0-9a-f]+:\d+$/;

/** Text and sender label for a user-role message. */
export function resolveUserMessagePresentation(message: {
  readonly id?: string;
  readonly role: string;
  readonly text: string;
  readonly createdBy?: OrchestrationV2Actor;
  readonly creationSource?: OrchestrationV2CreationSource;
  readonly scheduledTaskId?: ScheduledTaskId | undefined;
  readonly context?: { readonly guest?: GuestMessageAttribution | undefined } | undefined;
}): {
  readonly text: string;
  readonly attribution: "automation" | "agent" | "supaterm" | "guest" | null;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
} {
  if (message.role !== "user") {
    return { text: message.text, attribution: null, scheduledTaskId: undefined };
  }
  // The stored text says for the agent that a guest wrote it; people see the guest's own words.
  const guest = message.context?.guest;
  if (guest !== undefined) {
    return {
      text: guest.text,
      attribution: "guest",
      scheduledTaskId: undefined,
    };
  }
  if (message.scheduledTaskId !== undefined) {
    return {
      text: message.text,
      attribution: "automation",
      scheduledTaskId: MOVED_MESSAGE_ID.test(message.id ?? "")
        ? undefined
        : message.scheduledTaskId,
    };
  }
  const text = splitTriageMessage(message.text)?.text ?? message.text;
  return {
    // The agent needs words to start a turn; people sent only the attachments.
    text: isAttachmentOnlyBootstrapPrompt(text) ? "" : text,
    attribution:
      message.createdBy !== "agent"
        ? null
        : message.creationSource === "server"
          ? "supaterm"
          : "agent",
    scheduledTaskId: undefined,
  };
}

type DeliveryStatus = OrchestrationV2TurnItem["status"] | undefined;

type GroupableUserMessage = {
  readonly message: Parameters<typeof resolveUserMessagePresentation>[0] & {
    readonly inputIntent?: OrchestrationV2UserMessageInputIntent | undefined;
    readonly runId: RunId | null;
  };
  readonly status: DeliveryStatus;
};

export function isSteerIntent(intent: OrchestrationV2UserMessageInputIntent | undefined) {
  return intent === "steer" || intent === "promoted_queued_to_steer";
}

export function isUndeliveredUserMessage(status: DeliveryStatus) {
  return status === "pending" || status === "failed" || status === "cancelled";
}

const ungrouped = { groupedWithPrevious: false, groupedWithNext: false, steerCount: 1 };

export function resolveUserMessageGrouping(
  index: number,
  rowAt: (index: number) => GroupableUserMessage | undefined,
  breakBefore?: (index: number) => boolean,
) {
  const ownMessage = (at: number) => {
    const row = rowAt(at);
    return row?.message.role === "user" &&
      resolveUserMessagePresentation(row.message).attribution === null
      ? row
      : undefined;
  };
  const row = ownMessage(index);
  if (!row) return ungrouped;
  const steer = isSteerIntent(row.message.inputIntent);
  const joins = (at: number) => {
    const other = ownMessage(at);
    if (!other || steer !== isSteerIntent(other.message.inputIntent)) return false;
    return (
      !steer ||
      ((row.status === "pending" || row.status === "completed") &&
        row.status === other.status &&
        row.message.runId !== null &&
        row.message.runId === other.message.runId)
    );
  };
  const groupedWithNext = !breakBefore?.(index + 1) && joins(index + 1);
  const groupedWithPrevious = !breakBefore?.(index) && joins(index - 1);
  let steerCount = 1;
  if (steer && groupedWithNext) steerCount = 0;
  else if (steer && groupedWithPrevious) {
    steerCount = 2;
    while (
      index >= steerCount &&
      !breakBefore?.(index - steerCount + 1) &&
      joins(index - steerCount)
    )
      steerCount++;
  }
  return { groupedWithPrevious, groupedWithNext, steerCount };
}

export function resolveUserMessageDelivery(
  intent: OrchestrationV2UserMessageInputIntent | undefined,
  status: DeliveryStatus,
  count: number,
  resolve: M,
) {
  if (status === "failed") {
    return { state: "failed" as const, label: resolve(msg("Not sent")) };
  }
  if (!isSteerIntent(intent) || count === 0) return null;
  if (status === "cancelled") {
    return {
      state: "cancelled" as const,
      label: resolve(msg({ context: "steer status" })`Cancelled`),
      detail: resolve(
        msg("Stopped before the agent confirmed reading this. It may not have been delivered."),
      ),
    };
  }
  if (status === "pending") {
    return {
      state: "unread" as const,
      label: resolve(
        msg`${plural({ count }, { "=1": "Steer waiting to be read", other: part`${{ count }} steers waiting to be read` })}`,
      ),
      detail: resolve(
        msg("The agent reads steers between steps, after a running command finishes."),
      ),
    };
  }
  const label = resolve(
    msg`${plural({ count }, { "=1": "Steer", other: part`${{ count }} steers` })}`,
  );
  return {
    state: "steer" as const,
    label,
    detail:
      count === 1 && intent === "promoted_queued_to_steer"
        ? resolve(msg("Originally queued, then promoted to steer the active turn"))
        : undefined,
  };
}
