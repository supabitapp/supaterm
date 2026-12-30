import { useAtomValue } from "@effect/atom-react";
import { diffColorOverrides } from "@supaterm/client-runtime/diff-colors";

import { diffColorSchemeAtom } from "../../state/diff-preferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function useDiffColorOverrides() {
  const { themeAppearance } = useAppearancePreferences();
  return diffColorOverrides(useAtomValue(diffColorSchemeAtom), themeAppearance);
}
