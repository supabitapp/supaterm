import { ANSI_SLOTS } from "@supaterm/contracts/terminalPalette";
import { STANDARD_TERMINAL } from "@supaterm/shared/themePalettes";
import type { GhosttyColor, GhosttyTheme } from "@supaterm/terminal-ghostty/core";
import type { GhosttyTerminalSurface } from "@supaterm/terminal-ghostty/surface";

function parseTerminalColor(value: string, fallback: GhosttyColor): GhosttyColor {
  if (typeof document === "undefined") return fallback;

  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return fallback;

  context.clearRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  if (alpha === 0) return fallback;

  return {
    r: red ?? fallback.r,
    g: green ?? fallback.g,
    b: blue ?? fallback.b,
  };
}

function hexToGhosttyColor(hex: string): GhosttyColor {
  const value = Number.parseInt(hex.slice(1), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function normalizeComputedColor(value: string | null | undefined, fallback: string): string {
  const normalizedValue = value?.trim().toLowerCase();
  if (
    !normalizedValue ||
    normalizedValue === "transparent" ||
    normalizedValue === "rgba(0, 0, 0, 0)" ||
    normalizedValue === "rgba(0 0 0 / 0)"
  ) {
    return fallback;
  }
  return value ?? fallback;
}

function readThemeColor(styles: CSSStyleDeclaration, variable: string, fallback: string): string {
  return normalizeComputedColor(styles.getPropertyValue(variable), fallback);
}

/** The CSS values a terminal theme is made from, cheap to compare before converting them. */
function readTerminalThemeInputs(mountElement: HTMLElement) {
  const owner = mountElement.ownerDocument;
  const drawerSurface =
    mountElement.closest("[data-thread-terminal-drawer]") ??
    owner.querySelector("[data-thread-terminal-drawer]") ??
    owner.body;
  const drawerStyles = getComputedStyle(drawerSurface);
  const themeStyles = getComputedStyle(mountElement);
  const colorScheme = themeStyles.colorScheme;
  const isDark =
    colorScheme === "dark"
      ? true
      : colorScheme === "light"
        ? false
        : owner.documentElement.classList.contains("dark");
  const fallbackBackground = isDark ? "rgb(14, 18, 24)" : "rgb(255, 255, 255)";
  const fallbackForeground = isDark ? "rgb(237, 241, 247)" : "rgb(28, 33, 41)";
  const bodyStyles = getComputedStyle(owner.body);
  const rootThemeStyles = getComputedStyle(owner.documentElement);
  const background = normalizeComputedColor(
    drawerStyles.backgroundColor,
    normalizeComputedColor(bodyStyles.backgroundColor, fallbackBackground),
  );
  const foreground = normalizeComputedColor(
    drawerStyles.color,
    normalizeComputedColor(bodyStyles.color, fallbackForeground),
  );
  return {
    isDark,
    background: readThemeColor(
      themeStyles,
      "--terminal-background",
      readThemeColor(rootThemeStyles, "--terminal-background", background),
    ),
    foreground: readThemeColor(
      themeStyles,
      "--terminal-foreground",
      readThemeColor(rootThemeStyles, "--terminal-foreground", foreground),
    ),
    cursor: readThemeColor(
      themeStyles,
      "--terminal-cursor",
      isDark ? "rgb(180, 203, 255)" : "rgb(38, 56, 78)",
    ),
    selectionBackground: readThemeColor(
      themeStyles,
      "--terminal-selection-background",
      isDark ? "rgba(180, 203, 255, 0.25)" : "rgba(37, 63, 99, 0.2)",
    ),
    ansi: ANSI_SLOTS.map((slot) => {
      const value = themeStyles.getPropertyValue(`--terminal-ansi-${slot}`).trim();
      const fallback = STANDARD_TERMINAL[isDark ? "dark" : "light"].ansi[slot]!;
      return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    }),
  };
}

function terminalThemeFromInputs({
  isDark,
  background,
  foreground,
  cursor,
  selectionBackground,
  ansi,
}: ReturnType<typeof readTerminalThemeInputs>): GhosttyTheme {
  return {
    background: parseTerminalColor(
      background,
      isDark ? { r: 14, g: 18, b: 24 } : { r: 255, g: 255, b: 255 },
    ),
    foreground: parseTerminalColor(
      foreground,
      isDark ? { r: 237, g: 241, b: 247 } : { r: 28, g: 33, b: 41 },
    ),
    cursor: parseTerminalColor(
      cursor,
      isDark ? { r: 180, g: 203, b: 255 } : { r: 38, g: 56, b: 78 },
    ),
    palette: ansi.map(hexToGhosttyColor),
    selectionBackground,
  };
}

/**
 * The mount's current theme, and an `observe` that re-themes its surface only when a color changed.
 * Root class and style also change for scroll locks and the like, which leave the colors alone.
 */
export function trackTerminalTheme(mount: HTMLElement) {
  const initial = readTerminalThemeInputs(mount);
  let applied = JSON.stringify(initial);
  return {
    theme: terminalThemeFromInputs(initial),
    observe(surface: GhosttyTerminalSurface) {
      const sync = () => {
        const inputs = readTerminalThemeInputs(mount);
        const next = JSON.stringify(inputs);
        if (next === applied) return;
        applied = next;
        surface.setTheme(terminalThemeFromInputs(inputs));
      };
      // The theme can change while the surface loads.
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(mount.ownerDocument.documentElement, {
        attributeFilter: ["class", "style"],
      });
      return () => observer.disconnect();
    },
  };
}
