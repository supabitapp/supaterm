import { Platform } from "react-native";

export const COMMAND_ROW_HEIGHT = Platform.OS === "android" ? 48 : 44;
export const EDITOR_MIN_HEIGHT = 72;
export const ATTACHMENT_SIZE = 72;
export const ATTACHMENT_GAP = 10;

const EDITOR_MAX_HEIGHT = 160;
const ATTACHMENT_STRIP_HEIGHT = ATTACHMENT_SIZE + ATTACHMENT_GAP;
const MIN_MENU_HEIGHT = 3 * COMMAND_ROW_HEIGHT;

export function composerLayout(input: {
  readonly expanded: boolean;
  readonly commandMenuRoom: number | null;
  readonly hasAttachments: boolean;
  readonly canStackImages: boolean;
}) {
  const available =
    input.commandMenuRoom === null ? Infinity : input.commandMenuRoom - MIN_MENU_HEIGHT;
  const attachments = !input.hasAttachments
    ? "none"
    : !input.expanded
      ? "inline"
      : input.canStackImages && available < ATTACHMENT_STRIP_HEIGHT
        ? "stack"
        : "strip";

  const stripHeight = attachments === "strip" ? ATTACHMENT_STRIP_HEIGHT : 0;
  return {
    attachments,
    editorMaxHeight: Math.min(
      EDITOR_MAX_HEIGHT,
      EDITOR_MIN_HEIGHT + Math.max(0, available - stripHeight),
    ),
  } as const;
}
