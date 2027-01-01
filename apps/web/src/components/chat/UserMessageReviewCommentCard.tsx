import { use } from "react";
import { useMessages } from "gt-react";
import { FileDiff } from "@pierre/diffs/react";
import {
  isUserAuthoredReviewComment,
  resolveReviewCommentSectionTitle,
} from "@supaterm/shared/reviewCommentFormat";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
// ?raw: ?inline makes production light-dark() follow the page instead of the viewer's color-scheme.
import diffThemeCss from "../../lib/diffTheme.css?raw";
import { getRenderablePatch, useDiffThemeName, resolveFileDiffPath } from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import { CHAT_USER_MARKDOWN_REMARK_PLUGINS } from "@supaterm/shared/markdownPipeline";
import ChatMarkdown from "../ChatMarkdown";
import { OpenCommentedFile } from "../contextChipParts";
import { useRightPanelStore } from "../../rightPanelStore";
import { reviewCommentRangeText, reviewCommentSectionText } from "~/lib/composerContextRecords";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import {
  buildReviewCommentRenderablePatch,
  formatReviewCommentFence,
  type ReviewCommentContext,
} from "../../reviewCommentContext";
import { TimelineRowCtx } from "./timelineRowContext";

export default function UserMessageReviewCommentCard({
  comment,
}: {
  comment: ReviewCommentContext;
}) {
  const m = useMessages();
  const renderedAppearance = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(renderedAppearance);
  const ctx = use(TimelineRowCtx);
  const { threadRef } = ctx;
  const userAuthored = isUserAuthoredReviewComment(comment);
  const patch = buildReviewCommentRenderablePatch(comment);
  const renderablePatch = getRenderablePatch(patch, `review-comment:${comment.id}`, undefined, m);
  const sectionTitle = resolveReviewCommentSectionTitle(comment);

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-background/70 p-3 [--code-block-backdrop:color-mix(in_srgb,var(--background)_70%,var(--message-surface))]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="wrap-break-word text-xs font-medium text-foreground">
            {formatWorkspaceRelativePath(comment.filePath, ctx.workspaceRoot)}
          </div>
          <div className="text-2xs text-muted-foreground">
            {reviewCommentSectionText(sectionTitle, m)} ·{" "}
            {reviewCommentRangeText(comment.rangeLabel, m)}
          </div>
        </div>
        {threadRef ? (
          <OpenCommentedFile
            comment={comment}
            onOpen={(path, line) => useRightPanelStore.getState().openFile(threadRef, path, line)}
          />
        ) : null}
      </div>
      {comment.text.length > 0 && (
        <div className="wrap-break-word text-sm">
          <ChatMarkdown
            text={comment.text}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            skills={ctx.skills}
            parseRawHtml={false}
            lineBreaks
            math={!userAuthored}
            {...(userAuthored ? { extraRemarkPlugins: CHAT_USER_MARKDOWN_REMARK_PLUGINS } : {})}
          />
        </div>
      )}
      {patch.length === 0 && comment.diff.trim().length > 0 && (
        <ChatMarkdown
          text={formatReviewCommentFence(comment.fenceLanguage ?? "diff", comment.diff)}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          className="text-foreground"
        />
      )}
      {renderablePatch?.kind === "files" && (
        <DiffWorkerPoolProvider>
          {renderablePatch.files.map((fileDiff) => (
            <FileDiff
              key={resolveFileDiffPath(fileDiff)}
              fileDiff={fileDiff}
              options={{
                collapsed: false,
                diffStyle: "unified",
                theme: diffThemeName,
                themeType: renderedAppearance,
                preferredHighlighter: PREFERRED_HIGHLIGHTER,
                unsafeCSS: diffThemeCss,
              }}
            />
          ))}
        </DiffWorkerPoolProvider>
      )}
      {renderablePatch?.kind === "raw" && (
        <pre className="overflow-x-auto rounded-md bg-muted/40 p-2 text-xs">
          {renderablePatch.text}
        </pre>
      )}
    </div>
  );
}
