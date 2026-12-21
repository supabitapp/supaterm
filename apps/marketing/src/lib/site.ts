import { SUPATERM_DARK_THEME_COLORS as theme } from "@supaterm/shared/themePalettes";

export const TAGLINE = ["Your coding agents.", "Your machines.", "Everywhere."];
export const GITHUB_REPOSITORY_URL = "https://github.com/supabitapp/supaterm";
export const TELEMETRY_DOCS_URL = `${GITHUB_REPOSITORY_URL}/blob/main/docs/user/telemetry.md`;
export const IOS_APP_STORE_URL = "https://apps.apple.com/app/supaterm/id6823077549";
export const ANDROID_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.supaterm.mobile";
export const ICON_DESIGNER_URL = "https://chelsealuna.com";
export const PREVIOUS_ICON_DESIGNER_URL = "https://www.callmemoby.dev/";

export const SITE_COLORS = {
  "--bg": theme.canvas,
  "--fg": theme.text,
  "--fg-muted": theme.sidebarForeground,
  "--fg-dim": theme.textMuted,
  "--border": theme.border,
  "--border-strong": theme.input,
  "--surface": theme.surface,
  "--sidebar": theme.sidebar,
  "--accent": theme.updateForeground,
  "--accent-surface": theme.updateSurface,
  "--warn": theme.warningForeground,
  "--action-fg": theme.messageActionForeground,
  "--action-hover": theme.messageActionHover,
};
