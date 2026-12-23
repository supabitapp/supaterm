import {
  flattenThemeColor,
  themeColorWithAlpha,
  type MobileThemeMode,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

export interface WidgetPalette {
  background: string;
  foreground: string;
  secondary: string;
  track: string;
  danger: string;
  warning: string;
  question: string;
  success: string;
  heat: string[];
}

export interface WidgetTheme {
  mode: MobileThemeMode;
  light: WidgetPalette;
  dark: WidgetPalette;
}

/** The thread list's status colors that do not come from the theme. */
const STATUS_COLORS = {
  light: { question: "#4f39f6", success: "#007a55" },
  dark: { question: "#a3b3ff", success: "#00d492" },
};

const HEAT_ALPHA = [0.08, 0.25, 0.45, 0.7, 0.95];

export function createWidgetTheme(
  mode: MobileThemeMode,
  palettes: Readonly<Record<"light" | "dark", MobileThemeVariables>>,
): WidgetTheme {
  const palette = (appearance: "light" | "dark") => {
    const variables = palettes[appearance];
    return {
      background: variables["--color-card"],
      foreground: variables["--color-foreground"],
      secondary: variables["--color-foreground-secondary"],
      // Surface tokens can coincide; a foreground blend keeps the unfilled track visible.
      track: flattenThemeColor(
        themeColorWithAlpha(variables["--color-foreground"], 0.07),
        variables["--color-card"],
      ),
      danger: variables["--color-danger-foreground"],
      warning: variables["--color-warning-foreground"],
      ...STATUS_COLORS[appearance],
      heat: HEAT_ALPHA.map((alpha) =>
        flattenThemeColor(
          themeColorWithAlpha(variables["--color-foreground"], alpha),
          variables["--color-card"],
        ),
      ),
    };
  };
  return { mode, light: palette("light"), dark: palette("dark") };
}
