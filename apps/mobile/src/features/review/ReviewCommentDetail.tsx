import { fileCommentFirstLine } from "@supaterm/client-runtime/user-message";
import type { ReviewCommentContextRecord } from "@supaterm/contracts/composerContext";
import {
  isFileReviewSectionId,
  isUserAuthoredReviewComment,
} from "@supaterm/shared/reviewCommentFormat";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { MessageResolver } from "../../i18n/messages";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { parentDirectory } from "../files/filePath";
import {
  buildNativeReviewSnippetRows,
  buildReviewCommentPatch,
  reviewCommentDiffText,
} from "./nativeReviewDiffAdapter";
import { reviewCommentSectionText } from "./reviewCommentSelection";
import { buildReviewParsedDiff, type ReviewRenderableLineRow } from "./reviewModel";
import { ReviewSnippet } from "./ReviewSnippet";

function plainRow(
  id: string,
  content: string,
  lineNumber: number | null,
  change: ReviewRenderableLineRow["change"] = "context",
): ReviewRenderableLineRow {
  return {
    kind: "line",
    id,
    change,
    content,
    oldLineNumber: lineNumber,
    newLineNumber: lineNumber,
    oldPosition: lineNumber ?? 0,
    newPosition: lineNumber ?? 0,
    additionTokenIndex: null,
    deletionTokenIndex: null,
    comparison: null,
  };
}

export function commentSnippet(comment: ReviewCommentContextRecord, messages: MessageResolver) {
  const rows: ReviewRenderableLineRow[] = [];
  const rowIdsAfterGap = new Set<string>();
  if (!comment.diff.trim()) return { rows, rowIdsAfterGap };
  if (isFileReviewSectionId(comment.sectionId)) {
    const firstLine = fileCommentFirstLine(comment);
    rows.push(
      ...comment.diff
        .split(/\r?\n/)
        .map((content, index) => plainRow(String(index), content, firstLine + index)),
    );
    return { rows, rowIdsAfterGap };
  }
  const parsedDiff = buildReviewParsedDiff(
    buildReviewCommentPatch({ ...comment, id: comment.contextId }),
    `review-comment-detail:${comment.contextId}`,
    messages,
  );
  if (parsedDiff.kind === "files") {
    let afterGap = false;
    for (const row of parsedDiff.files.flatMap((file) => file.rows)) {
      if (row.kind === "hunk") {
        afterGap = rows.length > 0;
        continue;
      }
      if (afterGap) rowIdsAfterGap.add(row.id);
      afterGap = false;
      rows.push(row);
    }
  }
  if (rows.length > 0) return { rows, rowIdsAfterGap };
  const unnumbered = buildNativeReviewSnippetRows({ ...comment, id: comment.contextId });
  rows.push(
    ...(unnumbered.length > 0
      ? unnumbered.map((row) => plainRow(row.id, row.content ?? "", null, row.change))
      : reviewCommentDiffText(comment.diff)
          .split(/\r?\n/)
          .map((content, index) => plainRow(String(index), content, null))),
  );
  return { rows, rowIdsAfterGap };
}

/** A comment opened on its own. The sheet's title already names the file and its lines. */
export function ReviewCommentDetail({ comment }: { readonly comment: ReviewCommentContextRecord }) {
  const messages = useMessages();
  const markdownStyles = useMarkdownPreviewStyles();
  const { rows, rowIdsAfterGap } = commentSnippet(comment, messages);
  const source = [
    isFileReviewSectionId(comment.sectionId)
      ? ""
      : reviewCommentSectionText(comment.sectionTitle, messages),
    parentDirectory(comment.filePath),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View className="gap-4">
      {comment.text.trim().length > 0 ? (
        <SelectableMarkdownText
          markdown={comment.text}
          userMessage={isUserAuthoredReviewComment(comment)}
          textStyle={markdownStyles.nativeTextStyle}
        />
      ) : null}
      {rows.length > 0 || source ? (
        <View className="gap-2">
          {source ? (
            <Text
              className="text-xs text-foreground-muted"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {source}
            </Text>
          ) : null}
          {rows.length > 0 ? (
            <ReviewSnippet
              filePath={comment.filePath}
              rows={rows}
              rowIdsAfterGap={rowIdsAfterGap}
              maxLines={6.5}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
