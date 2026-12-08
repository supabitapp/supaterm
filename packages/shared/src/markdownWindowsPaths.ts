import { unified, type Processor } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { decodeString } from "micromark-util-decode-string";
import { isWindowsAbsolutePath } from "./path.ts";

interface DestinationToken {
  readonly start: { readonly offset?: number };
  readonly end: { readonly offset?: number };
}

interface DestinationCompileContext {
  readonly stack: ReadonlyArray<{ readonly type: string; url?: string }>;
  resume(): string;
  sliceSerialize(token: DestinationToken): string;
}

// A drive path that has not reached whitespace yet: `C:`, `C:\Users\me`, `C:/work`.
export const UNFINISHED_DRIVE_PATH = /(?:^|\W)[A-Za-z]:(?:[\\/]\S*)?$/;

interface EscapeCompileContext {
  readonly stack: ReadonlyArray<{
    readonly type: string;
    children?: Array<{ type: string; value?: string }>;
  }>;
}

const WHITESPACE = /\s/g;
// Text nodes only grow by appending while parsing, so each one is scanned for whitespace once.
const wordScans = new WeakMap<object, { scannedTo: number; wordStart: number }>();

function keepWindowsPathEscape(this: EscapeCompileContext) {
  const text = this.stack.at(-1)?.children?.at(-1);
  if (text?.type !== "text" || text.value === undefined) return;
  let scan = wordScans.get(text);
  if (!scan) wordScans.set(text, (scan = { scannedTo: 0, wordStart: 0 }));
  WHITESPACE.lastIndex = scan.scannedTo;
  while (WHITESPACE.exec(text.value)) scan.wordStart = WHITESPACE.lastIndex;
  // A prose path cannot cross whitespace, so preceding words cannot affect this escape.
  const end = text.value.length - 1;
  if (UNFINISHED_DRIVE_PATH.test(text.value.slice(scan.wordStart, end))) {
    text.value = `${text.value.slice(0, end)}\\${text.value.slice(end)}`;
  } else if (text.value[end] === ":") {
    // An escaped colon (`C\:`) opts out of drive-path escaping for later escapes in this word.
    scan.wordStart = text.value.length;
  }
  scan.scannedTo = text.value.length;
}

function keepWindowsProsePathEscape(this: EscapeCompileContext) {
  // Destinations, titles, and labels are buffered in a fragment.
  if (this.stack.at(-1)?.type !== "fragment") keepWindowsPathEscape.call(this);
}

/**
 * Keeps escapes inside drive paths in prose only, for parsers that already escape Windows
 * destinations themselves. Prose paths end at whitespace: past that, nothing tells a path
 * from a sentence, and `C:\x and \*this\*` must still read `*this*`.
 */
export function remarkKeepWindowsProsePaths(this: Processor) {
  // oxlint-disable-next-line no-this-in-exported-function -- unified binds the processor when installing plugins.
  (this.data().fromMarkdownExtensions ??= []).push({
    exit: { characterEscape: keepWindowsProsePathEscape },
  });
}

export function remarkKeepWindowsPathDestinations(
  this: Processor,
  capture?: (
    authored: string,
    token: DestinationToken,
    node: DestinationCompileContext["stack"][number],
  ) => void,
) {
  function keepDestination(this: DestinationCompileContext, token: DestinationToken) {
    const decoded = this.resume();
    const authored = this.sliceSerialize(token);
    const windows = isWindowsAbsolutePath(authored);
    const node = this.stack.at(-1);
    if (node) {
      node.url = windows ? decodeString(authored.replaceAll("\\", "\\\\")) : decoded;
      if (windows) capture?.(authored, token, node);
    }
  }
  // oxlint-disable-next-line no-this-in-exported-function -- unified binds the processor when installing plugins.
  const data = this.data();
  (data.fromMarkdownExtensions ??= []).push({
    exit: {
      resourceDestinationString: keepDestination,
      definitionDestinationString: keepDestination,
      characterEscape: keepWindowsPathEscape,
    },
  });
}

const parser = unified().use(remarkParse).use(remarkGfm);

// Escapes authored Windows destinations so Markdown keeps their backslashes. Already escaped
// output would be escaped twice.
export function markdownWithAuthoredWindowsPaths(markdown: string): string {
  // `>` covers a destination continued on a blockquote line.
  if (!/\](?:\(|:)[\s>]*<?(?:[A-Za-z]:[\\/]|\\\\)/.test(markdown)) return markdown;
  // remark-parse omits one initial BOM from its source offsets, so they index the text after it.
  const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
  let source = markdown.slice(bom.length);
  const edits: Array<{ start: number; end: number; content: string; node: object }> = [];
  const tree = parser()
    .use(remarkKeepWindowsPathDestinations, (authored, token, node) => {
      const start = token.start.offset;
      const end = token.end.offset;
      if (start === undefined || end === undefined) return;
      if (!authored.includes("\\") || /[<>]/.test(authored)) return;
      const escaped = authored.replaceAll("\\", "\\\\");
      // A bare destination ends at an unescaped `)`, so wrap it to keep `\)` inside.
      const content = source[start - 1] === "<" ? escaped : `<${escaped}>`;
      edits.push({ start, end, content, node });
    })
    .parse(markdown);
  const retainedNodes = new Set<object>();
  const visit = (node: {
    readonly type: string;
    readonly children?: ReadonlyArray<{ readonly type: string }>;
  }) => {
    retainedNodes.add(node);
    node.children?.forEach(visit);
  };
  visit(tree);
  for (const edit of edits
    .filter((edit) => retainedNodes.has(edit.node))
    .sort((left, right) => right.start - left.start)) {
    source = source.slice(0, edit.start) + edit.content + source.slice(edit.end);
  }
  return bom + source;
}
