import { T } from "gt-react-native";
import { useMemo } from "react";
import { Text as RNText, ScrollView, type StyleProp, type TextStyle, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import {
  resolveMarkdownFontSizes,
  resolveMobileCodeSurface,
} from "../../../../lib/appearancePreferences";
import { highlightCode, withTokenStarts } from "../../../../lib/highlights";
import { getMobileTerminalTheme } from "../../../terminal/terminalTheme";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

export function AppearancePreviewSeparator() {
  return <View className="h-px bg-separator" />;
}

export function TextAppearancePreview(props: { readonly fontSize: number }) {
  const sizes = resolveMarkdownFontSizes(props.fontSize);

  return (
    <View className="gap-1 p-4">
      <Text
        className="text-foreground"
        style={{ fontSize: sizes.m, lineHeight: sizes.bodyLineHeight }}
      >
        <T>The quick brown fox jumps over the lazy dog.</T>
      </Text>
      <Text
        className="text-foreground-muted"
        style={{ fontSize: sizes.s, lineHeight: Math.round(sizes.s * 1.4) }}
      >
        <T>Messages, labels, and headings scale with this size.</T>
      </Text>
    </View>
  );
}

export function TerminalAppearancePreview(props: { readonly fontSize: number }) {
  const { themeAppearance: scheme, themeId, monoFontFamily } = useAppearancePreferences();
  const theme = getMobileTerminalTheme(themeId, scheme);
  const lineHeight = Math.round(props.fontSize * 1.6);
  const lineStyle = {
    fontFamily: monoFontFamily,
    fontSize: props.fontSize,
    lineHeight,
  } as const;
  const span = (color: string, extra?: TextStyle): StyleProp<TextStyle> => [
    lineStyle,
    { color, ...extra },
  ];

  return (
    <View className="p-4">
      <Text style={span(theme.foreground)}>
        <Text style={span(theme.palette[2])}>→ </Text>
        <Text style={span(theme.palette[6])}>supaterm </Text>
        <Text style={span(theme.palette[4])}>git:(</Text>
        <Text style={span(theme.palette[1])}>main</Text>
        <Text style={span(theme.palette[4])}>)</Text>
        <Text style={span(theme.palette[3])}> ✗</Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.foreground)}> vpr dev</Text>
      </Text>
      <Text style={span(theme.foreground)}>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.palette[2])}>VITE v7.1.1</Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.mutedForeground)}> ready in</Text>
        <Text style={span(theme.foreground)}> 1.24s</Text>
      </Text>
      <Text style={span(theme.foreground)}>
        <Text style={span(theme.palette[2])}>→ </Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.mutedForeground)}>Local: </Text>
        <Text style={span(theme.palette[6], { textDecorationLine: "underline" })}>
          http://127.0.0.1:5173/
        </Text>
      </Text>
      <Text style={span(theme.foreground)}>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.palette[2])}>✓ 85 passed</Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.palette[3])}> △ 2 warnings</Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.palette[1])}> ✗ 0 failed</Text>
      </Text>
      <Text style={span(theme.foreground)}>
        <Text style={span(theme.background, { backgroundColor: theme.palette[2] })}>
          {" READY "}
        </Text>
        {/* oxlint-disable-next-line supaterm/no-untranslated-copy -- sample terminal output */}
        <Text style={span(theme.mutedForeground)}> watching for changes</Text>{" "}
        <Text style={span(theme.cursorForeground)}>▏</Text>
      </Text>
    </View>
  );
}

const CODE_PREVIEW = [
  "function formatUser(user) {",
  "  return `${user.name} <${user.email}>` // demonstrates how long lines behave",
  "}",
].join("\n");

export function CodeAppearancePreview(props: {
  readonly fontSize: number;
  readonly wordBreak: boolean;
}) {
  const surface = resolveMobileCodeSurface(props.fontSize);
  const { monoFontFamily, themeAppearance } = useAppearancePreferences();
  const lines = useMemo(
    () => withTokenStarts(highlightCode(CODE_PREVIEW, "javascript", themeAppearance)),
    [themeAppearance],
  );
  const rows = lines.map((tokens, index) => {
    const number = index + 1;
    return {
      number,
      gutter: (
        <Text
          className="text-right text-icon-subtle"
          key={number}
          style={{
            fontFamily: monoFontFamily,
            fontSize: surface.lineNumberFontSize,
            lineHeight: surface.rowHeight,
            width: 22,
          }}
        >
          {number}
        </Text>
      ),
      code: (
        <Text
          key={number}
          numberOfLines={props.wordBreak ? undefined : 1}
          style={{
            fontFamily: monoFontFamily,
            fontSize: surface.fontSize,
            lineHeight: surface.rowHeight,
          }}
        >
          {tokens.map(({ token, start }) => (
            <RNText key={start} style={token.color ? { color: token.color } : undefined}>
              {token.content}
            </RNText>
          ))}
        </Text>
      ),
    };
  });

  if (props.wordBreak) {
    return (
      <View className="p-4">
        {rows.map(({ number, gutter, code }) => (
          <View className="flex-row" key={number}>
            {gutter}
            <View className="flex-1 pl-3">{code}</View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View className="flex-row p-4">
      <View>{rows.map((row) => row.gutter)}</View>
      <ScrollView
        horizontal
        contentContainerStyle={{ paddingLeft: 12 }}
        showsHorizontalScrollIndicator={false}
      >
        <View>{rows.map((row) => row.code)}</View>
      </ScrollView>
    </View>
  );
}
