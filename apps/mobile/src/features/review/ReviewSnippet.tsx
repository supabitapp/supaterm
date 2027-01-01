import { Text as NativeText, View } from "react-native";

import { cn } from "../../lib/cn";
import { useDiffColorOverrides } from "../diffs/useDiffColorOverrides";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { changeBackground, DiffTokenText } from "./reviewDiffRendering";
import type { ReviewHighlightedToken } from "./reviewHighlightedToken.types";
import type { ReviewRenderableLineRow } from "./reviewModel";

export interface ReviewSnippetLine {
  readonly id: string;
  readonly lineNumber: number | null;
  readonly change: ReviewRenderableLineRow["change"];
  readonly content: string;
  readonly tokens: ReadonlyArray<ReviewHighlightedToken> | null;
}

const MONO_DIGIT_WIDTH = 0.62;

const CHANGE_TONES = {
  add: "bg-emerald-500/10",
  delete: "bg-rose-500/10",
  context: undefined,
} as const;

const CHANGE_SIGNS = { add: "+", delete: "−", context: "" } as const;

/** Quoted code whose lines wrap, so a comment never hides part of what it is about. */
export function ReviewSnippet(props: { readonly lines: ReadonlyArray<ReviewSnippetLine> }) {
  const { codeSurface } = useAppearanceCodeSurface();
  const diffColors = useDiffColorOverrides();
  const digits = Math.max(0, ...props.lines.map((line) => String(line.lineNumber ?? "").length));
  const isDiff = props.lines.some((line) => line.change !== "context");
  const gutterText = {
    fontSize: codeSurface.lineNumberFontSize,
    lineHeight: codeSurface.rowHeight,
  };
  const characterWidth = codeSurface.lineNumberFontSize * MONO_DIGIT_WIDTH;

  return (
    <View className="py-2">
      {props.lines.map((line) => (
        <View
          key={line.id}
          className={cn("flex-row items-start gap-2.5 px-3", CHANGE_TONES[line.change])}
          style={changeBackground(line.change, diffColors)}
        >
          {digits > 0 ? (
            <NativeText
              className="text-right font-mono text-foreground-tertiary"
              style={[gutterText, { width: Math.ceil(digits * characterWidth) + 1 }]}
            >
              {line.lineNumber ?? ""}
            </NativeText>
          ) : null}
          {isDiff ? (
            <NativeText
              className="font-mono text-foreground-muted"
              style={[gutterText, { width: Math.ceil(characterWidth) + 1 }]}
            >
              {CHANGE_SIGNS[line.change]}
            </NativeText>
          ) : null}
          <View className="min-w-0 flex-1">
            <DiffTokenText
              wrap
              fallback={line.content}
              tokens={line.tokens}
              change={line.change}
              fontSize={codeSurface.fontSize}
              lineHeight={codeSurface.rowHeight}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
