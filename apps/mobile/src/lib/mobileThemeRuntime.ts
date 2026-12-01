import { resolveTextScaleVariables } from "./appearancePreferences";
import type { UniwindConfig } from "uniwind";
import { BUILT_IN_THEME_IDS } from "@supaterm/shared/themePalettes";
import {
  resolveFontFamilyVariables,
  type MobileFontId,
  type MobileMonoFontId,
} from "./fontFamilies";
import {
  DEFAULT_MOBILE_THEME_ID,
  mobileThemeSupportsAppearance,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeMode,
} from "./mobileTheme";

export type MobileUniwindThemeName = UniwindConfig["themes"][number];

export interface MobileThemeRuntimeState {
  readonly baseFontSize: number;
  readonly fontId: MobileFontId;
  readonly monoFontId: MobileMonoFontId;
  readonly themeAppearance: MobileThemeAppearance;
  readonly themeMode: MobileThemeMode;
}

export type MobileThemeRuntimeOperation =
  | {
      readonly kind: "update-text-variables";
      readonly themeName: "light" | "dark" | MobileUniwindThemeName;
      readonly variables: Readonly<Record<string, string | number>>;
    }
  | {
      readonly kind: "set-appearance-mode";
      readonly appearance: MobileThemeAppearance;
      readonly themeMode: MobileThemeMode;
    };

const UNIWIND_THEME_NAMES: ReadonlyArray<"light" | "dark" | MobileUniwindThemeName> = [
  "light",
  "dark",
  ...BUILT_IN_THEME_IDS.flatMap((themeId) =>
    (["light", "dark"] as const).flatMap((appearance) =>
      mobileThemeSupportsAppearance(themeId, appearance)
        ? [getMobileUniwindThemeName(themeId, appearance)]
        : [],
    ),
  ),
];

export function getMobileUniwindThemeName(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): MobileUniwindThemeName {
  return themeId === DEFAULT_MOBILE_THEME_ID ||
    themeId === "material-you" ||
    !mobileThemeSupportsAppearance(themeId, appearance)
    ? appearance
    : (`${themeId}-${appearance}` as MobileUniwindThemeName);
}

export function createMobileThemeRuntimeOperations(
  previous: MobileThemeRuntimeState | null,
  next: MobileThemeRuntimeState,
): ReadonlyArray<MobileThemeRuntimeOperation> {
  const operations: MobileThemeRuntimeOperation[] = [];

  if (
    previous === null ||
    previous.baseFontSize !== next.baseFontSize ||
    previous.fontId !== next.fontId ||
    previous.monoFontId !== next.monoFontId
  ) {
    const variables = {
      ...resolveTextScaleVariables(next.baseFontSize),
      ...resolveFontFamilyVariables(next.fontId, next.monoFontId),
    };
    for (const themeName of UNIWIND_THEME_NAMES) {
      operations.push({ kind: "update-text-variables", themeName, variables });
    }
  }

  if (previous === null || previous.themeMode !== next.themeMode) {
    operations.push({
      kind: "set-appearance-mode",
      appearance: next.themeAppearance,
      themeMode: next.themeMode,
    });
  }

  return operations;
}
