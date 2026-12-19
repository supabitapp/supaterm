export const COMMAND_ROW_HEIGHT = 44;
export const EDITOR_MIN_HEIGHT = 72;
export const ATTACHMENT_SIZE = 72;
export const ATTACHMENT_GAP = 10;

const EDITOR_MAX_HEIGHT = 160;
const ATTACHMENT_STRIP_HEIGHT = ATTACHMENT_SIZE + ATTACHMENT_GAP;
const MIN_MENU_HEIGHT = 3 * COMMAND_ROW_HEIGHT;

export function composerMenuLayout(
  extraHeight: number | null,
  attachments: "none" | "images" | "strip",
) {
  if (extraHeight === null) {
    return { stackImages: false, editorMaxHeight: EDITOR_MAX_HEIGHT };
  }

  const available = extraHeight - MIN_MENU_HEIGHT;
  const stackImages = attachments === "images" && available < ATTACHMENT_STRIP_HEIGHT;
  const stripHeight = stackImages || attachments === "none" ? 0 : ATTACHMENT_STRIP_HEIGHT;
  return {
    stackImages,
    editorMaxHeight: Math.min(
      EDITOR_MAX_HEIGHT,
      EDITOR_MIN_HEIGHT + Math.max(0, available - stripHeight),
    ),
  };
}
