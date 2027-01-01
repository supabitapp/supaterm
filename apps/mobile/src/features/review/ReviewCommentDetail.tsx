import {
  isFileReviewSectionId,
  isUserAuthoredReviewComment,
} from "@supaterm/shared/reviewCommentFormat";
import { useLocale, useMessages } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { MessageResolver } from "../../i18n/messages";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { parentDirectory } from "../files/filePath";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { highlightReviewSnippet } from "./highlightReviewSelectedLines";
import {
  buildNativeReviewDiffData,
  buildNativeReviewSnippetRows,
  buildReviewCommentPatch,
} from "./nativeReviewDiffAdapter";
import { reviewCommentSectionText, type ReviewInlineComment } from "./reviewCommentSelection";
import { buildReviewParsedDiff } from "./reviewModel";
import { ReviewSnippet } from "./ReviewSnippet";

const SNIPPET_MAX_LINES = 6.5;

function snippetLines(
  comment: ReviewInlineComment,
  firstLine: number,
  locale: string,
  messages: MessageResolver,
) {
  if (!comment.diff.trim()) return [];
  const isFile = isFileReviewSectionId(comment.sectionId);
  if (!isFile) {
    const parsedDiff = buildReviewParsedDiff(
      buildReviewCommentPatch(comment),
      `review-comment-detail:${comment.id}`,
      messages,
    );
    const { rows } = buildNativeReviewDiffData({ parsedDiff, locale, resolve: messages });
    const diffRows = rows.filter((row) => row.kind === "line");
    const lines = (diffRows.length > 0 ? diffRows : buildNativeReviewSnippetRows(comment)).map(
      (row) => ({
        id: row.id,
        lineNumber: row.newLineNumber ?? row.oldLineNumber ?? null,
        change: row.change ?? ("context" as const),
        content: row.content ?? "",
      }),
    );
    if (lines.length > 0) return lines;
  }
  return comment.diff.split("\n").map((content, index) => ({
    id: `${comment.id}:${index}`,
    lineNumber: isFile ? firstLine + index : null,
    change: "context" as const,
    content,
  }));
}

/** A comment opened on its own. The sheet's title already names the file and its lines. */
export function ReviewCommentDetail(props: {
  readonly comment: ReviewInlineComment;
  readonly firstLine: number;
}) {
  const { comment } = props;
  const messages = useMessages();
  const locale = useLocale();
  const markdownStyles = useMarkdownPreviewStyles();
  const { themeAppearance } = useAppearancePreferences();
  const { codeSurface } = useAppearanceCodeSurface();
  const lines = snippetLines(comment, props.firstLine, locale, messages);
  const tokens = highlightReviewSnippet({
    filePath: comment.filePath,
    lines,
    theme: themeAppearance,
  });
  const source = isFileReviewSectionId(comment.sectionId)
    ? parentDirectory(comment.filePath)
    : [reviewCommentSectionText(comment.sectionTitle, messages), parentDirectory(comment.filePath)]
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
      {lines.length > 0 || source ? (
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
          {lines.length > 0 ? (
            <ScrollView
              nestedScrollEnabled
              bounces={false}
              className="grow-0 rounded-xl border-continuous bg-subtle"
              style={{ maxHeight: codeSurface.rowHeight * SNIPPET_MAX_LINES + 8 }}
            >
              <ReviewSnippet
                lines={lines.map((line) => ({ ...line, tokens: tokens[line.id] ?? null }))}
              />
            </ScrollView>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
