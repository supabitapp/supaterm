import type { SidebarRowToken } from "@supaterm/client-runtime/thread-row-layout";

export * from "@supaterm/client-runtime/thread-row-layout";

/** A row at rest. Its lines inherit the text tone, so a highlighted row can raise all of them. */
export const SIDEBAR_RESTING_ROW_CLASS_NAME =
  "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground";

export const SIDEBAR_ROW_ACTION_CLASS_NAME =
  "inline-flex h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none transition-[color,background-color] hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export const SIDEBAR_ROW_ACTION_MUTED_CLASS_NAME = "text-muted-foreground/65 hover:text-foreground";

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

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
