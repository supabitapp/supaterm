import { describe, expect, it } from "vite-plus/test";
import { BUILT_IN_THEMES, getThemeColorsForAppearance } from "@supaterm/shared/themePalettes";

import { themeColorToNativeColor } from "../../lib/mobileTheme";

import { buildGhosttyThemeConfig, getMobileTerminalTheme } from "./terminalTheme";

describe("getMobileTerminalTheme", () => {
  it("uses the shared default light terminal colors", () => {
    expect(getMobileTerminalTheme("supaterm", "light")).toMatchObject({
      background: "#ffffff",
      foreground: "#2b2c31",
      cursorForeground: "#26272b",
      cursorBackground: "#ffffff",
    });
  });

  it("uses the shared default dark terminal colors", () => {
    expect(getMobileTerminalTheme("supaterm", "dark")).toMatchObject({
      background: "#1d1e22",
      foreground: "#dcdde2",
      cursorForeground: "#e3e4e8",
      cursorBackground: "#1d1e22",
    });
  });
  it("uses the selected theme for ANSI colors", () => {
    const standard = getMobileTerminalTheme("supaterm", "dark");
    const nord = getMobileTerminalTheme("nord", "dark");

    expect(nord.background).not.toBe(standard.background);
    expect(nord.cursorForeground).not.toBe(standard.cursorForeground);
    expect(nord.palette.red).not.toBe(standard.palette.red);
    expect(nord.palette.red).toBe(
      BUILT_IN_THEMES.find((theme) => theme.id === "nord")!.terminal!.dark!.ansi.red,
    );
  });

  it("uses the canonical desktop terminal roles for built-in themes", () => {
    const theme = BUILT_IN_THEMES.find((candidate) => candidate.id === "nord")!;
    const colors = getThemeColorsForAppearance(theme, "dark")!;
    const terminal = getMobileTerminalTheme("nord", "dark");

    expect(terminal.background).toBe(themeColorToNativeColor(colors.terminalBackground));
    expect(terminal.foreground).toBe(themeColorToNativeColor(colors.terminalForeground));
    expect(terminal.cursorForeground).toBe(themeColorToNativeColor(colors.terminalCursor));
  });
});

describe("buildGhosttyThemeConfig", () => {
  it("serializes theme colors into a ghostty config file", () => {
    const config = buildGhosttyThemeConfig(getMobileTerminalTheme("supaterm", "dark"));

    expect(config).toContain("background = #1d1e22");
    expect(config).toContain("foreground = #dcdde2");
    expect(config).toContain("cursor-color = #e3e4e8");
    expect(config).toContain("palette = 0=#25262b");
    expect(config).toContain("palette = 15=#f4f5f8");
    expect(config.endsWith("\n")).toBe(true);
  });
});
