import { renderCodexDirectivesForCopy } from "@supaterm/shared/codexMarkdownDirectives";
import type { MessageId, ThreadPinnedMessage } from "@supaterm/contracts";
import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "@supaterm/shared/assistantCitations";
import { GITHUB_ALERT_MARKER } from "@supaterm/shared/markdownGithubAlerts";
import { markdownScriptNumber } from "~/lib/markdownScriptNumber";
import { parseThreadLinkHref } from "@supaterm/shared/threadLinks";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@supaterm/shared/composerContextReferences";
import type { Blockquote, Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import type { TimelineEntry } from "../../session-logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export interface TimelineMinimapItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
  /** The turn's first pinned message, which may be its prompt. */
  readonly pin: ThreadPinnedMessage | null;
}

export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
  entries: ReadonlyArray<TimelineEntry>,
  pinnedMessages: ReadonlyArray<ThreadPinnedMessage>,
): TimelineMinimapItem[] {
  const turnPins = resolveTurnPins(entries, pinnedMessages);
  const items: TimelineMinimapItem[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message" || row.message.role !== "user") {
      continue;
    }

    const turnPin = turnPins.get(row.message.id);
    items.push({
      id: row.id,
      rowIndex: index,
      userText: isAttachmentOnlyBootstrapPrompt(row.message.text) ? "" : row.message.text,
      assistantText:
        turnPin?.pin.role === "assistant"
          ? turnPin.text
          : resolveFinalAssistantTextForTurn(rows, index),
      pin: turnPin?.pin ?? null,
    });
  }
  return items;
}

// Reads entries rather than rows because a collapsed turn fold hides the
// replies before its final one, and those can be pinned too.
function resolveTurnPins(
  entries: ReadonlyArray<TimelineEntry>,
  pinnedMessages: ReadonlyArray<ThreadPinnedMessage>,
) {
  const turnPins = new Map<MessageId, { pin: ThreadPinnedMessage; text: string }>();
  if (pinnedMessages.length === 0) return turnPins;
  const pinsByMessageId = new Map(pinnedMessages.map((pin) => [pin.messageId, pin]));
  let promptId: MessageId | null = null;
  for (const entry of entries) {
    if (entry.kind !== "message") continue;
    if (entry.message.role === "user") promptId = entry.message.id;
    const pin = pinsByMessageId.get(entry.message.id);
    if (pin && promptId !== null && !turnPins.has(promptId)) {
      turnPins.set(promptId, { pin, text: entry.message.text });
    }
  }
  return turnPins;
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
) {
  let finalAssistantText: string | null = null;
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }
    if (row.message.role === "user") {
      break;
    }
    if (row.message.role === "assistant" && /\S/.test(row.message.text)) {
      finalAssistantText = row.message.text;
    }
  }
  return finalAssistantText;
}

const markdownPreviewParser = unified().use(remarkParse).use(remarkGfm).freeze();
const userMarkdownPreviewParser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .freeze();

const INLINE_PARENT_TYPES = new Set<Nodes["type"]>([
  "paragraph",
  "heading",
  "tableCell",
  "emphasis",
  "strong",
  "delete",
  "link",
  "linkReference",
]);

function stripGithubAlertMarker(blockquote: Blockquote): void {
  const first = blockquote.children[0];
  if (first?.type !== "paragraph") return;
  const opening = first.children[0];
  if (opening?.type !== "text") return;
  const alert = GITHUB_ALERT_MARKER.exec(opening.value);
  if (
    alert &&
    (/[\r\n]$/.test(alert[0]) || first.children.length === 1 || first.children[1]?.type === "break")
  ) {
    opening.value = opening.value.slice(alert[0].length);
  }
}

function markdownNodeText(node: Nodes, options?: { escapeHtml?: boolean }): string {
  if (node.type === "html") {
    if (options?.escapeHtml) return node.value;
    return node.value
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .replace(/<\/?([a-z][\w-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (_, tag: string) =>
        /^(?:address|article|aside|blockquote|br|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|th|thead|tr|ul)$/i.test(
          tag,
        )
          ? " "
          : "",
      );
  }
  if (node.type === "break") return " ";
  if ("value" in node) return node.value;
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  if (!("children" in node)) return "";
  // Footnote markers and the footnote list are not part of the message's prose.
  if (node.type === "footnoteDefinition") return "";
  if (node.type === "blockquote") stripGithubAlertMarker(node);
  const separator = INLINE_PARENT_TYPES.has(node.type) ? "" : " ";
  const parts: string[] = [];
  for (let index = 0; index < node.children.length; index++) {
    const child = node.children[index]!;
    if (!options?.escapeHtml && child.type === "html") {
      const scripted = markdownScriptNumber(node.children, index);
      if (scripted !== null) {
        parts.push(scripted);
        index += 2;
        continue;
      }
    }
    parts.push(markdownNodeText(child, options));
  }
  const text = parts.join(separator);
  // A thread autolink's only text is its URL.
  return node.type === "link" && parseThreadLinkHref(text) !== null ? "a thread" : text;
}

/** Markdown as one line of the text it renders, without markup or link targets. */
export function markdownPlainText(
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
): string {
  const parser = options?.singleTilde === false ? userMarkdownPreviewParser : markdownPreviewParser;
  return markdownNodeText(parser.parse(renderCodexDirectivesForCopy(markdown)), options)
    .replace(/\s+/g, " ")
    .trim();
}

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(
  markdown: string | null,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
) {
  if (markdown === null) return null;
  const compact = markdownPlainText(
    markdown.slice(0, splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500),
    options,
  );
  return compact.length > 0 ? compact : null;
}

// Quote and chip text is literal, so Markdown sees each as a character the message lacks.
function userMessagePreview(text: string) {
  const hidden = new Map<string, string>();
  let code = 0xe000;
  const hide = (literal: string) => {
    while (text.includes(String.fromCharCode(code))) code += 1;
    hidden.set(String.fromCharCode(code), literal.replace(/\s+/g, " ").trim());
    return String.fromCharCode(code++);
  };
  let markdown = replaceComposerContextReferences(text, (reference) => hide(reference.label));
  for (const { source } of collectAssistantCitations(markdown))
    markdown = markdown.replace(source, () => hide(assistantCitationsToPlainText(source)));
  const preview = markdownMinimapPreview(markdown, { escapeHtml: true, singleTilde: false });
  const line = preview?.replace(/[\uE000-\uF8FF]/g, (token) => hidden.get(token) ?? token);
  return line ? line.slice(0, splitsSurrogatePair(line, 1_500) ? 1_499 : 1_500) : null;
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
): TimelineMinimapItem | null {
  return item === null
    ? null
    : {
        ...item,
        userText: item.userText === null ? null : userMessagePreview(item.userText),
        assistantText: markdownMinimapPreview(item.assistantText),
      };
}
