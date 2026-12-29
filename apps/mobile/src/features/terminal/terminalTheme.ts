import { resolveTerminalPalette } from "@supaterm/client-runtime/terminal-palette";
import { ANSI_SLOTS } from "@supaterm/contracts/terminalPalette";
import { BUILT_IN_THEMES, STANDARD_TERMINAL } from "@supaterm/shared/themePalettes";
import {
  getMobileThemeColors,
  getMobileThemeVariables,
  themeColorToNativeColor,
  type MobileThemeId,
} from "../../lib/mobileTheme";

export type TerminalAppearanceScheme = "light" | "dark";

export interface TerminalTheme {
  readonly background: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly border: string;
  readonly cursorForeground: string;
  readonly cursorBackground: string;
  readonly palette: ReturnType<typeof resolveTerminalPalette>;
}

export function getMobileTerminalTheme(
  themeId: MobileThemeId,
  scheme: TerminalAppearanceScheme,
): TerminalTheme {
  const paletteId = themeId === "material-you" ? "supaterm" : themeId;
  const palette = getMobileThemeColors(paletteId, scheme);
  const colors = getMobileThemeVariables(paletteId, scheme);
  const background = themeColorToNativeColor(palette.terminalBackground);
  const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === paletteId);
  const ansi = resolveTerminalPalette(
    palette,
    (theme?.terminal?.[scheme] ?? STANDARD_TERMINAL[scheme]).ansi,
  );
  return {
    palette: ansi,
    background,
    foreground: themeColorToNativeColor(palette.terminalForeground),
    mutedForeground: colors["--color-foreground-muted"],
    border: colors["--color-border"],
    cursorForeground: themeColorToNativeColor(palette.terminalCursor),
    cursorBackground: background,
  };
}

export function buildGhosttyThemeConfig(theme: TerminalTheme): string {
  const lines = [
    `background = ${theme.background}`,
    `foreground = ${theme.foreground}`,
    `cursor-color = ${theme.cursorForeground}`,
    `cursor-text = ${theme.cursorBackground}`,
  ];

  for (const [index, slot] of ANSI_SLOTS.entries()) {
    lines.push(`palette = ${index}=${theme.palette[slot]}`);
  }

  return `${lines.join("\n")}\n`;
}
