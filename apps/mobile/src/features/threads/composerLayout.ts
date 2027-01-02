import { Platform } from "react-native";

export const COMMAND_ROW_HEIGHT = Platform.OS === "android" ? 48 : 44;
export const EDITOR_MIN_HEIGHT = 72;
export const ATTACHMENT_GAP = 10;

const EDITOR_MAX_HEIGHT = 160;
const SHORT_DRAFT_EDITOR_MIN_HEIGHT = 44;
const ATTACHMENT_SIZE = 72;
const SHORT_DRAFT_ATTACHMENT_SIZE = 48;
const MIN_MENU_HEIGHT = 3 * COMMAND_ROW_HEIGHT;

export function composerLayout(input: {
  readonly expanded: boolean;
  readonly commandMenuRoom: number | null;
  /**
   * How far a new thread's composer can grow past its empty height before the pickers above it
   * reach the bar. Negative when even that does not fit.
   */
  readonly draftRoom: number | null;
  readonly hasAttachments: boolean;
  readonly canStackImages: boolean;
}) {
  const menuRoom =
    input.commandMenuRoom === null ? Infinity : input.commandMenuRoom - MIN_MENU_HEIGHT;
  const draftRoom = input.draftRoom ?? Infinity;
  const attachmentSize =
    draftRoom < ATTACHMENT_SIZE + ATTACHMENT_GAP ? SHORT_DRAFT_ATTACHMENT_SIZE : ATTACHMENT_SIZE;
  const attachments = !input.hasAttachments
    ? "none"
    : !input.expanded
      ? "inline"
      : input.canStackImages && menuRoom < attachmentSize + ATTACHMENT_GAP
        ? "stack"
        : "strip";

  const stripHeight = attachments === "strip" ? attachmentSize + ATTACHMENT_GAP : 0;
  const growth = Math.min(Math.max(0, menuRoom - stripHeight), draftRoom - stripHeight);
  // Without the strip the composer is already at its minimum height, so a shorter editor frees nothing.
  const editorFloor = attachments === "strip" ? SHORT_DRAFT_EDITOR_MIN_HEIGHT : EDITOR_MIN_HEIGHT;
  const editorMaxHeight = Math.min(
    EDITOR_MAX_HEIGHT,
    Math.max(editorFloor, EDITOR_MIN_HEIGHT + growth),
  );
  return {
    attachments,
    attachmentSize,
    editorMinHeight: Math.min(EDITOR_MIN_HEIGHT, editorMaxHeight),
    editorMaxHeight,
  } as const;
}
