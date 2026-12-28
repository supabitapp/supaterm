// Match paths by the shape of the printed location; a rule for one tool's output does not belong here.

import { parseFileUrlHref, resolvePathLinkTarget } from "@supaterm/shared/fileLinks";
import { isMacPlatform } from "@supaterm/shared/keybindings";
import { SCRIPT_PUNCTUATION } from "@supaterm/shared/markdownLinks";
import { unescapeShellPath } from "@supaterm/shared/path";

export type TerminalLinkKind = "url" | "path";

export interface TerminalLinkMatch {
  kind: TerminalLinkKind;
  text: string;
  start: number;
  end: number;
}

export interface TerminalBufferLineLike {
  readonly isWrapped?: boolean;
  translateToString(trimRight?: boolean): string;
}

export interface WrappedTerminalLinkLineSegment {
  bufferLineNumber: number;
  text: string;
  startIndex: number;
  endIndex: number;
}

export interface WrappedTerminalLinkLine {
  text: string;
  segments: ReadonlyArray<WrappedTerminalLinkLineSegment>;
}

// Persian and other scripts join letters with zero-width characters.
const WORD = String.raw`\p{L}\p{M}\p{N}_\u200C\u200D`;
const URL_PATTERN = new RegExp(
  String.raw`https?://(?:[${WORD}\-.~:/?#@!$&*+,;=%]|\([^\s()]*\)|\[[^\s[\]]*\])+(?<![.,:;!?*])`,
  "giu",
);
const FILE_URL_PATTERN = /file:\/\/[^\s"'`<>()]+(?<![.,:;!?*])/giu;

const NAME_CHAR = String.raw`[${WORD}.~@$+\-]`;
const NO_NAME_BEFORE = String.raw`(?<![${WORD}.~@$+\-/\\])`;
// Route folders such as `[id]` and `(home)` are part of a path; `a.ts[4]` and `a.ts(3,7)` are not.
const ROUTE_PART = String.raw`(?:\[{1,2}[${WORD}.\-]+\]{1,2}(?=[${WORD}./\\\-])|\([${WORD}.\-]+\)(?=[/\\]))`;
// Next.js puts `(.)`, `(..)` or `(...)` in front of the folder name of an intercepting route.
const INTERCEPT = String.raw`(?:(?:\(\.{1,3}\)){1,9}(?=[${WORD}\-([]))?`;
const PATH_CHAR = String.raw`(?:[${WORD}.~@$+\-#=%]|${ROUTE_PART})`;
const EXTENSION = String.raw`\.\p{L}[${WORD}]*`;
const LINE_AND_COLUMN = String.raw`(?::\d+){0,2}`;
const PATH_END = String.raw`(?:(?<!\.)|(?<=[/\\]\.{1,2}))`;
// `dir/file`, `/dir`, `~/dir`, `../..` or `C:\dir`, or a lone `file.ext` that a position follows.
const pathPattern = (start: string, nameChar: string, pathChar: string, end: string) =>
  new RegExp(
    String.raw`${start}(${INTERCEPT}${ROUTE_PART}?)(?:(?:[A-Za-z]:|${nameChar}+)?(?:[/\\]${INTERCEPT}${pathChar}+)+${end}|${nameChar}*${EXTENSION}(?=:\d|\(\d+[,:)]|[,:]?(?: on)? line \d))${LINE_AND_COLUMN}`,
    "gu",
  );
const PATH_PATTERN = pathPattern(NO_NAME_BEFORE, NAME_CHAR, PATH_CHAR, PATH_END);
// A full-width mark can be part of a name, as in `notes（draft）.md`, or prose around it.
const MARK = `(?:${SCRIPT_PUNCTUATION.source})`;
const MARKED_END = String.raw`${PATH_END}(?<![，、；：،؛]|\p{Sentence_Terminal})`;
const MARKED_START = `${NO_NAME_BEFORE}(?<!${MARK})`;
const MARKED_PATTERN = pathPattern(
  MARKED_START,
  `(?:${NAME_CHAR}|${MARK})`,
  `(?:${PATH_CHAR}|${MARK})`,
  MARKED_END,
);
const EXTENSION_BEFORE_MARK_PATTERN = new RegExp(`^.*${EXTENSION}(?=${MARK})`, "u");
// Shells print an unquoted path with a backslash before each space, quote, bracket and operator.
const ESCAPED_CHAR = String.raw`\\[ \t'"\\()[\]{}<>|&;$\x60!*?#~^=,]`;
const SHELL_CHAR = `(?:${ESCAPED_CHAR}|${PATH_CHAR}|${MARK})`;
const ESCAPED_PATTERN = new RegExp(
  String.raw`${MARKED_START}(?<!\\.)${SHELL_CHAR}*(?:/${SHELL_CHAR}+)+${MARKED_END}${LINE_AND_COLUMN}`,
  "gu",
);
const QUOTED_PATTERN = new RegExp(
  String.raw`(?<![${WORD}])(["'\x60])((?:(?!\1).)*?(?:[/\\](?:(?!\1).)*|${EXTENSION}${LINE_AND_COLUMN}))\1(?![${WORD}])`,
  "gu",
);
// An unquoted path from a root may hold spaces, up to its file extension.
const spacedPattern = (after: string) =>
  new RegExp(
    String.raw`${NO_NAME_BEFORE}(?:[A-Za-z]:|~|\.{1,2})?[/\\](?:[^\s:"'\x60<>|]| (?=[\p{L}\p{N}([]))+?${EXTENSION}(?=${after})${LINE_AND_COLUMN}`,
    "gu",
  );
const SPACED_PATTERN = spacedPattern(String.raw`\.?(?:[\s:,;()\]]|$)`);
const SPACED_BEFORE_MARK_PATTERN = spacedPattern(MARK);
// `(3,7)`, `(3:7)` or `(3)`, or `, line 3`, ` on line 3` and `: line 3`, right after a path.
const POSITION_AFTER_PATH_PATTERN =
  /^(?:\((\d+)(?:[,:] ?(\d+))?\)|["'`]?[,:]?(?: on)? line (\d+)\b)/u;

/** The links on a line. Matches may overlap; the first one that names a file is the link. */
export function extractTerminalLinks(line: string): TerminalLinkMatch[] {
  const links: TerminalLinkMatch[] = [];
  for (const { 0: text, index: start } of line.matchAll(URL_PATTERN))
    links.push({ kind: "url", text, start, end: start + text.length });
  const marked = SCRIPT_PUNCTUATION.test(line);
  for (const { 0: match, index: start } of line.matchAll(FILE_URL_PATTERN)) {
    const mark = match.search(SCRIPT_PUNCTUATION);
    for (const url of mark === -1 ? [match] : [match, match.slice(0, mark)]) {
      const text = url.replace(/:(\d+)(?::(\d+))?$/u, (_, row: string, column?: string) =>
        column ? `#L${row}C${column}` : `#L${row}`,
      );
      links.push({ kind: "path", text, start, end: start + url.length });
    }
  }
  const urls = [...links];
  const addPath = (path: string, start: number, name = path) => {
    const end = start + path.length;
    if (urls.some((url) => start < url.end && url.start < end)) return;
    const position = /:\d+$/u.test(path) ? null : POSITION_AFTER_PATH_PATTERN.exec(line.slice(end));
    const row = position?.[1] ?? position?.[3];
    const column = position?.[2];
    const text = `${name}${row ? `:${row}` : ""}${column ? `:${column}` : ""}`;
    if (marked && links.some((link) => link.start === start && link.text === text)) return;
    links.push({ kind: "path", text, start, end });
  };
  if (line.includes("\\"))
    for (const { 0: path, index } of line.matchAll(ESCAPED_PATTERN)) {
      const name = unescapeShellPath(path);
      if (name === path) continue;
      addPath(path, index, name);
      const [beforeMark] = EXTENSION_BEFORE_MARK_PATTERN.exec(path) ?? [];
      if (beforeMark) addPath(beforeMark, index, unescapeShellPath(beforeMark));
    }
  // `PATH_PATTERN` already finds a quoted `dir/file` without these characters.
  for (const { 2: path = "", index } of line.matchAll(QUOTED_PATTERN))
    if (/[ ,']/u.test(path) || !/[/\\]/u.test(path)) addPath(path, index + 1);
  for (const { 0: path, index } of line.matchAll(SPACED_PATTERN))
    if (path.includes(" ")) addPath(path, index);
  if (marked) {
    for (const { 0: path, index } of line.matchAll(SPACED_BEFORE_MARK_PATTERN))
      if (path.includes(" ")) addPath(path, index);
    for (const { 0: path, index } of line.matchAll(MARKED_PATTERN)) {
      if (!SCRIPT_PUNCTUATION.test(path)) continue;
      addPath(path, index);
      const [beforeMark] = EXTENSION_BEFORE_MARK_PATTERN.exec(path) ?? [];
      if (beforeMark) addPath(beforeMark, index);
    }
  }
  for (const { 0: path, 1: folder, index } of line.matchAll(PATH_PATTERN)) {
    addPath(path, index);
    // It may be a tag instead, as in `[ERROR]src/a.ts`.
    if (folder) addPath(path.slice(folder.length), index + folder.length);
  }
  return links;
}

export function isTerminalUrl(value: string): boolean {
  return /^https?:\/\//iu.test(value);
}

/**
 * Explicit OSC 8 targets may be `file://` URIs; everything else is a path relative to `cwd`.
 * `hostname` is the terminal's environment's, which producers such as GNU `ls` put in the URI, and
 * `homeDirectory` its home, which `~/` paths name.
 * A URI's path is the exact filename, so only its `#L12C3` hash is a position.
 */
export function resolveTerminalLinkTarget(
  text: string,
  cwd: string,
  hostname?: string,
  homeDirectory?: string,
): string {
  const fileUrl = /^file:\/\//iu.test(text) ? parseFileUrlHref(text, hostname) : null;
  if (!fileUrl) return resolvePathLinkTarget(text, cwd, homeDirectory);
  // Keep URI identity until consumers decode the filename, separately from its position.
  const uri = new URL(text);
  if (!fileUrl.path.startsWith("\\")) uri.hostname = "";
  return uri.href;
}

export function collectWrappedTerminalLinkLine(
  bufferLineNumber: number,
  getLine: (bufferLineIndex: number) => TerminalBufferLineLike | null | undefined,
): WrappedTerminalLinkLine | null {
  const anchorLine = getLine(bufferLineNumber - 1);
  if (!anchorLine) return null;

  let startBufferLineNumber = bufferLineNumber;
  let startLine = anchorLine;

  while (startBufferLineNumber > 1 && startLine.isWrapped) {
    const previousLine = getLine(startBufferLineNumber - 2);
    if (!previousLine) return null;
    startBufferLineNumber -= 1;
    startLine = previousLine;
  }

  const segments: WrappedTerminalLinkLineSegment[] = [];
  let nextStartIndex = 0;
  let currentBufferLineNumber = startBufferLineNumber;

  while (true) {
    const currentLine = getLine(currentBufferLineNumber - 1);
    if (!currentLine) break;

    const nextLine = getLine(currentBufferLineNumber);
    const hasWrappedContinuation = nextLine?.isWrapped === true;
    const text = currentLine.translateToString(!hasWrappedContinuation);

    segments.push({
      bufferLineNumber: currentBufferLineNumber,
      text,
      startIndex: nextStartIndex,
      endIndex: nextStartIndex + text.length,
    });
    nextStartIndex += text.length;

    if (!hasWrappedContinuation) break;
    currentBufferLineNumber += 1;
  }

  return {
    text: segments.map((segment) => segment.text).join(""),
    segments,
  };
}

export function isTerminalLinkActivation(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey">,
  platform = typeof navigator === "undefined" ? "" : navigator.platform,
): boolean {
  if (platform.length === 0) return false;
  return isMacPlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}
