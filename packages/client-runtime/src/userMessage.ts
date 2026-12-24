import type { ScheduledTaskId } from "@supaterm/contracts/baseSchemas";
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
import { filePreviewKind } from "@supaterm/shared/filePreview";
import { imageMimeType } from "@supaterm/shared/image";
import { isFileQuoteReviewComment } from "@supaterm/shared/reviewCommentFormat";
import { videoMimeType } from "@supaterm/shared/video";

export function fileQuotePreview(record: ReviewCommentContextRecord) {
  // A selection within an excerpt can have a zero-based index relative to that excerpt.
  const firstLine = Number(/^L(\d+)/u.exec(record.rangeLabel)?.[1]) || record.startIndex + 1;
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

/** Text and sender label for a user-role message. */
export function resolveUserMessagePresentation(message: {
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
      scheduledTaskId: message.scheduledTaskId,
    };
  }
  return {
    // The agent needs words to start a turn; people sent only the attachments.
    text: isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text,
    attribution:
      message.createdBy !== "agent"
        ? null
        : message.creationSource === "server"
          ? "supaterm"
          : "agent",
    scheduledTaskId: undefined,
  };
}

type GroupableUserMessage = Parameters<typeof resolveUserMessagePresentation>[0] & {
  readonly inputIntent?: OrchestrationV2UserMessageInputIntent;
};

export function isSteerIntent(intent: OrchestrationV2UserMessageInputIntent | undefined) {
  return intent === "steer" || intent === "promoted_queued_to_steer";
}

/** What the label on a user message says about its delivery, or null for no label. */
export function resolveUserMessageDelivery(input: {
  readonly intent: OrchestrationV2UserMessageInputIntent | undefined;
  readonly status: OrchestrationV2TurnItem["status"] | undefined;
  readonly continuesSteer: boolean;
}): {
  readonly isSteer: boolean;
  readonly state: "unread" | "cancelled" | "failed" | "delivered";
} | null {
  const isSteer = isSteerIntent(input.intent);
  // A queued message whose turn could not start is failed.
  if (input.status === "failed") return { isSteer, state: "failed" };
  if (!isSteer) return null;
  if (input.status === "cancelled") return { isSteer, state: "cancelled" };
  if (input.continuesSteer) return null;
  return { isSteer, state: input.status === "pending" ? "unread" : "delivered" };
}

export function resolveUserMessageGrouping(
  message: GroupableUserMessage | undefined,
  previous: GroupableUserMessage | undefined,
  next: GroupableUserMessage | undefined,
) {
  const isOwnMessage = (value: GroupableUserMessage | undefined) =>
    value?.role === "user" && resolveUserMessagePresentation(value).attribution === null;
  const groupedWithPrevious = isOwnMessage(message) && isOwnMessage(previous);
  return {
    groupedWithPrevious,
    groupedWithNext: isOwnMessage(message) && isOwnMessage(next),
    continuesSteer:
      groupedWithPrevious &&
      isSteerIntent(message?.inputIntent) &&
      isSteerIntent(previous?.inputIntent),
  };
}
