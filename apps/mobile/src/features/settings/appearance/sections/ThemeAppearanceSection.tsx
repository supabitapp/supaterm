import type { ThemeDefinition } from "@supaterm/shared/themePalettes";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { ScopedTheme, ScopedVariables } from "uniwind";

import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListRowSeparator } from "../../../../components/ui/ListSection";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import { SettingsSection } from "../../components/SettingsSection";
import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import {
  findCustomMobileTheme,
  getMobileThemePreviewColors,
  customMobileThemeId,
  MOBILE_THEME_OPTIONS,
  mobileThemeAppearances,
  mobileThemeSupportsAppearance,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../../lib/mobileTheme";
import { getMobileUniwindThemeName } from "../../../../lib/mobileThemeRuntime";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import { msg, useGT, useMessages } from "gt-react-native";
import { AddThemeRow, CustomThemeMenu, ThemeEditorSheet } from "../components/CustomThemes";
import { ThemePreviewPane } from "../components/ThemePreviewPane";

const MODE_LABELS = {
  system: msg({ context: "appearance follows the system" })`System`,
  light: msg({ context: "light appearance" })`Light`,
  dark: msg({ context: "dark appearance" })`Dark`,
};

function ThemeSwatch(props: {
  readonly appearance: MobileThemeAppearance;
  readonly themeId: MobileThemeId;
}) {
  const { systemColorPalettes, customThemes } = useAppearancePreferences();
  const palette = systemColorPalettes?.[props.appearance];
  const colors =
    props.themeId === "material-you" && palette
      ? { canvas: palette.surface, accent: palette.primary, messageAction: palette.tertiary }
      : getMobileThemePreviewColors(props.themeId, props.appearance, customThemes);
  return (
    <View
      className="size-6 justify-center gap-0.5 rounded-md border border-border px-1"
      style={{ backgroundColor: colors.canvas }}
    >
      <View className="h-[3px] w-2.5 rounded-full" style={{ backgroundColor: colors.accent }} />
      <View
        className="h-[3px] w-2 self-end rounded-full"
        style={{ backgroundColor: colors.messageAction }}
      />
    </View>
  );
}

function ModePreview(props: { readonly mode: MobileThemeMode; readonly themeIds: MobileThemeIds }) {
  const { themeVariablesByAppearance } = useAppearancePreferences();
  const appearances = props.mode === "system" ? (["light", "dark"] as const) : [props.mode];
  return (
    <View className="h-24 w-14 self-center rounded-[16px] border-[1.5px] border-border bg-drawer p-[3px]">
      <View className="flex-1 flex-row overflow-hidden rounded-[11px]">
        {appearances.map((appearance) => (
          <ScopedTheme
            key={appearance}
            theme={getMobileUniwindThemeName(props.themeIds[appearance], appearance)}
          >
            <ScopedVariables variables={themeVariablesByAppearance[appearance]}>
              <ThemePreviewPane compact={props.mode === "system"} />
            </ScopedVariables>
          </ScopedTheme>
        ))}
      </View>
      <View className="absolute bottom-[6px] left-1/2 h-1 w-4 -translate-x-1/2 rounded-full bg-foreground-muted" />
    </View>
  );
}

function ThemePicker(props: {
  readonly appearance: MobileThemeAppearance;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { appearance } = props;
  const {
    isReady,
    themeIds,
    customThemes,
    systemColorsAvailable,
    setThemeIdForAppearance,
    setThemeIdForBothAppearances,
  } = useAppearancePreferences();
  const themes = [
    ...MOBILE_THEME_OPTIONS,
    ...customThemes.map((theme) => ({ id: customMobileThemeId(theme), label: theme.label })),
  ].filter(
    (theme) =>
      (theme.id !== "material-you" || systemColorsAvailable) &&
      mobileThemeSupportsAppearance(theme.id, appearance, customThemes),
  );
  const paired = themes.filter((theme) =>
    mobileThemeSupportsAppearance(
      theme.id,
      appearance === "light" ? "dark" : "light",
      customThemes,
    ),
  );
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <SheetScrollView contentContainerClassName="gap-5 px-5 pt-4">
        <SettingsSection title={gt`Sets both light and dark appearances`}>
          {paired.map((theme, index) => (
            <ListChoiceRow
              key={theme.id}
              label={gt`${{ theme: theme.label }} theme`}
              selected={themeIds.light === theme.id && themeIds.dark === theme.id}
              separated={index > 0}
              disabled={!isReady}
              onPress={() => {
                if (themeIds.light === theme.id && themeIds.dark === theme.id) return;
                void Haptics.selectionAsync();
                setThemeIdForBothAppearances(theme.id);
              }}
            />
          ))}
        </SettingsSection>
        <SettingsSection
          title={
            appearance === "light"
              ? gt`Sets the light appearance only`
              : gt`Sets the dark appearance only`
          }
        >
          {themes.map((theme, index) => (
            <ListChoiceRow
              key={theme.id}
              leading={<ThemeSwatch appearance={appearance} themeId={theme.id} />}
              label={theme.label}
              separated={index > 0}
              selected={themeIds[appearance] === theme.id}
              disabled={!isReady}
              onPress={() => {
                if (themeIds[appearance] === theme.id) return;
                void Haptics.selectionAsync();
                setThemeIdForAppearance(appearance, theme.id);
              }}
            />
          ))}
        </SettingsSection>
      </SheetScrollView>
    </Sheet>
  );
}

export function ThemeAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const { isReady, setThemeMode, themeIds, themeMode, customThemes, setThemeIdForBothAppearances } =
    useAppearancePreferences();
  const [editing, setEditing] = useState<{ readonly theme: ThemeDefinition | null } | null>(null);
  const [picker, setPicker] = useState<MobileThemeAppearance | null>(null);
  return (
    <>
      <SettingsSection title={gt`Color scheme`}>
        <View accessibilityRole="radiogroup" className="flex-row gap-1 px-2 py-4">
          {(["system", "light", "dark"] as const).map((id) => {
            const label = MODE_LABELS[id];
            const selected = id === themeMode;
            return (
              <Pressable
                key={id}
                accessibilityLabel={gt`${{ mode: m(label) }} appearance`}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled: !isReady }}
                className="min-w-0 flex-1 items-center gap-2 active:opacity-60"
                disabled={!isReady}
                onPress={() => {
                  if (selected) return;
                  void Haptics.selectionAsync();
                  setThemeMode(id);
                }}
              >
                <View pointerEvents="none">
                  <ModePreview mode={id} themeIds={themeIds} />
                  {selected ? (
                    <View className="absolute -right-2 -bottom-1 size-5 items-center justify-center rounded-full bg-primary ring-2 ring-grouped-card">
                      <SymbolView
                        name="checkmark"
                        size={12}
                        weight="bold"
                        tintColorClassName="accent-primary-foreground"
                      />
                    </View>
                  ) : null}
                </View>
                <Text textRole="footnote" className="text-center font-supaterm-medium">
                  {m(label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </SettingsSection>
      <SettingsSection title={gt`Themes`}>
        {(["light", "dark"] as const).map((id) => {
          const label = MODE_LABELS[id];
          const themeId = themeIds[id];
          const theme =
            findCustomMobileTheme(themeId, customThemes) ??
            MOBILE_THEME_OPTIONS.find((option) => option.id === themeId)!;
          return (
            <View key={id}>
              {id === "dark" ? <ListRowSeparator hasLeading /> : null}
              <ListRow
                label={m(label)}
                detail={theme.label}
                leading={<ThemeSwatch appearance={id} themeId={themeId} />}
                accessibilityLabel={
                  id === "light"
                    ? gt`${{ theme: theme.label }} light theme`
                    : gt`${{ theme: theme.label }} dark theme`
                }
                disabled={!isReady}
                onPress={() => setPicker(id)}
              />
            </View>
          );
        })}
        {customThemes.map((theme) => {
          const id = customMobileThemeId(theme);
          const selected = mobileThemeAppearances(theme).every(
            (appearance) => themeIds[appearance] === id,
          );
          return (
            <View key={id}>
              <ListRowSeparator hasLeading />
              <View className="flex-row items-center pr-3">
                <View className="min-w-0 flex-1">
                  <ListChoiceRow
                    label={theme.label}
                    leading={<ThemeSwatch appearance={theme.appearance} themeId={id} />}
                    selected={selected}
                    disabled={!isReady}
                    onPress={() => {
                      if (selected) return;
                      void Haptics.selectionAsync();
                      setThemeIdForBothAppearances(id);
                    }}
                  />
                </View>
                <CustomThemeMenu theme={theme} onEdit={() => setEditing({ theme })} />
              </View>
            </View>
          );
        })}
        <ListRowSeparator hasLeading />
        <AddThemeRow disabled={!isReady} onCreate={() => setEditing({ theme: null })} />
      </SettingsSection>
      {editing === null ? null : (
        <ThemeEditorSheet theme={editing.theme} onClose={() => setEditing(null)} />
      )}
      {picker ? (
        <ThemePicker
          appearance={picker}
          title={gt`${{ mode: m(MODE_LABELS[picker]) }} appearance`}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </>
  );
}
