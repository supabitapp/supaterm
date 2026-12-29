import { ANSI_SLOTS, type AnsiColors, type AnsiSlot } from "@supaterm/contracts/terminalPalette";
import {
  parseThemeColor,
  solveOklchLightness,
  themeOklchToRgb,
  themeRelativeLuminance,
  themeRgbToHexColor,
} from "@supaterm/shared/themeColors";
import type { ThemeColors } from "@supaterm/shared/themePalettes";

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

export function resolveTerminalPalette(colors: ThemeColors, ansi: AnsiColors = {}) {
  const palette = { ...ansi };
  if (ANSI_SLOTS.every((slot) => palette[slot])) return palette as Record<AnsiSlot, string>;

  const background = parseThemeColor(colors.terminalBackground);
  const surface = themeOklchToRgb(
    background?.alpha
      ? background.color
      : (parseThemeColor(colors.canvas)?.color ?? { L: 0, C: 0, h: 0 }),
  );
  const dark = themeRelativeLuminance(surface) < 0.179;
  const accent = parseThemeColor(colors.accent)?.color;
  const foreground = parseThemeColor(colors.terminalForeground)?.color;
  const red = parseThemeColor(colors.error)?.color.h ?? 25;
  const yellow = parseThemeColor(colors.warning)?.color.h ?? 86;
  const hues = [
    0,
    clamp(red > 300 ? red - 360 : red, 10, 32),
    145,
    clamp(yellow, 76, 98),
    257,
    320,
    198,
    0,
  ];
  const samples = Object.values(ansi).flatMap((hex) => {
    const sample = parseThemeColor(hex)?.color;
    return sample && sample.C > 0.02 ? [sample] : [];
  });
  const average = (key: "L" | "C", fallback: number) =>
    samples.length
      ? samples.reduce((sum, color) => sum + color[key], 0) / samples.length
      : fallback;
  const lightness = dark
    ? clamp(average("L", 0.74), 0.62, 0.8)
    : clamp(average("L", 0.49), 0.38, 0.55);
  const chroma = clamp(average("C", accent?.C ?? 0.13), 0.09, 0.17);

  for (const [index, slot] of ANSI_SLOTS.entries()) {
    if (palette[slot]) continue;
    const base = index % 8;
    const bright = index >= 8;
    const neutral = base === 0 || base === 7;
    const normal = bright ? parseThemeColor(palette[ANSI_SLOTS[base]!])?.color : undefined;
    const tone = neutral ? (base === 0 ? 0.22 : 0.84) : lightness;
    const L = normal?.L ?? tone;
    const h = normal?.h ?? (neutral ? (foreground?.h ?? 0) : hues[base]!);
    const C = normal?.C ?? (neutral ? Math.min(foreground?.C ?? 0, 0.03) : chroma);
    const step = dark ? (L > 0.98 ? -0.1 : 0.11) : L < 0.04 ? 0.1 : -0.1;
    const candidate = { L: bright ? clamp(L + step, 0, 1) : L, C, h };
    const readable = solveOklchLightness(
      candidate,
      [surface],
      neutral ? 3 : 4.5,
      dark ? "lighter" : "darker",
    );
    palette[slot] = themeRgbToHexColor(themeOklchToRgb(readable));
  }
  return palette as Record<AnsiSlot, string>;
}
