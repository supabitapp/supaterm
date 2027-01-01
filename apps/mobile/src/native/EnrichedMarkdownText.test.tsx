import { act, type ReactElement } from "react";
import { create } from "react-test-renderer";
import type { GTOptions } from "gt-react-native";
import { expect, it, vi } from "vite-plus/test";

import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  type Tag = (strings: TemplateStringsArray, ...values: unknown[]) => string;
  // Marks each label, so the test sees that it went through gt.
  const mark =
    (tag: Tag): Tag =>
    (strings, ...values) =>
      `[de] ${tag(strings, ...values)}`;
  const markedGT = (first: TemplateStringsArray | GTOptions, ...values: unknown[]) =>
    "raw" in first ? mark(sourceGT as Tag)(first, ...values) : mark(sourceGT(first) as Tag);
  return { ...gt, useGT: () => markedGT };
});
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Share: { share: vi.fn() },
  StyleSheet: { hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
  View: "View",
}));
vi.mock("react-native-enriched-markdown", () => ({ EnrichedMarkdownText: "EnrichedMarkdownText" }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", mathRenderingEnabled: true }),
}));
vi.mock("../features/threads/ThreadMarkdownImage", async () => ({
  MarkdownImageAlignContext: (await import("react")).createContext(undefined),
}));
vi.mock("../components/ui/Menu", () => ({ Menu: "Menu" }));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../lib/composerContextClipboard", () => ({ attachComposerContextClipboard: vi.fn() }));
vi.mock("../lib/enrichedLinkPresentation", () => ({
  ENRICHED_INLINE_FILE_LINK_REGEX: /(?!)/,
  enrichedSkillLinkRegex: () => null,
  enrichedLinkVariantPattern: (url: string) => url,
}));
vi.mock("./HighlightedCodeBlock", () => ({ HighlightedCodeBlock: "HighlightedCodeBlock" }));
vi.mock("./NativeMermaidBlock", () => ({ NativeMermaidBlock: "NativeMermaidBlock" }));
vi.mock("./useEnrichedLinkVariants", () => ({
  useEnrichedLinkVariants: () => ({ linkVariants: undefined, linkPillContent: undefined }),
}));
vi.mock("./useRetryingImageSource", () => ({ useRetryingImageSource: () => undefined }));

const textStyle: NativeMarkdownTextStyle = {
  color: "black",
  strongColor: "black",
  mutedColor: "gray",
  linkColor: "blue",
  inlineCodeColor: "black",
  codeColor: "black",
  codeBackgroundColor: "white",
  codeBlockBackgroundColor: "white",
  fileTextColor: "black",
  quoteMarkerColor: "gray",
  dividerColor: "gray",
  fontSize: 14,
  lineHeight: 20,
  fontFamily: "sans-serif",
  headingFontFamily: "sans-serif",
  boldFontFamily: "sans-serif",
  monoFontFamily: "monospace",
};

it("gives the native renderer its selection menu and screen reader labels in the UI language", async () => {
  const root = await act(async () =>
    create(<MobileEnrichedMarkdownText markdown="- item" textStyle={textStyle} />),
  );
  const response = root.root.findByType("EnrichedMarkdownText" as never).props;
  const math = (
    response.renderers.code({ language: "math", code: "x^2", isComplete: true }) as ReactElement<
      typeof response
    >
  ).props;
  const translated = {
    selectionMenuConfig: { copyAsMarkdown: { label: "[de] Copy as Markdown" } },
    accessibilityLabels: { list: { bulletPoint: "[de] Bullet point" } },
  };

  expect(response).toMatchObject(translated);
  expect(math).toMatchObject(translated);
});

it("aligns each HTML-wrapped section and keeps its checkboxes pointing at the document's tasks", async () => {
  const onTaskListItemPress = vi.fn();
  const root = await act(async () =>
    create(
      <MobileEnrichedMarkdownText
        markdown={'- [ ] first\n\n<div align="center">\n\n# Title\n\n</div>\n\n- [ ] second'}
        textStyle={textStyle}
        onTaskListItemPress={onTaskListItemPress}
      />,
    ),
  );
  const sections = root.root
    .findAllByType("EnrichedMarkdownText" as never)
    .map((section) => section.props);

  expect(sections.map((section) => section.markdownStyle.h1.textAlign)).toEqual([
    undefined,
    "center",
    undefined,
  ]);
  sections[2]!.onTaskListItemPress({ index: 0, checked: true, text: "second" });
  expect(onTaskListItemPress).toHaveBeenCalledWith({ index: 1, checked: true, text: "second" });
});
