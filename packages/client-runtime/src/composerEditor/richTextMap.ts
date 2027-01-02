import type { SkillMeta } from "./richTextDoc.ts";
import { type ResolvedPos, Fragment, Mark, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import { inlineCodeDelimiters } from "@supaterm/shared/composerCodeFence";
import { splitPromptIntoComposerSegments } from "./mentions.ts";
import {
  MARK_NESTING_ORDER,
  MARKDOWN_SOURCE_MARK,
  TIPTAP_TO_MARK,
  RICH_TEXT_DELIMITERS,
  type RichTextMark,
} from "./richText.ts";
import {
  collectComposerContextReferences,
  type ComposerContextReferenceOccurrence,
} from "@supaterm/shared/composerContextReferences";
import { codeBlockSource, LIST_NODE_NAMES, LIST_ITEM_NODE_NAMES } from "./richTextDoc.ts";

function isTrailingLineAfterRule(doc: ProseMirrorNode, index: number): boolean {
  const block = doc.child(index);
  return (
    index === doc.childCount - 1 &&
    index > 0 &&
    block.type.name === "paragraph" &&
    block.content.size === 0 &&
    doc.child(index - 1).type.name === "horizontalRule"
  );
}

export interface RichRun {
  kind: "text" | "token" | "break" | "prefix";
  /** Flat document offset (atoms count 1, markers excluded). */
  flatStart: number;
  docLen: number;
  /** Collapsed cursor length (markers literal, tokens count 1). */
  collapsedLen: number;
  /** Markdown length (tokens expand to their source). */
  mdLen: number;
  /** Marker layout inside text runs. */
  openLen: number;
  closeLen: number;
  /** ProseMirror position of the run start. */
  pmPos: number;
  mdStart: number;
  collapsedStart: number;
  nodeName?: string;
}

// Shared by every caller that serializes the same doc, so it must not be mutated.
export interface RichDocMap {
  readonly value: string;
  readonly runs: ReadonlyArray<Readonly<RichRun>>;
  readonly docLength: number;
  readonly contextIds: ReadonlyArray<string>;
  // Collected once from `value`, so cursor mapping can skip reparsing fenced drafts.
  readonly contextReferences: ReadonlyArray<ComposerContextReferenceOccurrence>;
}

function readAtomSource(node: ProseMirrorNode): string {
  const attrs = node.attrs as Record<string, unknown>;
  switch (node.type.name) {
    case "composer-secret":
    case "composer-mention":
    case "composer-citation":
    case "composer-context-reference":
      return typeof attrs.source === "string" ? attrs.source : "";
    case "composer-skill": {
      const name = typeof attrs.skillName === "string" ? attrs.skillName : "";
      return name ? `$${name}` : "";
    }
    default:
      return "";
  }
}

interface RichAccumulator {
  runs: RichRun[];
  value: string;
  flat: number;
  collapsed: number;
  md: number;
}

function pushBreakRun(acc: RichAccumulator, position?: number): void {
  const previous = acc.runs[acc.runs.length - 1];
  const pmPos = position ?? (previous ? previous.pmPos + previous.docLen : 1);
  // Block boundary: one newline in every coordinate space.
  acc.runs.push({
    kind: "break",
    flatStart: acc.flat,
    docLen: 1,
    collapsedLen: 1,
    mdLen: 1,
    openLen: 0,
    closeLen: 0,
    pmPos,
    mdStart: acc.md,
    collapsedStart: acc.collapsed,
  });
  acc.value += "\n";
  acc.flat += 1;
  acc.collapsed += 1;
  acc.md += 1;
}

function horizontalRuleSource(block: ProseMirrorNode): string {
  const source = (block.attrs as Record<string, unknown>).source;
  return typeof source === "string" && source ? source : "---";
}

// A blank line keeps prose out of a quote or list (lazy continuation) and a dash rule from
// underlining the line above into a setext heading; an empty paragraph already separates them.
function needsBlankLineBetween(blocks: readonly ProseMirrorNode[], index: number): boolean {
  const previous = blocks[index - 1]!;
  const block = blocks[index]!;
  const isEmptyParagraph = (node: ProseMirrorNode | undefined) =>
    node?.type.name === "paragraph" && node.content.size === 0;
  if (LIST_NODE_NAMES.has(previous.type.name)) {
    let next = index;
    while (isEmptyParagraph(blocks[next])) next += 1;
    return blocks[next]?.type.name === "paragraph";
  }
  if (previous.type.name === "blockquote") {
    return block.type.name === "paragraph" && block.content.size > 0;
  }
  if (previous.type.name === "paragraph" && previous.content.size > 0) {
    let next = index;
    while (isEmptyParagraph(blocks[next])) next += 1;
    const marker = String(blocks[next]?.firstChild?.attrs.marker ?? "");
    if (blocks[next]?.type.name === "orderedList" && Number.parseInt(marker, 10) !== 1) return true;
  }
  return (
    block.type.name === "horizontalRule" &&
    previous.type.name === "paragraph" &&
    previous.content.size > 0 &&
    /^-+[ \t]*\r?$/.test(horizontalRuleSource(block))
  );
}

// Blank-line runs own no document characters; offsets clamp to the start of the next block.
function pushBlankLineRun(acc: RichAccumulator, pmPos: number): void {
  acc.runs.push({
    kind: "prefix",
    flatStart: acc.flat,
    docLen: 0,
    collapsedLen: 1,
    mdLen: 1,
    openLen: 0,
    closeLen: 0,
    pmPos,
    mdStart: acc.md,
    collapsedStart: acc.collapsed,
  });
  acc.value += "\n";
  acc.collapsed += 1;
  acc.md += 1;
}

// Moves an offset into a parsed `value` past the blank lines its serialization inserted,
// treating other differences (`__` written as `**`) as same-length rewrites. When the two
// strings do not align that way end to end, the offset is returned unmapped.
export function serializedMarkdownOffset(
  value: string,
  serialized: string,
  offset: number,
): number {
  if (value === serialized) return offset;
  let index = 0;
  let mapped = 0;
  let target = -1;
  while (index < value.length && mapped < serialized.length) {
    if (index === offset && target < 0) target = mapped;
    if (value[index] === serialized[mapped] || serialized[mapped] !== "\n") index += 1;
    mapped += 1;
  }
  if (index !== value.length || mapped !== serialized.length) return offset;
  return target < 0 ? mapped + (offset - index) : target;
}

const normalizedInlineContents = new WeakMap<Fragment, ReturnType<typeof normalizeInlineContent>>();

function normalizeInlineContent(content: Fragment) {
  const children: ProseMirrorNode[] = [];
  content.forEach((child) => {
    if (!child.isText || child.marks.some((mark) => mark.type.name === "code")) {
      children.push(child);
      return;
    }
    // Separate boundary whitespace so delimiters can move past it without
    // changing the document offsets or marks on the visible text.
    const text = child.text!;
    const start = text.length - text.trimStart().length;
    const end = Math.max(start, text.trimEnd().length);
    let offset = 0;
    for (const boundary of [start, end, text.length]) {
      if (boundary > offset) children.push(child.cut(offset, boundary));
      offset = boundary;
    }
  });
  // Emphasis cannot open or close next to whitespace. Retain a whitespace
  // mark only when its range has visible content on both sides.
  for (const mark of MARK_NESTING_ORDER) {
    if (mark === "code") continue;
    for (const direction of [1, -1]) {
      let hasContent = false;
      for (
        let index = direction === 1 ? 0 : children.length - 1;
        index >= 0 && index < children.length;
        index += direction
      ) {
        const child = children[index]!;
        if (
          child.type.name === "hardBreak" ||
          !child.marks.some((item) => item.type.name === mark)
        ) {
          hasContent = false;
        } else if (
          child.isText &&
          !child.marks.some((item) => item.type.name === "code") &&
          /^\s+$/.test(child.text!)
        ) {
          if (!hasContent)
            children[index] = child.mark(child.marks.filter((item) => item.type.name !== mark));
        } else {
          hasContent = true;
        }
      }
    }
  }
  // Longer shared marks surround shorter ones. This keeps both nested
  // formatting and formatting across chips inside a single delimiter pair.
  const markEnds = new Map<RichTextMark, number>();
  const orderedMarks: RichTextMark[][] = [];
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index]!;
    const marks =
      child.type.name === "hardBreak"
        ? []
        : child.marks
            .map((mark) => TIPTAP_TO_MARK[mark.type.name])
            .filter((mark): mark is RichTextMark => Boolean(mark));
    for (const mark of MARK_NESTING_ORDER) {
      if (!marks.includes(mark)) markEnds.delete(mark);
      else if (!markEnds.has(mark)) markEnds.set(mark, index);
    }
    orderedMarks[index] = marks.sort(
      (a, b) =>
        markEnds.get(b)! - markEnds.get(a)! ||
        MARK_NESTING_ORDER.indexOf(a) - MARK_NESTING_ORDER.indexOf(b),
    );
  }
  for (let index = 1; index < orderedMarks.length; index += 1) {
    const marks = orderedMarks[index]!;
    const retained: RichTextMark[] = [];
    for (const mark of orderedMarks[index - 1]!) {
      if (!marks.includes(mark)) break;
      retained.push(mark);
    }
    orderedMarks[index] = [...retained, ...marks.filter((mark) => !retained.includes(mark))];
  }
  return { children, orderedMarks };
}

const SINGLE_TICK = { open: RICH_TEXT_DELIMITERS.code, close: RICH_TEXT_DELIMITERS.code };

function appendInlineRuns(
  container: ProseMirrorNode,
  contentStart: number,
  acc: RichAccumulator,
): void {
  const content = container.content;
  const cacheable = content.childCount > 1 || Boolean(content.firstChild?.marks.length);
  const cached = cacheable ? normalizedInlineContents.get(content) : undefined;
  const normalized = cached ?? normalizeInlineContent(content);
  if (cacheable && !cached) normalizedInlineContents.set(content, normalized);
  const { children, orderedMarks } = normalized;
  const commonLength = (left: RichTextMark[], right: RichTextMark[]) => {
    let index = 0;
    while (index < left.length && left[index] === right[index]) index += 1;
    return index;
  };
  let code = SINGLE_TICK;
  let inlineOffset = 0;
  children.forEach((child, index) => {
    const pmPos = contentStart + inlineOffset;
    inlineOffset += child.nodeSize;
    if (child.type.name === "hardBreak") {
      pushBreakRun(acc, pmPos);
      return;
    }
    const marks = orderedMarks[index]!;
    const source = child.isText ? child.text! : readAtomSource(child);
    const opening = marks.slice(commonLength(marks, orderedMarks[index - 1] ?? []));
    if (opening.includes("code")) {
      // A single code span can cross text nodes and inline chips.
      const depth = marks.indexOf("code");
      let span = source;
      for (let next = index + 1; next < children.length; next++) {
        if (commonLength(marks, orderedMarks[next]!) <= depth) break;
        const node = children[next]!;
        span += node.isText ? node.text! : readAtomSource(node);
      }
      // Only an edge backtick or a lone interior backtick conflicts with a single-tick span.
      const needsFence = span.startsWith("`") || span.endsWith("`") || /[^`]`[^`]/.test(span);
      code = needsFence ? inlineCodeDelimiters(span) : SINGLE_TICK;
    }
    const open = opening
      .map((mark) => (mark === "code" ? code.open : RICH_TEXT_DELIMITERS[mark]))
      .join("");
    const close = marks
      .slice(commonLength(marks, orderedMarks[index + 1] ?? []))
      .reverse()
      .map((mark) => (mark === "code" ? code.close : RICH_TEXT_DELIMITERS[mark]))
      .join("");
    const docLen = child.isText ? source.length : 1;
    const mdText = open + source + close;
    const collapsedLen = open.length + docLen + close.length;
    acc.runs.push({
      kind: child.isText ? "text" : "token",
      flatStart: acc.flat,
      docLen,
      collapsedLen,
      mdLen: mdText.length,
      openLen: open.length,
      closeLen: close.length,
      pmPos,
      mdStart: acc.md,
      collapsedStart: acc.collapsed,
      ...(child.isText ? {} : { nodeName: child.type.name }),
    });
    acc.value += mdText;
    acc.flat += docLen;
    acc.collapsed += collapsedLen;
    acc.md += mdText.length;
  });
  // Empty paragraphs have an editable position even though they emit no text.
  if (children.length === 0) {
    acc.runs.push({
      kind: "text",
      flatStart: acc.flat,
      docLen: 0,
      collapsedLen: 0,
      mdLen: 0,
      openLen: 0,
      closeLen: 0,
      pmPos: contentStart,
      mdStart: acc.md,
      collapsedStart: acc.collapsed,
    });
  }
}

function listItemPrefix(item: ProseMirrorNode, empty: boolean): string {
  const attrs = item.attrs as Record<string, unknown>;
  const indent = typeof attrs.indent === "string" ? attrs.indent : "";
  if (item.type.name === "taskItem") {
    const markerSpace = typeof attrs.markerSpace === "string" ? attrs.markerSpace : " ";
    const contentSpace =
      typeof attrs.contentSpace === "string"
        ? attrs.contentSpace || (empty ? "" : " ")
        : empty
          ? ""
          : " ";
    return `${indent}-${markerSpace}[${attrs.checked === true ? "x" : " "}]${contentSpace}`;
  }
  const marker = typeof attrs.marker === "string" && attrs.marker ? attrs.marker : "-";

  const space =
    typeof attrs.space === "string" ? attrs.space || (empty ? "" : " ") : empty ? "" : " ";
  return `${indent}${marker}${space}`;
}

function walkList(list: ProseMirrorNode, listStart: number, acc: RichAccumulator): void {
  let itemPos = listStart + 1;
  let firstItem = true;
  list.content.forEach((item) => {
    // Sibling items are separated by one newline in every coordinate space.
    if (!firstItem) pushBreakRun(acc);
    firstItem = false;
    const itemContentStart = itemPos + 1;
    const first = item.firstChild;
    // A copied slice that starts in a nested list keeps the parent item without its paragraph.
    if (first?.type.name === "paragraph") {
      const prefix = listItemPrefix(item, first.content.childCount === 0);
      acc.runs.push({
        kind: "prefix",
        flatStart: acc.flat,
        docLen: 0,
        collapsedLen: prefix.length,
        mdLen: prefix.length,
        openLen: 0,
        closeLen: 0,
        pmPos: itemContentStart + 1,
        mdStart: acc.md,
        collapsedStart: acc.collapsed,
      });
      acc.value += prefix;
      acc.collapsed += prefix.length;
      acc.md += prefix.length;
    }
    let childPos = itemContentStart;
    let firstBlock = true;
    item.content.forEach((child) => {
      if (!firstBlock) pushBreakRun(acc);
      firstBlock = false;
      if (LIST_NODE_NAMES.has(child.type.name)) {
        walkList(child, childPos, acc);
      } else if (child.type.name === "paragraph") {
        appendInlineRuns(child, childPos + 1, acc);
      }
      childPos += child.nodeSize;
    });
    itemPos += item.nodeSize;
  });
}

function appendCodeBlockRun(
  block: ProseMirrorNode,
  pmPos: number,
  followed: boolean,
  acc: RichAccumulator,
): void {
  const { open, content, close } = codeBlockSource(block, followed);
  const pieces = content
    ? splitPromptIntoComposerSegments(content).map((segment) =>
        segment.type === "text"
          ? { length: segment.text.length, collapsedLen: segment.text.length }
          : { length: segment.source.length, collapsedLen: 1 },
      )
    : [{ length: 0, collapsedLen: 0 }];
  let offset = 0;
  pieces.forEach((piece, index) => {
    const openLen = index === 0 ? open.length : 0;
    const closeLen = index === pieces.length - 1 ? close.length : 0;
    const collapsedLen = openLen + piece.collapsedLen + closeLen;
    const mdLen = openLen + piece.length + closeLen;
    acc.runs.push({
      kind: "text",
      flatStart: acc.flat,
      docLen: piece.length,
      collapsedLen,
      mdLen,
      openLen,
      closeLen,
      pmPos: pmPos + offset,
      mdStart: acc.md,
      collapsedStart: acc.collapsed,
      nodeName: "codeBlock",
    });
    offset += piece.length;
    acc.flat += piece.length;
    acc.collapsed += collapsedLen;
    acc.md += mdLen;
  });
  acc.value += open + content + close;
}

function walkBlockquote(quote: ProseMirrorNode, quoteStart: number, acc: RichAccumulator): void {
  const attrs = quote.attrs as Record<string, unknown>;
  const prefix = typeof attrs.prefix === "string" ? attrs.prefix : "> ";
  let childPos = quoteStart + 1;
  let firstLine = true;
  quote.content.forEach((child) => {
    if (!firstLine) pushBreakRun(acc);
    firstLine = false;
    acc.runs.push({
      kind: "prefix",
      flatStart: acc.flat,
      docLen: 0,
      collapsedLen: prefix.length,
      mdLen: prefix.length,
      openLen: 0,
      closeLen: 0,
      pmPos: childPos + 1,
      mdStart: acc.md,
      collapsedStart: acc.collapsed,
    });
    acc.value += prefix;
    acc.collapsed += prefix.length;
    acc.md += prefix.length;
    if (child.type.name === "paragraph") appendInlineRuns(child, childPos + 1, acc);
    childPos += child.nodeSize;
  });
}

export function serializeSelection(doc: ProseMirrorNode, from: number, to: number): string {
  const slice = doc.slice(from, to);
  const $from = doc.resolve(from);
  let depth = $from.sharedDepth(to);
  let content: Fragment | ProseMirrorNode = slice.content;
  if (slice.content.firstChild?.isInline) {
    content = doc.type.schema.nodes.paragraph!.create(null, slice.content);
  } else {
    while (depth > 0) {
      const shared = $from.node(depth);
      content = shared.copy(Fragment.from(content));
      if (!LIST_ITEM_NODE_NAMES.has(shared.type.name)) break;
      depth -= 1;
    }
  }
  const { runs, value } = serializeEditorDoc(doc.type.create(null, content));
  // Nothing of the first block is selected when the selection starts at its end, so skip its markers.
  const { parent, parentOffset } = $from;
  const start =
    parent.isTextblock && parentOffset > 0 && parentOffset === parent.content.size
      ? (runs.find((run) => run.kind === "break")?.mdStart ?? 0)
      : 0;
  if (!endsBeforeMarkedText(doc.resolve(to))) return value.slice(start);
  // Nothing of the last block is selected, so keep the line break before it but not its markers.
  const lineBreak = runs.findLast((run) => run.kind === "break");
  return value.slice(start, lineBreak ? lineBreak.mdStart + lineBreak.mdLen : undefined);
}

function endsBeforeMarkedText($to: ResolvedPos): boolean {
  const { parent } = $to;
  if (!parent.isTextblock || parent.content.size === 0 || $to.parentOffset > 0) return false;
  return $to.depth > 1 || parent.type.name !== "paragraph";
}

// Docs are immutable, and one keystroke serializes the same doc from the marker
// plugin, onUpdate, and onSelectionUpdate.
const serializedDocs = new WeakMap<ProseMirrorNode, RichDocMap>();

export function serializeEditorDoc(doc: ProseMirrorNode): RichDocMap {
  let map = serializedDocs.get(doc);
  if (!map) {
    map = serializeDoc(doc);
    serializedDocs.set(doc, map);
  }
  return map;
}

function serializeDoc(doc: ProseMirrorNode): RichDocMap {
  const acc: RichAccumulator = { runs: [], value: "", flat: 0, collapsed: 0, md: 0 };
  const blocks: ProseMirrorNode[] = [];
  doc.content.forEach((node) => {
    blocks.push(node);
  });

  let pmBlockStart = 0;
  blocks.forEach((block, blockIndex) => {
    if (blockIndex > 0 && !isTrailingLineAfterRule(doc, blockIndex)) pushBreakRun(acc);
    if (blockIndex > 0 && needsBlankLineBetween(blocks, blockIndex)) {
      pushBlankLineRun(acc, pmBlockStart + 1);
    }
    if (LIST_NODE_NAMES.has(block.type.name)) {
      walkList(block, pmBlockStart, acc);
    } else if (block.type.name === "codeBlock") {
      appendCodeBlockRun(block, pmBlockStart + 1, blockIndex < blocks.length - 1, acc);
    } else if (block.type.name === "blockquote") {
      walkBlockquote(block, pmBlockStart, acc);
    } else if (block.type.name === "heading") {
      const attrs = block.attrs as Record<string, unknown>;
      const level = typeof attrs.level === "number" ? attrs.level : 1;
      const space = typeof attrs.space === "string" ? attrs.space : " ";
      const prefix = `${"#".repeat(level)}${space}`;
      acc.runs.push({
        kind: "prefix",
        flatStart: acc.flat,
        docLen: 0,
        collapsedLen: prefix.length,
        mdLen: prefix.length,
        openLen: 0,
        closeLen: 0,
        pmPos: pmBlockStart + 1,
        mdStart: acc.md,
        collapsedStart: acc.collapsed,
      });
      acc.value += prefix;
      acc.collapsed += prefix.length;
      acc.md += prefix.length;
      appendInlineRuns(block, pmBlockStart + 1, acc);
    } else if (block.type.name === "horizontalRule") {
      const source = horizontalRuleSource(block);
      acc.runs.push({
        kind: "prefix",
        flatStart: acc.flat,
        docLen: 0,
        collapsedLen: source.length,
        mdLen: source.length,
        openLen: 0,
        closeLen: 0,
        pmPos: pmBlockStart + block.nodeSize,
        mdStart: acc.md,
        collapsedStart: acc.collapsed,
      });
      acc.value += source;
      acc.collapsed += source.length;
      acc.md += source.length;
    } else if (block.type.name === "paragraph") {
      appendInlineRuns(block, pmBlockStart + 1, acc);
    }
    pmBlockStart += block.nodeSize;
  });

  const contextReferences = collectComposerContextReferences(acc.value);
  return {
    value: acc.value,
    runs: acc.runs,
    docLength: acc.flat,
    contextIds: Array.from(new Set(contextReferences.map((reference) => reference.contextId))),
    contextReferences,
  };
}

function runOwnsOffset(run: RichRun, flatOffset: number): boolean {
  const end = run.flatStart + run.docLen;
  return flatOffset < end || (flatOffset === end && run.nodeName === "codeBlock");
}

export function flatToMarkdown(map: RichDocMap, flatOffset: number): number {
  const bounded = Math.max(0, Math.min(flatOffset, map.docLength));
  for (const run of map.runs) {
    if (runOwnsOffset(run, bounded)) {
      if (run.kind === "text" || run.kind === "token") {
        return run.mdStart + run.openLen + (bounded - run.flatStart);
      }
      return run.mdStart + (bounded - run.flatStart);
    }
  }
  const last = map.runs[map.runs.length - 1];
  return last ? last.mdStart + last.mdLen : 0;
}

export function flatToPm(map: RichDocMap, flatOffset: number): number {
  const bounded = Math.max(0, Math.min(flatOffset, map.docLength));
  for (const run of map.runs) {
    if (bounded < run.flatStart + run.docLen) {
      return run.pmPos + (bounded - run.flatStart);
    }
  }
  const last = map.runs[map.runs.length - 1];
  if (!last) return 1;
  return last.pmPos + last.docLen;
}

export function pmToFlat(map: RichDocMap, pmPos: number): number {
  for (const run of map.runs) {
    if (pmPos >= run.pmPos && pmPos <= run.pmPos + run.docLen) {
      // A position on a chip's trailing edge belongs after the chip.
      if (run.kind === "token" && pmPos === run.pmPos + run.docLen) {
        return run.flatStart + run.docLen;
      }
      return run.flatStart + Math.min(pmPos - run.pmPos, run.docLen);
    }
  }
  // A paragraph boundary position belongs to the newline between paragraphs.
  let best = 0;
  for (const run of map.runs) {
    if (run.pmPos <= pmPos) best = run.flatStart + run.docLen;
  }
  return Math.max(0, Math.min(best, map.docLength));
}

// A styled edge is a single document position. The caret gets two stops there, picked by stored
// marks, so a pasted `**bold**` at the start of a line can still be typed in front of.

// Shown Markdown source has real characters at its edges, so it needs no extra stop.
function styleMarks(marks: readonly Mark[]): readonly Mark[] {
  return marks.filter((mark) => mark.type.name !== MARKDOWN_SOURCE_MARK);
}

function styledEdge(state: EditorState) {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.inlineContent) return null;
  const before = styleMarks($from.nodeBefore?.marks ?? Mark.none);
  const after = styleMarks($from.nodeAfter?.marks ?? Mark.none);
  if (Mark.sameSet(before, after)) return null;
  return { before, after, current: styleMarks(state.storedMarks ?? $from.marks()) };
}

/** True when the caret sits on a styled edge and types with the marks before it. */
export function caretTakesMarksBefore(state: EditorState): boolean {
  const edge = styledEdge(state);
  return edge !== null && Mark.sameSet(edge.current, edge.before);
}

/**
 * Moves the caret to the other stop of the styled edge it sits on, toward
 * `direction`. Returns null when there is no stop to take, so the arrow key
 * moves the caret as usual.
 */
export function stepCaretAcrossStyledEdge(
  state: EditorState,
  direction: -1 | 1,
): Transaction | null {
  const edge = styledEdge(state);
  if (!edge) return null;
  // Marks the user toggled by hand (neither stop) are theirs: move as usual.
  if (!Mark.sameSet(edge.current, edge.before) && !Mark.sameSet(edge.current, edge.after)) {
    return null;
  }
  const target = direction === -1 ? edge.before : edge.after;
  if (Mark.sameSet(edge.current, target)) return null;
  return state.tr.setStoredMarks(target);
}

export interface SkillChipReplacement {
  from: number;
  to: number;
  node: ProseMirrorNode;
}

/**
 * Use the same Markdown token boundaries as draft restoration. Apply edits
 * last-first so positions stay valid and unrelated citation nodes keep their keys.
 */
export function skillChipReplacements(
  doc: ProseMirrorNode,
  skillLabelFor: (name: string) => SkillMeta | null,
): SkillChipReplacement[] {
  const schema = doc.type.schema;
  const skillType = schema.nodes["composer-skill"];
  if (!skillType) return [];
  const replacements: SkillChipReplacement[] = [];
  doc.descendants((node, pos) => {
    if (node.type !== skillType) return;
    const name = typeof node.attrs.skillName === "string" ? node.attrs.skillName : "";
    if (name && !skillLabelFor(name)) {
      replacements.push({
        from: pos,
        to: pos + node.nodeSize,
        node: schema.text(readAtomSource(node), node.marks),
      });
    }
  });
  const map = serializeEditorDoc(doc);
  let end = 0;
  let runIndex = 0;
  for (const segment of splitPromptIntoComposerSegments(map.value, map.contextReferences)) {
    const start = end;
    end += segment.type === "text" ? segment.text.length : segment.source.length;
    if (segment.type !== "skill") continue;
    const meta = skillLabelFor(segment.name);
    if (!meta) continue;
    // Segments and runs are both contiguous in Markdown order, so only this run can hold the token.
    while (runIndex < map.runs.length) {
      const { mdStart, mdLen } = map.runs[runIndex]!;
      if (mdStart + mdLen > start) break;
      runIndex += 1;
    }
    const run = map.runs[runIndex];
    // Only text needs converting; an existing chip is a token run.
    if (
      !run ||
      run.kind !== "text" ||
      run.nodeName === "codeBlock" ||
      start < run.mdStart + run.openLen ||
      end > run.mdStart + run.openLen + run.docLen
    ) {
      continue;
    }
    const from = run.pmPos + (start - run.mdStart - run.openLen);
    replacements.push({
      from,
      to: from + segment.source.length,
      node: skillType.create(
        { skillName: segment.name, skillLabel: meta.label, skillDescription: meta.description },
        null,
        doc.nodeAt(from)?.marks,
      ),
    });
  }
  return replacements.sort((left, right) => right.from - left.from);
}

export function markdownToFlat(map: RichDocMap, markdownOffset: number): number {
  for (const run of map.runs) {
    if (markdownOffset < run.mdStart + run.mdLen) {
      if (run.kind === "prefix") return run.flatStart;
      if (run.kind === "text" || run.kind === "token") {
        const within = markdownOffset - run.mdStart;
        if (within <= run.openLen) return run.flatStart;
        // A chip is one document position however long its source is.
        if (run.kind === "token" || within >= run.openLen + run.docLen) {
          return run.flatStart + run.docLen;
        }
        return run.flatStart + (within - run.openLen);
      }
      return run.flatStart + (markdownOffset - run.mdStart);
    }
  }
  return map.docLength;
}
