import { use, useState } from "react";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import ChatMarkdown from "~/components/ChatMarkdown";
import { resolvePathLinkTarget } from "@supaterm/shared/fileLinks";
import { isWindowsAbsolutePath } from "@supaterm/shared/path";
import { maskMarkdownFrontmatter } from "@supaterm/shared/markdownFrontmatter";
import { FOOTNOTE_REHYPE_PLUGINS, type FootnotesMode } from "./FileMarkdownPreview.logic";

/** The folder a Markdown file's relative links and images resolve from. */
export function fileMarkdownBaseDir(cwd: string, relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  const lastSeparator = isWindowsAbsolutePath(cwd)
    ? Math.max(slash, relativePath.lastIndexOf("\\"))
    : slash;
  return lastSeparator >= 0
    ? resolvePathLinkTarget(relativePath.slice(0, lastSeparator + 1), cwd)
    : cwd;
}

/** One piece of a Markdown file; task offsets are file offsets. */
export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly relativePath: string;
  readonly piece: MarkdownPiece;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly className?: string;
  /**
   * Chunked Markdown footnote rendering mode:
   * - `"omit"` hides the per-chunk `<section data-footnotes>`.
   * - `"omit-seeded"` also strips the synthetic leading `<p>` used to seed prior footnote numbers.
   * - `"only"` keeps only the `<section data-footnotes>` element.
   */
  readonly footnotes?: FootnotesMode | undefined;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
}) {
  const { piece, onTaskListChange } = props;
  // Every edit makes the pieces again. Keeping a tree that came out the same leaves the
  // piece's DOM alone, and with it the reader's selection.
  const next = use(MarkdownFindContext) ? piece.findTree : piece.tree;
  const [tree, setTree] = useState(next);
  if (tree !== next && JSON.stringify(tree) !== JSON.stringify(next)) setTree(next);

  return (
    <ChatMarkdown
      text={piece.source}
      tree={tree}
      cwd={props.cwd}
      imageBaseDir={fileMarkdownBaseDir(props.cwd, props.relativePath)}
      threadRef={props.threadRef}
      workspaceMutationId={props.workspaceMutationId}
      className={props.className ?? "mx-auto max-w-4xl px-6 py-5"}
      {...(props.footnotes ? { extraRehypePlugins: FOOTNOTE_REHYPE_PLUGINS[props.footnotes] } : {})}
      onTaskListChange={props.onTaskListChange}
    />
  );
}
