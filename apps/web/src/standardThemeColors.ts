import {
  SUPATERM_DARK_THEME_COLORS,
  SUPATERM_LIGHT_THEME_COLORS,
  type ThemeColors,
} from "@supaterm/shared/themePalettes";

type Primitives = Readonly<Record<"canvas" | "surface" | "line" | "ink" | "inkMuted", string>>;

const LIGHT: Primitives = {
  canvas: "oklch(1 0 0)",
  surface: "oklch(0.961716 0.002657 286.35)",
  line: "oklch(0.926085 0.005368 286.294)",
  ink: "oklch(0.273326 0.007496 274.683)",
  inkMuted: "oklch(0.525638 0.014257 275.896)",
};

const DARK: Primitives = {
  canvas: "oklch(0.235659 0.007789 274.606)",
  surface: "oklch(0.269639 0.009345 276.757)",
  line: "oklch(0.298565 0.010888 278.197)",
  ink: "oklch(0.919248 0.005502 274.961)",
  inkMuted: "oklch(0.641319 0.013545 275.981)",
};

function chromeRoles(p: Primitives, dark: boolean) {
  return {
    canvas: p.canvas,
    chrome: p.canvas,
    toolbar: p.canvas,
    toolbarForeground: p.ink,
    toolbarBorder: p.line,
    toolbarControl: p.surface,
    toolbarControlForeground: p.ink,
    toolbarControlHover: p.line,
    surface: p.canvas,
    surfaceRaised: dark ? p.surface : p.canvas,
    surfaceOverlay: dark ? p.surface : p.canvas,
    text: p.ink,
    textMuted: p.inkMuted,
    border: p.line,
    input: p.line,
    focus: p.inkMuted,
    accent: p.ink,
    accentForeground: p.canvas,
    secondary: p.surface,
    secondaryForeground: p.ink,
    muted: p.surface,
    mutedForeground: p.inkMuted,
    placeholder: p.inkMuted,
    secondaryLabel: p.inkMuted,
    iconMuted: p.inkMuted,
    accentSurface: p.line,
    accentSurfaceForeground: p.ink,
    messageSurface: p.surface,
    messageForeground: p.ink,
    messageAction: p.ink,
    messageActionForeground: p.canvas,
    messageActionHover: p.ink,
    codeBackground: p.surface,
    codeForeground: p.ink,
    sidebar: dark ? p.canvas : p.surface,
    sidebarForeground: p.ink,
    sidebarMutedForeground: p.inkMuted,
    sidebarControlSurface: dark ? p.surface : p.canvas,
    sidebarRowHover: dark ? p.surface : p.line,
    sidebarRowActive: dark ? p.line : p.canvas,
    sidebarRowSelected: dark ? p.line : p.canvas,
    sidebarBorder: p.line,
    terminalBackground: p.canvas,
    terminalForeground: p.ink,
    terminalCursor: p.ink,
    terminalSelection: p.line,
    terminalScrollbar: p.line,
    terminalScrollbarHover: p.inkMuted,
  } satisfies Partial<ThemeColors>;
}

/** The web default palette: five primitives per appearance carry every chrome role, and the
 * shared palette still supplies the status, update and search-match hues. Mirrors index.css. */
export const STANDARD_LIGHT_THEME_COLORS: ThemeColors = {
  ...SUPATERM_LIGHT_THEME_COLORS,
  ...chromeRoles(LIGHT, false),
};

export const STANDARD_DARK_THEME_COLORS: ThemeColors = {
  ...SUPATERM_DARK_THEME_COLORS,
  ...chromeRoles(DARK, true),
};
