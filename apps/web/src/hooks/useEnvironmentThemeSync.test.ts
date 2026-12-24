import type { EnvironmentTheme } from "@supaterm/contracts/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const NIGHTFALL_THEME = {
  id: "nightfall",
  name: "Nightfall",
  appearance: "dark",
  canvas: "#1a1b26",
  accent: "#7aa2f7",
} as const satisfies EnvironmentTheme;

const LIGHT_THEME = {
  ...NIGHTFALL_THEME,
  appearance: "light",
  canvas: "#eff1f5",
} as const satisfies EnvironmentTheme;

async function setupThemeSync(mode: "dark" | "system" = "dark") {
  const storage = new Map<string, string>([["supaterm:theme", NIGHTFALL_THEME.id]]);
  const styles = new Map<string, string>();
  const classes = new Set<string>();
  const root = {
    dataset: {} as Record<string, string>,
    style: {
      setProperty: (name: string, value: string) => styles.set(name, value),
      removeProperty: (name: string) => styles.delete(name),
    },
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      toggle: (name: string, enabled: boolean) =>
        enabled ? classes.add(name) : classes.delete(name),
      contains: (name: string) => classes.has(name),
    },
  };
  vi.stubGlobal("document", { documentElement: root });
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    matchMedia: () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  vi.stubGlobal("requestAnimationFrame", vi.fn());

  let readSnapshot: (() => unknown) | undefined;
  const effects: Array<() => void> = [];
  vi.doMock("react", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react")>()),
    useCallback: <A>(callback: A) => callback,
    useEffect: (effect: () => void) => effects.push(effect),
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => {
      readSnapshot = getSnapshot;
      return getSnapshot();
    },
  }));
  const { Atom } = await import("effect/reactivity");
  const publishedAtom = Atom.make<ReadonlyArray<EnvironmentTheme>>([NIGHTFALL_THEME]);
  vi.doMock("../state/server", () => ({ themeServerEnvironmentThemesAtom: publishedAtom }));

  const palette = await import("../themePalette");
  storage.set(palette.THEME_APPEARANCE_MODE_STORAGE_KEY, mode);
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  const { useTheme } = await import("./useTheme");
  const { startEnvironmentThemeRepaint } = await import("./useEnvironmentTheme");
  stopRepaint = startEnvironmentThemeRepaint();
  const flushEffects = () => {
    for (const effect of effects.splice(0)) effect();
  };
  const publish = (themes: ReadonlyArray<EnvironmentTheme>) => {
    appAtomRegistry.set(publishedAtom, themes);
    const theme = useTheme();
    flushEffects();
    return theme;
  };
  publish([NIGHTFALL_THEME]);

  return { publish, palette, root, styles, readSnapshot: () => readSnapshot?.() };
}

let stopRepaint: (() => void) | undefined;

afterEach(() => {
  stopRepaint?.();
  stopRepaint = undefined;
  vi.doUnmock("react");
  vi.doUnmock("../state/server");
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("published theme refresh", () => {
  it("keeps a draft visible while updating the stored selection underneath it", async () => {
    const { publish, palette, root, styles } = await setupThemeSync();
    const draft = { ...palette.getStandardThemeColors("light"), canvas: "#234567" };
    palette.applyThemeColorPreview(draft, "light");
    const canvasVariable = palette.getThemeColorVariable("canvas");

    const expectPreview = () => {
      expect(root.dataset.themeId).toBe(palette.THEME_PREVIEW_ID);
      expect(styles.get(canvasVariable)).toBe(draft.canvas);
      expect(root.classList.contains("dark")).toBe(false);
    };
    expect(publish([LIGHT_THEME]).resolvedTheme).toBe("light");
    expectPreview();
    publish([LIGHT_THEME, { ...NIGHTFALL_THEME, id: "unused-theme" }]);
    expectPreview();
    expect(publish([]).theme).toBe("system");
    expectPreview();

    const current = publish([{ ...NIGHTFALL_THEME, canvas: "#112233" }]);
    expect(current.theme).toBe(NIGHTFALL_THEME.id);
    expect(current.resolvedTheme).toBe("dark");
    expectPreview();

    current.refreshTheme();
    expect(root.dataset.themeId).toBe(NIGHTFALL_THEME.id);
    expect(styles.get(canvasVariable)).toBe(
      palette.getThemeDefinition(NIGHTFALL_THEME.id)?.colors.canvas,
    );
    expect(root.classList.contains("dark")).toBe(true);
    expect(palette.getThemePreviewAppearance()).toBeNull();
  });

  it("keeps a draft visible when default adoption changes the theme and appearance", async () => {
    const { publish, palette, root, readSnapshot } = await setupThemeSync();
    const current = publish([NIGHTFALL_THEME]);
    palette.applyThemeColorPreview(palette.getStandardThemeColors("dark"), "dark");

    expect(current.setTheme("catppuccin-latte")).toBe(true);
    expect(current.setAppearanceMode("light")).toBe(true);
    expect(readSnapshot()).toMatchObject({
      theme: "catppuccin-latte",
      appearanceMode: "light",
      resolvedTheme: "light",
    });
    expect(root.dataset.themeId).toBe(palette.THEME_PREVIEW_ID);
    expect(root.classList.contains("dark")).toBe(true);

    current.refreshTheme();
    expect(root.dataset.themeId).toBe("catppuccin-latte");
    expect(root.classList.contains("dark")).toBe(false);
    expect(palette.getThemePreviewAppearance()).toBeNull();
  });
});
