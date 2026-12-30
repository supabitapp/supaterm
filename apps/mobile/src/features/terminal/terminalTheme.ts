import { resolveTerminalPalette } from "@supaterm/client-runtime/terminal-palette";
import { ANSI_SLOTS } from "@supaterm/contracts/terminalPalette";
import { BUILT_IN_THEMES, STANDARD_TERMINAL } from "@supaterm/shared/themePalettes";
import type { ThemeDefinition } from "@supaterm/shared/themePalettes";
import {
  flattenThemeColor,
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
  customThemes?: ReadonlyArray<ThemeDefinition>,
): TerminalTheme {
  const paletteId = themeId === "material-you" ? "supaterm" : themeId;
  const palette = getMobileThemeColors(paletteId, scheme, customThemes);
  const colors = getMobileThemeVariables(paletteId, scheme, customThemes);
  // The native terminals only read opaque hex, and an added theme can have translucent colors.
  const background = flattenThemeColor(
    themeColorToNativeColor(palette.terminalBackground),
    themeColorToNativeColor(palette.canvas),
  );
  const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === paletteId);
  const ansi = resolveTerminalPalette(
    palette,
    (theme?.terminal?.[scheme] ?? STANDARD_TERMINAL[scheme]).ansi,
  );
  return {
    palette: ansi,
    background,
    foreground: flattenThemeColor(themeColorToNativeColor(palette.terminalForeground), background),
    mutedForeground: colors["--color-foreground-muted"],
    border: colors["--color-border"],
    cursorForeground: flattenThemeColor(
      themeColorToNativeColor(palette.terminalCursor),
      background,
    ),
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
