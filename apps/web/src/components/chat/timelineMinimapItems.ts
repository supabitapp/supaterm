import { renderCodexDirectivesForCopy } from "@supaterm/shared/codexMarkdownDirectives";
import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "@supaterm/shared/assistantCitations";
import {
  GITHUB_ALERT_MARKER,
  githubAlertMarkerWrittenAt,
} from "@supaterm/shared/markdownGithubAlerts";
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
import { composerModelMentionsToPlainText } from "@supaterm/client-runtime/composerModelMentions";

import type { ThreadPinnedMessage } from "@supaterm/contracts/orchestrationV2";
import type { TimelineEntry } from "../../session-logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export type KnowsModel = (instanceId: string, model: string) => boolean;

interface ModelChips {
  readonly catalog: () => KnowsModel;
  knowsModel?: KnowsModel;
  readonly unfinished: Nodes | undefined;
  bracketed?: boolean;
}

export interface TimelineMinimapItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
  /** The turn's pinned messages, oldest first. */
  readonly pins: ReadonlyArray<ThreadPinnedMessage>;
}

export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
  entries: ReadonlyArray<TimelineEntry> = [],
  pins: ReadonlyArray<ThreadPinnedMessage> = [],
): TimelineMinimapItem[] {
  const items: (TimelineMinimapItem & { pins: ThreadPinnedMessage[] })[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message" || row.message.role !== "user") {
      continue;
    }

    items.push({
      id: row.id,
      rowIndex: index,
      userText: isAttachmentOnlyBootstrapPrompt(row.message.text) ? "" : row.message.text,
      assistantText: resolveFinalAssistantTextForTurn(rows, index),
      pins: [],
    });
  }
  if (pins.length === 0) return items;
  // Entries, not rows: a finished turn folds its earlier messages out of the rows.
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const pinsByMessageId = new Map(pins.map((pin) => [pin.messageId, pin]));
  let turn: (typeof items)[number] | undefined;
  for (const entry of entries) {
    if (entry.kind !== "message") continue;
    turn = itemsById.get(entry.id) ?? turn;
    const pin = pinsByMessageId.get(entry.message.id);
    if (pin) turn?.pins.push(pin);
  }
  return items;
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

function stripGithubAlertMarker(blockquote: Blockquote, source: string): void {
  const first = blockquote.children[0];
  if (first?.type !== "paragraph") return;
  const opening = first.children[0];
  if (opening?.type !== "text") return;
  const alert = GITHUB_ALERT_MARKER.exec(opening.value);
  if (
    alert &&
    githubAlertMarkerWrittenAt(source, opening.position?.start.offset) &&
    (/[\r\n]$/.test(alert[0]) || first.children.length === 1 || first.children[1]?.type === "break")
  ) {
    opening.value = opening.value.slice(alert[0].length);
  }
}

function isInlineImage(node: Nodes): boolean {
  if (node.type === "image" || node.type === "imageReference") return true;
  if (node.type !== "link" && node.type !== "linkReference") return false;
  const children = node.children.filter(
    (child) => child.type !== "text" || child.value.trim() !== "",
  );
  const child = children[0];
  return children.length === 1 && (child?.type === "image" || child?.type === "imageReference");
}

function markdownNodeText(
  node: Nodes,
  source: string,
  options?: { escapeHtml?: boolean },
  chips?: ModelChips,
  chipped = false,
): string {
  if (node.type === "text") {
    if (!chips || !chipped) return node.value;
    const { value } = node;
    const cut = chips.unfinished !== undefined;
    const bracketed = chips.bracketed;
    if (cut) chips.bracketed ||= value.includes("[");
    return composerModelMentionsToPlainText(value, (_source, { instanceId, model, start }) =>
      !bracketed &&
      !(cut && value.lastIndexOf("[", start) !== -1) &&
      (chips.knowsModel ??= chips.catalog())(instanceId, model)
        ? model
        : undefined,
    );
  }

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
  if (node.type === "blockquote") stripGithubAlertMarker(node, source);
  const inside = node === chips?.unfinished ? undefined : chips;
  const chipParent = node.type === "paragraph" || node.type === "tableCell";
  const chipsText =
    chipParent || (chipped && node.type !== "link" && node.type !== "linkReference");
  if (inside && chipParent) inside.bracketed = false;
  const inline = INLINE_PARENT_TYPES.has(node.type);
  const parts: string[] = [];
  if (node.type === "listItem" && typeof node.checked === "boolean") {
    parts.push(node.checked ? "[x]" : "[ ]");
  }
  let afterLabeledImage = false;
  for (let index = 0; index < node.children.length; index++) {
    const child = node.children[index]!;
    if (!options?.escapeHtml && child.type === "html") {
      const scripted = markdownScriptNumber(node.children, index);
      if (scripted !== null) {
        parts.push(scripted);
        afterLabeledImage = false;
        index += 2;
        continue;
      }
    }
    const value = markdownNodeText(child, source, options, inside, chipsText);
    const image = inline && isInlineImage(child);
    // Labels of neighbouring badge images get a space; an empty image neither adds nor breaks one.
    if (image && value === "") continue;
    parts.push(image && afterLabeledImage ? ` ${value}` : value);
    afterLabeledImage = image;
  }
  const text = parts.join(inline ? "" : " ");
  // A thread autolink's only text is its URL.
  return node.type === "link" && parseThreadLinkHref(text) !== null ? "a thread" : text;
}

interface MarkdownPreviewOptions {
  escapeHtml?: boolean;
  singleTilde?: boolean;
}

function readMarkdownText(
  markdown: string,
  options?: MarkdownPreviewOptions,
  catalog?: () => KnowsModel,
  truncated = false,
) {
  const parser = options?.singleTilde === false ? userMarkdownPreviewParser : markdownPreviewParser;
  const source = renderCodexDirectivesForCopy(markdown).replace(/^\uFEFF/, "");
  const tree = parser.parse(source);
  const unfinished = truncated ? tree.children.at(-1) : undefined;
  return markdownNodeText(tree, source, options, catalog && { catalog, unfinished })
    .replace(/\s+/g, " ")
    .trim();
}

export function markdownPlainText(markdown: string, options?: MarkdownPreviewOptions): string {
  return readMarkdownText(markdown, options);
}

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(
  markdown: string | null,
  catalog: (() => KnowsModel) | undefined,
  options?: MarkdownPreviewOptions,
) {
  if (markdown === null) return null;
  const end = splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500;
  const compact = readMarkdownText(markdown.slice(0, end), options, catalog, markdown.length > end);
  return compact.length > 0 ? compact : null;
}

// Quote and chip text is literal, so Markdown sees each as a character the message lacks.
function userMessagePreview(text: string, catalog: (() => KnowsModel) | undefined) {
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
  const preview = markdownMinimapPreview(markdown, catalog, {
    escapeHtml: true,
    singleTilde: false,
  });
  const line = preview?.replace(/[\uE000-\uF8FF]/g, (token) => hidden.get(token) ?? token);
  return line ? line.slice(0, splitsSurrogatePair(line, 1_500) ? 1_499 : 1_500) : null;
}

export function resolveTimelineMinimapPreview<
  Item extends Pick<TimelineMinimapItem, "userText" | "assistantText">,
>(item: Item | null, catalog?: () => KnowsModel): Item | null {
  return item === null
    ? null
    : {
        ...item,
        userText: item.userText === null ? null : userMessagePreview(item.userText, catalog),
        assistantText: markdownMinimapPreview(item.assistantText, catalog),
      };
}
