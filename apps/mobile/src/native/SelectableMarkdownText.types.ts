import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import type { AppLinkContext } from "@supaterm/client-runtime/app-links";

export interface NativeMarkdownTextStyle {
  readonly selectionColor?: string;
  readonly selectionHandleColor?: string;
  readonly color: string;
  readonly strongColor: string;
  readonly mutedColor: string;
  readonly linkColor: string;
  readonly inlineCodeColor: string;
  readonly codeColor: string;
  readonly codeBackgroundColor: string;
  readonly codeBlockBackgroundColor: string;
  readonly fileTextColor: string;
  readonly quoteMarkerColor: string;
  readonly dividerColor: string;
  readonly contextChipBorderColor?: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontFamily: string;
  readonly fontWeight?: string;
  readonly headingFontFamily: string;
  readonly boldFontFamily: string;
  readonly monoFontFamily: string;
  readonly headingFontSizes?: ReadonlyArray<number>;
}

export interface SelectableMarkdownSkill {
  readonly name: string;
  readonly displayName?: string | null;
  readonly path?: string;
}

export interface MarkdownImageRequest {
  readonly href: string;
  readonly alt: string | null;
  readonly title: string | null;
}

/** Host apps resolve workspace-relative images. Return null to retain Enriched's native media rendering. */
export type MarkdownImageRenderer = (image: MarkdownImageRequest) => import("react").ReactNode;

export type MarkdownImageSourceResolver = (
  image: MarkdownImageRequest,
) =>
  | { uri: string; headers?: Record<string, string> }
  | null
  | Promise<{ uri: string; headers?: Record<string, string> } | null>;

export interface MarkdownFileContextMenuAction {
  readonly id: string;
  readonly title: string;
  readonly disabled?: boolean;
}

export interface MarkdownFileContextMenu {
  readonly title?: string;
  readonly actions: ReadonlyArray<MarkdownFileContextMenuAction>;
}

export interface MarkdownLinkCustomization {
  readonly pullRequestUrl?: string;
  readonly iconTintColor?: string;
  readonly color?: string;
  readonly label?: string;
  readonly icon?: import("react-native").ImageSourcePropType;
  readonly chip?: { readonly accent?: string; readonly tintsIcon: boolean };
}

export interface MarkdownTextSelection {
  readonly text: string;
  /** Counted from the start of the text block the selection is in, not of the markdown. */
  readonly start: number;
}

export interface MarkdownSelectionMenuItem {
  readonly title: string;
  /** SF Symbol name; Android shows the title only. */
  readonly icon?: string;
  readonly onPress: (selection: MarkdownTextSelection) => void;
}

export interface SelectableMarkdownTextProps {
  readonly environmentId?: EnvironmentId;
  readonly markdown: string;
  readonly selectable?: boolean;
  readonly userMessage?: boolean;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly preserveSoftBreaks?: boolean;
  readonly isStreaming?: boolean;
  readonly renderDiagram?: (
    source: string,
    options?: import("@supaterm/mermaid/diagram").DiagramOptions,
  ) => Promise<import("@supaterm/mermaid/diagram").Diagram | null>;
  readonly onLinkPress?: (href: string) => void;
  readonly fileContextMenu?: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction?: (href: string, actionId: string) => void;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
  /** The repository whose change request links read as a bare `#123`. */
  readonly repositoryIdentity?: import("@supaterm/contracts/environment").RepositoryIdentity | null;
  readonly contextClipboardFragment?: string;
  /** Shown ahead of Copy in the menu for selected text. */
  readonly selectionMenuItems?: ReadonlyArray<MarkdownSelectionMenuItem>;
  readonly renderImage?: MarkdownImageRenderer;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly localFileLinks?: boolean;
  readonly appLinkContext?: AppLinkContext;
  /** The host's `windowsDrivePaths` capability; `false` leaves inline `C:\x` as code. */
  readonly windowsDrivePaths?: boolean;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly onImagePress?: (href: string) => void;
  /**
   * Makes task checkboxes tappable. The renderer ticks the box itself; `index` counts checkboxes
   * in document order and `checked` is the new state.
   */
  readonly onTaskListItemPress?: (event: {
    readonly index: number;
    readonly checked: boolean;
    readonly text: string;
  }) => void;
  readonly marginTop?: number;
  readonly marginBottom?: number;
  readonly writingDirection?: "ltr" | "rtl";
  readonly textAlign?: "left" | "center" | "right";
}
