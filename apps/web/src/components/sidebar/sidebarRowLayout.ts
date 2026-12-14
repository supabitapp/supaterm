import type { SidebarRowToken } from "@supaterm/client-runtime/thread-row-layout";

export * from "@supaterm/client-runtime/thread-row-layout";

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

export const SIDEBAR_ROW_ICON_COLUMN_CLASS_NAME = "size-4";
// The icon column's size-4 plus the gap-1.5 that follows it.
export const SIDEBAR_ROW_PAST_ICON_COLUMN_CLASS_NAME = "ps-5.5";
export const SIDEBAR_ROW_FIRST_ITEM_PAST_ICON_COLUMN_CLASS_NAME = "first:ps-5.5";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short branch
 * keeps its full width beside a long project name. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "branch":
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
