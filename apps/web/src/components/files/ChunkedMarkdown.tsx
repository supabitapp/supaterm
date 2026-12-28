import { readRenderedFileMarkdown } from "~/components/ChatMarkdown";
import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { useRef, type MouseEvent as ReactMouseEvent, useEffect, useState } from "react";

import {
  decodeMarkdownFragmentId,
  renderedMarkdownFragmentId,
  legacyMarkdownFragmentId,
} from "~/components/chat/markdownFragments";
import { Spinner } from "~/components/ui/spinner";
import { useClientSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { FileMarkdownPreview, fileMarkdownBaseDir } from "./FileMarkdownPreview";
import {
  fileMarkdownFindText,
  FOOTNOTE_REHYPE_PLUGINS,
  fileMarkdownFragments,
  findMarkdownFragment,
  type MarkdownFragment,
  type MarkdownLinkBase,
} from "./FileMarkdownPreview.logic";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";
import { selectRenderedContentOnSelectAll } from "./fileSurfaceChrome";
import { createPositionMemory, previewPositionKey } from "./previewPosition";
import {
  buildMarkdownFootnotesSection,
  findFootnoteRefChunkIndex,
  joinMarkdownChunks,
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  type MarkdownChunk,
  type MarkdownFootnotes,
  type MarkdownFootnotesSection,
  prepareMarkdownChunk,
} from "@supaterm/shared/markdownFileChunks";

const ESTIMATED_LINE_PX = 24;
// The renderer names footnote ids after their labels, and numbers repeated references `-2`, `-3`.
const FOOTNOTE_ID = /^fn(ref)?-(.+)$/;
const REPEATED_REF_LABEL = /^(.+)-(\d+)$/;
const HEADING_TAG = /^H[1-6]$/;

// A piece's shown text for find and its fragment ids, parsed once. Splitting a file again makes
// new chunk and footnote objects, so entries for old text are dropped with them.
const findTextByPiece = new WeakMap<object, { readonly key: string; readonly text: string }>();
const fragmentsByPiece = new WeakMap<
  object,
  { readonly math: boolean; readonly fragments: readonly MarkdownFragment[] }
>();

const savedPositions = createPositionMemory<{
  readonly index: number;
  readonly viewOffset: number;
}>();

type ChunkItem =
  | {
      readonly kind: "chunk";
      readonly index: number;
      readonly start: number;
      readonly chunk: MarkdownChunk;
    }
  | {
      readonly kind: "footnotes";
      readonly index: number;
      readonly section: MarkdownFootnotesSection;
    };

function footnoteTargetIndex(
  footnotes: MarkdownFootnotes,
  footnotesItemIndex: number | null,
  decodedId: string,
): number | null {
  const match = FOOTNOTE_ID.exec(decodedId);
  if (!match) return null;
  const [, isRef, label = ""] = match;
  const firstRef = findFootnoteRefChunkIndex(footnotes, label, 1);
  if (!isRef) return firstRef === null ? null : footnotesItemIndex;
  if (firstRef !== null) return firstRef;
  const repeated = REPEATED_REF_LABEL.exec(label);
  return repeated ? findFootnoteRefChunkIndex(footnotes, repeated[1]!, Number(repeated[2])) : null;
}

// Footnote ids keep their label's percent-encoding and heading ids do not, so both sides decode.
function findScopedFragmentTarget(
  container: HTMLElement,
  normalizedId: string,
): HTMLElement | null {
  for (const element of container.querySelectorAll<HTMLElement>("[id]")) {
    if (renderedMarkdownFragmentId(element.id) === normalizedId) return element;
  }
  return null;
}

/**
 * The virtualized list mounts only some pieces, so a selection that holds all of it copies the
 * file's source in its place, keeping any selected text around it.
 */
function copyEnclosedMarkdown(event: ClipboardEvent, container: HTMLElement, markdown: string) {
  const list = container.firstElementChild;
  const { ownerDocument } = container;
  const selection = ownerDocument.getSelection();
  if (!list || !event.clipboardData || selection?.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const listRange = ownerDocument.createRange();
  listRange.selectNode(list);
  type Point = readonly [Node, number];
  const listStart: Point = [listRange.startContainer, listRange.startOffset];
  const listEnd: Point = [listRange.endContainer, listRange.endOffset];
  const selectionStart: Point = [range.startContainer, range.startOffset];
  const selectionEnd: Point = [range.endContainer, range.endOffset];
  // A span whose end comes before its start collapses to no text.
  const span = (from: Point, to: Point) => {
    const part = ownerDocument.createRange();
    part.setStart(...from);
    part.setEnd(...to);
    return part;
  };
  const startsOutside = range.compareBoundaryPoints(Range.START_TO_START, listRange) <= 0;
  const endsOutside = range.compareBoundaryPoints(Range.END_TO_END, listRange) >= 0;
  // A page-wide Select All in Chromium can end in the last row's text instead of past the list,
  // so a side inside the list counts only if it leaves none of the list's text out. A selection
  // wholly inside the list is left to the rendered pieces.
  if (
    !(startsOutside || endsOutside) ||
    !range.intersectsNode(list) ||
    (!startsOutside && span(listStart, selectionStart).toString().trim()) ||
    (!endsOutside && span(selectionEnd, listEnd).toString().trim())
  ) {
    return;
  }
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  // Selection text keeps the page's line breaks between blocks; Range.toString drops them.
  const textOf = (part: Range) => {
    selection.removeAllRanges();
    selection.addRange(part);
    return selection.toString();
  };
  const text = [
    textOf(span(selectionStart, listStart)),
    markdown,
    textOf(span(listEnd, selectionEnd)),
  ]
    .filter((part) => part.trim())
    .join("\n");
  if (anchorNode && focusNode) {
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }
  event.preventDefault();
  // A rendered piece's own handler may already have written just its part.
  event.clipboardData.clearData();
  event.clipboardData.setData("text/plain", text);
}

// LegendList unmounts rows that leave its draw distance, which moves the start of a selection
// dragged past them. Keep the selected rows, and every row between them, mounted.
function useSelectedRowIndices(container: HTMLElement | null) {
  const [span, setSpan] = useState<readonly [number, number] | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to document selectionchange to track which rows a native selection covers
  useEffect(() => {
    if (!container) return;
    const { ownerDocument } = container;
    const update = () => {
      const selection = ownerDocument.getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null;
      let first = Infinity;
      let last = -Infinity;
      if (range?.intersectsNode(container)) {
        for (const row of container.querySelectorAll<HTMLElement>("[data-markdown-find-row]")) {
          if (!range.intersectsNode(row)) continue;
          const index = Number(row.dataset.markdownFindRow);
          first = Math.min(first, index);
          last = Math.max(last, index);
        }
      }
      setSpan((current) =>
        first > last
          ? null
          : current?.[0] === first && current[1] === last
            ? current
            : [first, last],
      );
    };
    ownerDocument.addEventListener("selectionchange", update);
    return () => {
      ownerDocument.removeEventListener("selectionchange", update);
      setSpan(null);
    };
  }, [container]);
  return span ? Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i) : undefined;
}

/** Renders Markdown pieces in a virtualized list; task offsets are file offsets. */
export function ChunkedMarkdown(props: {
  readonly chunks: readonly MarkdownChunk[];
  /** Link definitions from the whole file, so references resolve across pieces. */
  readonly definitions: string;
  /** Document-wide footnote metadata so references and definitions resolve across pieces. */
  readonly footnotes?: MarkdownFootnotes | undefined;
  /** Shows a spinner after the last chunk while more of the file streams in. */
  readonly loading?: boolean;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
}) {
  const { chunks, onTaskListChange } = props;
  const items: ChunkItem[] = [];
  let start = 0;
  let lines = 0;
  for (const [index, chunk] of chunks.entries()) {
    items.push({ kind: "chunk", index, start, chunk });
    lines += chunk.lines;
    start += chunk.text.length + 1;
  }
  const footnotesSection = buildMarkdownFootnotesSection(props.definitions, props.footnotes);
  const footnotesItemIndex = footnotesSection !== null ? items.length : null;
  if (footnotesSection !== null) {
    items.push({ kind: "footnotes", index: items.length, section: footnotesSection });
  }
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const selectedRows = useSelectedRowIndices(container);
  const math = useClientSettings((settings) => settings.mathRenderingEnabled);
  const listRef = useRef<LegendListRef | null>(null);
  const configAtom = serverEnvironment.configValueAtom(props.threadRef.environmentId);
  const homeDirectory = useAtomValue(configAtom, (config) => config?.homeDirectory);
  const windowsDrivePaths = useAtomValue(
    configAtom,
    (config) => config?.environment.capabilities.windowsDrivePaths,
  );
  const positionKey = previewPositionKey(
    props.threadRef.environmentId,
    props.threadRef.threadId,
    props.cwd,
    props.relativePath,
  );
  const saved = savedPositions.get(positionKey);
  // The list applies its initial index once, so wait for the saved chunk to stream in.
  const awaitingSaved = props.loading && saved !== undefined && saved.index >= items.length;
  const spinner = (
    <div className="flex justify-center py-4">
      <Spinner size="md" tone="muted" />
    </div>
  );
  // Mirrors what renderItem shows for the piece.
  const linkBase: MarkdownLinkBase = {
    cwd: props.cwd,
    dir: fileMarkdownBaseDir(props.cwd, props.relativePath),
    homeDirectory,
    windowsDrivePaths,
  };
  const linkBaseKey = JSON.stringify([
    math,
    linkBase.cwd,
    linkBase.dir,
    homeDirectory,
    windowsDrivePaths,
  ]);
  const [findContent, setFindContent] = useState(() => ({ chunks, linkBaseKey }));
  if (findContent.chunks !== chunks || findContent.linkBaseKey !== linkBaseKey) {
    setFindContent({ chunks, linkBaseKey });
  }
  if (awaitingSaved) return spinner;

  const findText = (row: number) => {
    const item = items[row];
    const piece = item?.kind === "footnotes" ? props.footnotes : item?.chunk;
    if (!item || !piece) return "";
    const cached = findTextByPiece.get(piece);
    if (cached?.key === linkBaseKey) return cached.text;
    let text: string;
    if (item.kind === "footnotes") {
      text = fileMarkdownFindText(item.section.text, {
        footnotes: "only",
        math,
        linkBase,
        tree: readRenderedFileMarkdown(item.section.text, math, FOOTNOTE_REHYPE_PLUGINS.only),
      });
    } else if (item.chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
      text = item.chunk.text;
    } else {
      const prepared = prepareMarkdownChunk(
        item.chunk.text,
        item.index,
        props.definitions,
        props.footnotes,
      );
      text = fileMarkdownFindText(prepared.text, {
        footnotes: prepared.footnotesMode,
        tree: readRenderedFileMarkdown(
          prepared.text,
          math,
          prepared.footnotesMode ? FOOTNOTE_REHYPE_PLUGINS[prepared.footnotesMode] : undefined,
        ),
        math,
        linkBase,
      });
    }
    findTextByPiece.set(piece, { key: linkBaseKey, text });
    return text;
  };

  const pieceFragments = (row: number): readonly MarkdownFragment[] => {
    const item = items[row];
    if (item?.kind !== "chunk" || item.chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
      return [];
    }
    const cached = fragmentsByPiece.get(item.chunk);
    if (cached?.math === math) return cached.fragments;
    const prepared = prepareMarkdownChunk(
      item.chunk.text,
      item.index,
      props.definitions,
      props.footnotes,
    );
    const fragments = fileMarkdownFragments(prepared.text, {
      footnotes: prepared.footnotesMode,
      tree: readRenderedFileMarkdown(
        prepared.text,
        math,
        prepared.footnotesMode ? FOOTNOTE_REHYPE_PLUGINS[prepared.footnotesMode] : undefined,
      ),
      math,
    });
    fragmentsByPiece.set(item.chunk, { math, fragments });
    return fragments;
  };

  const handleFragmentClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const container = containerRef.current;
    if (!container) return;

    const normalizedId = decodeMarkdownFragmentId(href);
    if (!normalizedId) return;

    // The clicked piece first: without shared footnotes each piece keeps its own section.
    // Heading ids restart per piece, so a heading found here may not be the one the link names.
    const piece = anchor.closest<HTMLElement>(".chat-markdown");
    const local =
      (piece && findScopedFragmentTarget(piece, normalizedId)) ??
      findScopedFragmentTarget(container, normalizedId);
    if (local && !HEADING_TAG.test(local.tagName)) {
      event.preventDefault();
      event.stopPropagation();
      local.scrollIntoView({ block: "start" });
      return;
    }

    const footnoteIndex = props.footnotes
      ? footnoteTargetIndex(
          props.footnotes,
          footnotesItemIndex,
          legacyMarkdownFragmentId(normalizedId),
        )
      : null;
    const destination =
      footnoteIndex !== null
        ? { index: footnoteIndex, id: normalizedId }
        : findMarkdownFragment(items.length, pieceFragments, normalizedId);
    if (destination === null) {
      if (!local) return;
      event.preventDefault();
      event.stopPropagation();
      local.scrollIntoView({ block: "start" });
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const { index, id } = destination;
    const findMounted = () => {
      const row = containerRef.current?.querySelector<HTMLElement>(
        `[data-markdown-find-row="${index}"]`,
      );
      return row ? findScopedFragmentTarget(row, id) : null;
    };
    const mounted = findMounted();
    if (mounted) {
      mounted.scrollIntoView({ block: "start" });
      return;
    }
    void listRef.current
      ?.scrollToIndex({ index, viewPosition: 0, animated: false })
      .then(() => findMounted()?.scrollIntoView({ block: "start" }));
  };

  // Rows re-render only when this changes; a new workspace revision re-mints their images.
  const extraData = `${props.workspaceMutationId ?? ""}\0${
    props.footnotes
      ? `${props.definitions}\0${props.footnotes.stubs}\0${props.footnotes.definitions}\0${props.footnotes.chunkRefs.map((refs) => refs.join(",")).join("|")}`
      : props.definitions
  }`;

  const list = (
    <div
      ref={(node) => {
        containerRef.current = node;
        setContainer(node);
        if (!node) return;
        // Native Select All selects the whole page, so the copy event fires outside the preview.
        const { ownerDocument } = node;
        const copyWholeFile = (event: ClipboardEvent) =>
          copyEnclosedMarkdown(event, node, joinMarkdownChunks(chunks));
        ownerDocument.addEventListener("copy", copyWholeFile);
        return () => ownerDocument.removeEventListener("copy", copyWholeFile);
      }}
      className="flex min-h-0 flex-1 flex-col"
      onClickCapture={handleFragmentClickCapture}
      onKeyDown={selectRenderedContentOnSelectAll}
    >
      <LegendList<ChunkItem>
        // The panel keeps this mounted across threads; the initial index only applies on mount.
        key={positionKey}
        ref={listRef}
        data={items}
        {...(saved && {
          initialScrollIndex: {
            index: Math.min(saved.index, Math.max(items.length - 1, 0)),
            viewOffset: saved.viewOffset,
          },
        })}
        onScroll={() => {
          const list = listRef.current?.getState();
          if (!list) return;
          savedPositions.set(positionKey, {
            index: list.start,
            viewOffset: list.positionAtIndex(list.start) - list.scroll,
          });
        }}
        extraData={extraData}
        {...(selectedRows && { alwaysRender: { indices: selectedRows } })}
        keyExtractor={(item) => (item.kind === "footnotes" ? "footnotes" : String(item.index))}
        estimatedItemSize={(lines / Math.max(items.length, 1)) * ESTIMATED_LINE_PX}
        drawDistance={800}
        recycleItems={false}
        tabIndex={-1}
        aria-keyshortcuts="Space Shift+Space"
        data-workspace-focus-default
        data-file-content-focus
        className="h-full scrollbar-gutter-both outline-none"
        contentContainerClassName="py-5"
        ListFooterComponent={props.loading ? spinner : null}
        renderItem={({ item }) => {
          if (item.kind === "footnotes") {
            return (
              <div className="pb-5" data-markdown-find-row={item.index}>
                <FileMarkdownPreview
                  text={item.section.text}
                  cwd={props.cwd}
                  relativePath={props.relativePath}
                  threadRef={props.threadRef}
                  workspaceMutationId={props.workspaceMutationId}
                  className="mx-auto max-w-4xl px-6"
                  footnotes="only"
                  onTaskListChange={
                    onTaskListChange &&
                    ((input) => {
                      const markerOffset = item.section.fileOffset(input.markerOffset);
                      if (markerOffset !== null) {
                        onTaskListChange({ markerOffset, checked: input.checked });
                      }
                    })
                  }
                />
              </div>
            );
          }
          if (item.chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
            return (
              <div className="pb-5" data-markdown-find-row={item.index}>
                {/* One block this long (a huge fence or HTML block) is too slow to parse. */}
                <pre className="mx-auto max-w-4xl overflow-x-auto px-6 font-mono text-xs whitespace-pre">
                  {item.chunk.text}
                </pre>
              </div>
            );
          }
          const prepared = prepareMarkdownChunk(
            item.chunk.text,
            item.index,
            props.definitions,
            props.footnotes,
          );
          return (
            <div className="pb-5" data-markdown-find-row={item.index}>
              <FileMarkdownPreview
                text={prepared.text}
                cwd={props.cwd}
                relativePath={props.relativePath}
                threadRef={props.threadRef}
                workspaceMutationId={props.workspaceMutationId}
                className="mx-auto max-w-4xl px-6"
                footnotes={prepared.footnotesMode}
                onTaskListChange={
                  onTaskListChange &&
                  ((input) =>
                    onTaskListChange({
                      markerOffset: item.start + input.markerOffset - prepared.offsetShift,
                      checked: input.checked,
                    }))
                }
              />
            </div>
          );
        }}
      />
    </div>
  );

  return (
    <RenderedMarkdownFind
      fileKey={positionKey}
      content={findContent}
      rowCount={items.length}
      rowText={findText}
      loading={props.loading === true}
      showRow={(row) =>
        listRef.current?.scrollToIndex({ index: row, viewPosition: 0, animated: false })
      }
    >
      {list}
    </RenderedMarkdownFind>
  );
}
