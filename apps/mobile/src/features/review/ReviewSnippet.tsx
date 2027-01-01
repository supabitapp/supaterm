import { ScrollView, Text as NativeText, View } from "react-native";

import { cn } from "../../lib/cn";
import { useDiffColorOverrides } from "../diffs/useDiffColorOverrides";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { highlightReviewSelectedLines } from "./highlightReviewSelectedLines";
import { getReviewUnifiedLineNumber } from "./reviewCommentSelection";
import { changeBackground, DiffTokenText } from "./reviewDiffRendering";
import type { ReviewRenderableLineRow } from "./reviewModel";

const MONO_DIGIT_WIDTH = 0.62;
const MAX_ROWS = 200;
const MAX_CHARACTERS = 8_000;

const CHANGE_TONES = {
  add: "bg-emerald-500/10",
  delete: "bg-rose-500/10",
  context: undefined,
} as const;

const CHANGE_SIGNS = { add: "+", delete: "−", context: "" } as const;

/** Every row is mounted and wraps, so a minified file must not reach layout whole. */
export function boundSnippetRows(rows: ReadonlyArray<ReviewRenderableLineRow>) {
  const bounded: ReviewRenderableLineRow[] = [];
  let remaining = MAX_CHARACTERS;
  for (const row of rows) {
    if (bounded.length === MAX_ROWS || remaining <= 0) return { rows: bounded, clipped: true };
    if (row.content.length > remaining) {
      bounded.push({ ...row, content: row.content.slice(0, remaining), comparison: null });
      return { rows: bounded, clipped: true };
    }
    bounded.push(row);
    remaining -= row.content.length;
  }
  return { rows: bounded, clipped: false };
}

/** Quoted code whose lines wrap, so a comment never hides part of what it is about. */
export function ReviewSnippet(props: {
  readonly filePath: string;
  readonly rows: ReadonlyArray<ReviewRenderableLineRow>;
  /** Rows that follow lines the quote left out. */
  readonly rowIdsAfterGap?: ReadonlySet<string>;
  /** The height in lines before it scrolls; a half line shows that there is more. */
  readonly maxLines: number;
}) {
  const { codeSurface } = useAppearanceCodeSurface();
  const { themeAppearance } = useAppearancePreferences();
  const diffColors = useDiffColorOverrides();
  const { rows, clipped } = boundSnippetRows(props.rows);
  const tokens = highlightReviewSelectedLines({
    filePath: props.filePath,
    lines: rows,
    theme: themeAppearance,
  });
  const digits = Math.max(
    0,
    ...rows.map((row) => String(getReviewUnifiedLineNumber(row) ?? "").length),
  );
  const isDiff = rows.some((row) => row.change !== "context");
  const gutterText = {
    fontSize: codeSurface.lineNumberFontSize,
    lineHeight: codeSurface.rowHeight,
  };
  const characterWidth = codeSurface.lineNumberFontSize * MONO_DIGIT_WIDTH;
  const omission = (
    <NativeText className="px-3 font-mono text-foreground-muted" style={gutterText}>
      …
    </NativeText>
  );

  return (
    <ScrollView
      nestedScrollEnabled
      bounces={false}
      keyboardShouldPersistTaps="always"
      className="shrink grow-0 rounded-xl border-continuous bg-subtle"
      style={{ maxHeight: codeSurface.rowHeight * props.maxLines + 8 }}
    >
      <View className="py-2">
        {rows.map((row) => (
          <View key={row.id}>
            {props.rowIdsAfterGap?.has(row.id) ? omission : null}
            <View
              className={cn("flex-row items-start gap-2.5 px-3", CHANGE_TONES[row.change])}
              style={changeBackground(row.change, diffColors)}
            >
              {digits > 0 ? (
                <NativeText
                  className="text-right font-mono text-foreground-tertiary"
                  style={[gutterText, { width: Math.ceil(digits * characterWidth) + 1 }]}
                >
                  {getReviewUnifiedLineNumber(row) ?? ""}
                </NativeText>
              ) : null}
              {isDiff ? (
                <NativeText
                  className="font-mono text-foreground-muted"
                  style={[gutterText, { width: Math.ceil(characterWidth) + 1 }]}
                >
                  {CHANGE_SIGNS[row.change]}
                </NativeText>
              ) : null}
              <View className="min-w-0 flex-1">
                <DiffTokenText
                  fallback={row.content}
                  tokens={tokens[row.id] ?? null}
                  change={row.change}
                  fontSize={codeSurface.fontSize}
                  lineHeight={codeSurface.rowHeight}
                />
              </View>
            </View>
          </View>
        ))}
        {clipped ? omission : null}
      </View>
    </ScrollView>
  );
}
