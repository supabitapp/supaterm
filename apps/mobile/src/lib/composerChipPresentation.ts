import { issueStateKind } from "@supaterm/client-runtime/issue-presentation";
import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import { imageMimeType } from "@supaterm/shared/image";
import { videoMimeType } from "@supaterm/shared/video";
import { mSource, msg } from "gt-react-native";

import type { IssueState } from "@supaterm/contracts/issue";
import type { PullRequestState } from "@supaterm/contracts/pullRequest";
import type { MessageResolver } from "../i18n/messages";

import type { CONTEXT_CHIP_ICON_SOURCES } from "./contextChipIcons.generated";
import { resolveMarkdownFileIcon, type MarkdownFileIcon } from "./markdownLinks";
import { PROVIDER_CHIP_ICONS } from "./providerChipIcons.generated";
import {
  flattenThemeColor,
  isDarkThemeColor,
  themeAccentWithContrast,
  type MobileThemeVariables,
} from "./mobileTheme";

export type ContextChipIcon = keyof typeof CONTEXT_CHIP_ICON_SOURCES;

interface ContextChipPresentation {
  readonly accent?: string;
  readonly icon: ContextChipIcon | null;
}

/**
 * These are the sRGB form of the same OKLCH set web uses, so a chip looks the same on every
 * surface. See `ContextChip.tsx`.
 */
const CONTEXT_CHIP_PRESENTATIONS = {
  // Attachments take the text's color: their tiles show them, the words only name them.
  image: { icon: "image" },
  video: { icon: "film" },
  file: { icon: null },
  mention: { accent: "#0096af", icon: null },
  terminal: { accent: "#009f6e", icon: "terminal" },
  element: { accent: "#b87501", icon: "mouse-pointer-click" },
  "preview-annotation": {
    accent: "#b87501",
    icon: "mouse-pointer-click",
  },
  "review-comment": { accent: "#8a70dd", icon: "message-circle" },
  "pull-request": {
    accent: "#7079e4",
    icon: "git-pull-request",
  },
  skill: { accent: "#b261be", icon: "skill" },
  thread: {
    accent: "#009c96",
    icon: "messages-square",
  },
  model: { accent: "#8b8c14", icon: "bot" },
  // A key saved out of chat; the reference names its file, never the value.
  secret: { accent: "#009f6e", icon: "lock" },
  // A machine: the record carries only its identity, so every machine wears one glyph.
  environment: { accent: "#3f9a4f", icon: "server" },
  response: { accent: "#7f8793", icon: null },
  citation: { accent: "#4684e5", icon: "quote" },
} as const satisfies Record<string, ContextChipPresentation>;

const CHIP_CONTRAST = 5;

const readableChipAccents = new Map<string, string>();

/**
 * A chip keeps one color per theme so it looks the same in a message, a reply and the composer,
 * which means it must read on all of them; the user bubble is usually the hardest. A surface
 * whose text is the opposite shade, like Material You's primary-colored light bubble, can't share
 * a color with the canvas, so chips are matched only against surfaces like the one they sit on.
 */
export function contextChipAccent(
  accent: string | undefined,
  theme: MobileThemeVariables,
  textColor: string,
): string | undefined {
  if (!accent) return undefined;
  const screen = theme["--color-screen"];
  const darkText = isDarkThemeColor(textColor);
  const surfaces = (
    [
      ["--color-user-bubble", "--color-user-bubble-foreground"],
      ["--color-thread-canvas", "--color-md-body"],
      ["--color-composer-surface", "--color-foreground"],
    ] as const
  ).flatMap(([surface, text]) =>
    isDarkThemeColor(theme[text]) === darkText ? [flattenThemeColor(theme[surface], screen)] : [],
  );
  const key = [accent, ...surfaces].join();
  let readable = readableChipAccents.get(key);
  if (readable === undefined) {
    readable = themeAccentWithContrast(accent, surfaces, CHIP_CONTRAST);
    readableChipAccents.set(key, readable);
  }
  return readable;
}

export const UNAVAILABLE_CONTEXT_CHIP_PRESENTATION: ContextChipPresentation = {
  icon: "circle-dashed",
};

export function contextChipLabel(
  label: string,
  available: boolean,
  resolve: MessageResolver = mSource,
): string {
  return available
    ? label
    : resolve(
        msg({
          context: "composer chip whose attached context is missing",
        })`${{ label }} · unavailable`,
      );
}

export function composerChipSizeSuffix(
  record?: { readonly kind?: string; readonly sizeBytes?: number },
  resolve: MessageResolver = mSource,
  locale?: string,
): string {
  if (record?.kind !== "file" && record?.kind !== "image") return "";
  return typeof record.sizeBytes === "number"
    ? formatAttachmentSize(record.sizeBytes, resolve, locale)
    : "";
}

const PULL_REQUEST_CHIP_PRESENTATIONS = {
  open: { accent: "#009f6e", icon: "git-pull-request" },
  draft: { accent: "#7f8793", icon: "git-pull-request-draft" },
  merged: { accent: "#8a70dd", icon: "git-merge" },
  closed: { accent: "#d55665", icon: "git-pull-request-closed" },
} as const satisfies Record<string, ContextChipPresentation>;

export type InlineLinkState =
  | { readonly kind: "pull-request"; readonly state: PullRequestState | "draft" }
  | { readonly kind: "issue"; readonly state: IssueState | null };

export function inlineLinkIcon(link: InlineLinkState): { icon: ContextChipIcon; accent?: string } {
  const { open, merged } = PULL_REQUEST_CHIP_PRESENTATIONS;
  if (link.kind === "pull-request") return PULL_REQUEST_CHIP_PRESENTATIONS[link.state];
  const state = link.state;
  if (!state) return { icon: "circle" };
  const kind = issueStateKind(state);
  if (kind === "open") return { icon: "circle-dot", accent: open.accent };
  if (kind === "stopped") return { icon: "circle-slash" };
  return { icon: "circle-check", accent: merged.accent };
}

export function contextChipPresentation(
  kind: string,
  record?: {
    readonly kind?: string;
    readonly name?: string;
    readonly mimeType?: string;
    readonly sectionId?: string;
    readonly driver?: string;
    readonly pullRequest?: {
      readonly state?: string;
      readonly isDraft?: boolean;
    };
  },
): ContextChipPresentation {
  if (kind === "review-comment" && record?.sectionId === "link")
    return { icon: "link", accent: "#8a70dd" };
  if (kind === "review-comment" && record?.sectionId === "issue")
    return { icon: "circle-dot", accent: "#8a70dd" };
  const presentationKind =
    kind === "file" &&
    videoMimeType({
      name: record?.name ?? "",
      mimeType: record?.mimeType ?? "",
    })
      ? "video"
      : kind === "file" &&
          imageMimeType({ name: record?.name ?? "", mimeType: record?.mimeType ?? "" }) !== null
        ? "image"
        : kind === "review-comment" && record?.sectionId?.startsWith("pull-request:")
          ? "pull-request"
          : kind;
  if (presentationKind === "pull-request") {
    const pullRequest = record?.pullRequest;
    const state =
      pullRequest?.state === "open" && pullRequest.isDraft === true
        ? "draft"
        : (pullRequest?.state ?? "");
    if (Object.hasOwn(PULL_REQUEST_CHIP_PRESENTATIONS, state)) {
      return PULL_REQUEST_CHIP_PRESENTATIONS[state as keyof typeof PULL_REQUEST_CHIP_PRESENTATIONS];
    }
  }
  const driver = record?.driver;
  if (presentationKind === "model" && driver && Object.hasOwn(PROVIDER_CHIP_ICONS, driver)) {
    return {
      ...CONTEXT_CHIP_PRESENTATIONS.model,
      icon: PROVIDER_CHIP_ICONS[driver as keyof typeof PROVIDER_CHIP_ICONS],
    };
  }
  return Object.hasOwn(CONTEXT_CHIP_PRESENTATIONS, presentationKind)
    ? CONTEXT_CHIP_PRESENTATIONS[presentationKind as keyof typeof CONTEXT_CHIP_PRESENTATIONS]
    : UNAVAILABLE_CONTEXT_CHIP_PRESENTATION;
}

export type ContextChipIconRef =
  | { readonly kind: "chip"; readonly name: ContextChipIcon }
  | { readonly kind: "file"; readonly name: MarkdownFileIcon };

export function contextChipIcon(
  presentation: Pick<ContextChipPresentation, "icon">,
  fileName: string,
): ContextChipIconRef {
  return presentation.icon
    ? { kind: "chip", name: presentation.icon }
    : { kind: "file", name: resolveMarkdownFileIcon(fileName) };
}

export function contextRecordFileName(record?: object): string {
  if (record && "path" in record && typeof record.path === "string") return record.path;
  if (record && "name" in record && typeof record.name === "string") return record.name;
  return "";
}
