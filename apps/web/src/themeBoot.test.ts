import { describe, expect, it, vi } from "vite-plus/test";
import {
  BUILT_IN_THEMES,
  SUPATERM_LIGHT_THEME_COLORS,
  SUPATERM_DARK_THEME_COLORS,
} from "@supaterm/shared/themePalettes";

import indexHtml from "../index.html?raw";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getStandardThemeColors,
  getThemeDefinition,
  invalidateCustomThemes,
  isKnownThemePreference,
  resolveThemeAppearance,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  toCanonicalThemeColor,
} from "./themePalette";

const THEME_STORAGE_KEY = "supaterm:theme";
const DEFAULT_DARK_CHROME = getStandardThemeColors("dark").chrome;
const DRACULA = getThemeDefinition("dracula")!;

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

type BootResult = {
  isDark: boolean;
  themeId: string | undefined;
  themeSelected: string | undefined;
  backgroundColor: string;
  bootVariables: Record<string, string>;
  metaContent: string | null;
};

function runBootScript(options: {
  storage?: Record<string, string>;
  storageThrows?: boolean;
  prefersDark: boolean;
}): BootResult {
  const classes = new Set<string>();
  const bootVariables: Record<string, string> = {};
  const meta = {
    content: null as string | null,
    setAttribute(_name: string, value: string) {
      this.content = value;
    },
  };
  const documentElement = {
    dataset: {} as Record<string, string | undefined>,
    classList: {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
    },
    style: {
      backgroundColor: "",
      setProperty: (name: string, value: string) => {
        bootVariables[name] = value;
      },
    },
  };
  const fakeDocument = {
    documentElement,
    querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? [meta] : []),
  };
  const fakeWindow = {
    localStorage: {
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("storage blocked");
        return options.storage?.[key] ?? null;
      },
    },
    matchMedia: () => ({ matches: options.prefersDark }),
  };

  const fakeCss = {
    supports: (property: string, value: string) =>
      property === "color" && toCanonicalThemeColor(value) !== null,
  };

  new Function("window", "document", "CSS", bootScript)(fakeWindow, fakeDocument, fakeCss);

  return {
    isDark: classes.has("dark"),
    themeId: documentElement.dataset.themeId,
    themeSelected: documentElement.dataset.themeSelected,
    backgroundColor: documentElement.style.backgroundColor,
    bootVariables,
    metaContent: meta.content,
  };
}

function runtimeResolvedAppearance(
  storage: Record<string, string>,
  prefersDark: boolean,
): "light" | "dark" {
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => ({ matches: prefersDark }),
  });
  invalidateCustomThemes();
  try {
    const raw = storage[THEME_STORAGE_KEY] ?? null;
    const theme = raw !== null && isKnownThemePreference(raw) ? raw : "system";
    const appearanceRaw = storage[THEME_APPEARANCE_MODE_STORAGE_KEY] ?? null;
    const appearanceMode =
      appearanceRaw === "light" || appearanceRaw === "dark" || appearanceRaw === "system"
        ? appearanceRaw
        : theme === "system"
          ? "system"
          : null;
    const followSystem = appearanceMode === "system";
    return resolveThemeAppearance(theme, prefersDark, followSystem, appearanceMode ?? undefined);
  } finally {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  }
}

const ROSEWOOD_DUAL = {
  id: "rosewood",
  label: "Rosewood",
  appearance: "light",
  colors: { canvas: "#f8fbff", text: "#10243d", accent: "#5b6cff" },
  variants: { dark: { canvas: "#101827", text: "#eef5ff", accent: "#7c93ff" } },
};
const CHARCOAL_DARK_ONLY = {
  id: "charcoal",
  label: "Charcoal",
  appearance: "dark",
  colors: { canvas: "#1c1210", text: "#ffe8d9", accent: "#ff7a45" },
};

describe("index.html boot script", () => {
  const parityCases: ReadonlyArray<{
    name: string;
    storage: Record<string, string>;
    prefersDark: boolean;
  }> = [
    { name: "no stored preference on a dark OS", storage: {}, prefersDark: true },
    {
      name: "a dark-only built-in stays dark on a light OS",
      storage: { [THEME_STORAGE_KEY]: "dracula", [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system" },
      prefersDark: false,
    },
    {
      name: "an explicit light mode cannot lighten a dark-only built-in",
      storage: {
        [THEME_STORAGE_KEY]: "dracula",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "light",
      },
      prefersDark: false,
    },
    {
      name: "a light-only built-in stays light on a dark OS",
      storage: {
        [THEME_STORAGE_KEY]: "catppuccin-latte",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
      },
      prefersDark: true,
    },
    {
      name: "a retired built-in falls back to system",
      storage: { [THEME_STORAGE_KEY]: "grove", [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system" },
      prefersDark: true,
    },
    {
      name: "a dual-mode custom theme follows the OS",
      storage: {
        [THEME_STORAGE_KEY]: "rosewood",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([ROSEWOOD_DUAL]),
      },
      prefersDark: true,
    },
    {
      name: "a dark-only custom theme stays dark on a light OS",
      storage: {
        [THEME_STORAGE_KEY]: "charcoal",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([CHARCOAL_DARK_ONLY]),
      },
      prefersDark: false,
    },
    {
      name: "an explicit light mode keeps a light preference on a dark OS",
      storage: { [THEME_STORAGE_KEY]: "light", [THEME_APPEARANCE_MODE_STORAGE_KEY]: "light" },
      prefersDark: true,
    },
    {
      name: "a bare dark preference stays dark on a light OS",
      storage: { [THEME_STORAGE_KEY]: "dark" },
      prefersDark: false,
    },
  ];

  it.each(parityCases)("matches the runtime appearance: $name", ({ storage, prefersDark }) => {
    const boot = runBootScript({ storage, prefersDark });
    expect(boot.isDark).toBe(runtimeResolvedAppearance(storage, prefersDark) === "dark");
  });

  it.each(["light", "dark"] as const)(
    "boots the standard %s palette without a saved selection",
    (appearance) => {
      const colors =
        appearance === "dark" ? SUPATERM_DARK_THEME_COLORS : SUPATERM_LIGHT_THEME_COLORS;
      const boot = runBootScript({ prefersDark: appearance === "dark" });
      expect(boot.backgroundColor).toBe(colors.chrome);
      expect(boot.metaContent).toBe(colors.chrome);
    },
  );

  it("marks built-in and custom themes on the document element", () => {
    const dracula = runBootScript({
      storage: { [THEME_STORAGE_KEY]: "dracula", [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system" },
      prefersDark: true,
    });
    expect(dracula.themeId).toBe("dracula");
    expect(dracula.themeSelected).toBe("true");
    expect(dracula.isDark).toBe(true);

    const rosewood = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "rosewood",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([ROSEWOOD_DUAL]),
      },
      prefersDark: true,
    });
    expect(rosewood.themeId).toBe("rosewood");
    expect(rosewood.isDark).toBe(true);
    expect(rosewood.backgroundColor).toBe(DEFAULT_DARK_CHROME);
    expect(rosewood.bootVariables["--boot-background"]).toBe(ROSEWOOD_DUAL.variants.dark.canvas);
    expect(rosewood.metaContent).toBe(DEFAULT_DARK_CHROME);
  });

  it("keeps every built-in boot splash in sync with the real palettes", () => {
    for (const theme of BUILT_IN_THEMES) {
      // Every built-in carries one appearance, so it boots in that mode even
      // when the global mode asks for the other one.
      for (const mode of ["light", "dark"] as const) {
        const boot = runBootScript({
          storage: {
            [THEME_STORAGE_KEY]: theme.id,
            [THEME_APPEARANCE_MODE_STORAGE_KEY]: mode,
          },
          prefersDark: mode === "dark",
        });
        expect(boot.themeId).toBe(theme.id);
        expect(boot.isDark).toBe(theme.appearance === "dark");
        expect(boot.bootVariables["--boot-background"]).toBe(theme.colors.canvas);
        expect(boot.bootVariables["--boot-foreground"]).toBe(theme.colors.text);
        expect(boot.bootVariables["--boot-accent"]).toBe(theme.colors.accent);
        expect(boot.backgroundColor).toBe(theme.colors.chrome);
        expect(boot.metaContent).toBe(theme.colors.chrome);
      }
    }
  });

  it("lets a dark half go dark when the light-only base cannot", () => {
    const boot = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "parchment",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([
          {
            id: "parchment",
            label: "Parchment",
            appearance: "light",
            colors: { canvas: "#f8fbff", text: "#10243d", accent: "#5b6cff" },
          },
        ]),
        "supaterm:theme-halves:v1": JSON.stringify({ dark: DRACULA.id }),
      },
      prefersDark: true,
    });
    expect(boot.isDark).toBe(true);
    expect(boot.themeId).toBe(DRACULA.id);
  });

  it("ignores a mix half that names an unknown theme", () => {
    const boot = runBootScript({
      storage: {
        [THEME_STORAGE_KEY]: "dracula",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "system",
        "supaterm:theme-halves:v1": JSON.stringify({ dark: "gone-theme" }),
      },
      prefersDark: true,
    });
    expect(boot.themeId).toBe("dracula");
    expect(boot.isDark).toBe(true);
  });
});
