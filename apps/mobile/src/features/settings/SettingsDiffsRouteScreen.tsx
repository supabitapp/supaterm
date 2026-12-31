import { useAtomValue } from "@effect/atom-react";
import { DIFF_COLOR_SCHEMES, diffColorOverrides } from "@supaterm/client-runtime/diff-colors";
import type { DiffColorScheme } from "@supaterm/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  diffColorSchemeAtom,
  diffFilesCollapsedAtom,
  diffIgnoreWhitespaceAtom,
} from "../../state/diff-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/cn";
import { useDiffColorOverrides } from "../diffs/useDiffColorOverrides";
import { changeBackground, changeTone, ReviewChangeBar } from "../review/reviewDiffRendering";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const PREVIEW_LINES = [
  { line: 12, change: "context", code: "export const config = {" },
  { line: 13, change: "delete", code: "  retries: 1," },
  { line: 13, change: "add", code: "  retries: 3," },
  { line: 14, change: "add", code: "  timeout: 5000," },
  { line: 15, change: "context", code: "};" },
] as const;

function DiffPreview() {
  const colors = useDiffColorOverrides();
  const { monoFontFamily } = useAppearancePreferences();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="bg-card py-3"
    >
      {PREVIEW_LINES.map(({ line, change, code }) => (
        <View
          key={code}
          className={cn("flex-row items-center gap-3", changeTone(change))}
          style={changeBackground(change, colors)}
        >
          <ReviewChangeBar change={change} height={28} />
          <AppText textRole="caption" className="w-6 text-right tabular-nums text-foreground-muted">
            {line}
          </AppText>
          <AppText
            textRole="label"
            className="text-foreground-muted"
            style={{ fontFamily: monoFontFamily }}
          >
            {change === "add" ? "+" : change === "delete" ? "−" : " "}
          </AppText>
          <AppText
            textRole="label"
            numberOfLines={1}
            className="flex-1"
            style={{ fontFamily: monoFontFamily }}
          >
            {code}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function DiffColorSwatch({ scheme }: { readonly scheme: DiffColorScheme }) {
  const { themeAppearance } = useAppearancePreferences();
  const colors = diffColorOverrides(scheme, themeAppearance);
  return (
    <View className="flex-row gap-1">
      <View
        className="size-2.5 rounded-full bg-danger-foreground"
        style={colors && { backgroundColor: colors.deleteText }}
      />
      <View
        className="size-2.5 rounded-full bg-adaptive-emerald-600-400"
        style={colors && { backgroundColor: colors.addText }}
      />
    </View>
  );
}

export function SettingsDiffsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const loaded = AsyncResult.isSuccess(useAtomValue(mobilePreferencesAtom));
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const ignoreWhitespace = useAtomValue(diffIgnoreWhitespaceAtom);
  const filesCollapsed = useAtomValue(diffFilesCollapsedAtom);
  const colorScheme = useAtomValue(diffColorSchemeAtom);
  return (
    <SettingsScreen title={gt`Diffs`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt`Diff colors`}>
          <DiffPreview />
          {DIFF_COLOR_SCHEMES.map(({ scheme, label }, index) => (
            <ListChoiceRow
              key={scheme}
              label={m(label)}
              leading={<DiffColorSwatch scheme={scheme} />}
              selected={loaded && scheme === colorScheme}
              separated={index > 0}
              disabled={!loaded}
              onPress={() => void savePreferences({ diffColorScheme: scheme })}
            />
          ))}
        </SettingsSection>
        <SettingsSection separated separatorInset="text">
          <SettingsSwitchRow
            icon="text.word.spacing"
            label={gt`Ignore whitespace`}
            value={ignoreWhitespace}
            disabled={!loaded}
            onValueChange={(diffIgnoreWhitespace) => void savePreferences({ diffIgnoreWhitespace })}
          />
          <SettingsSwitchRow
            icon="arrow.down.right.and.arrow.up.left"
            label={gt`Collapse files`}
            value={filesCollapsed}
            disabled={!loaded}
            onValueChange={(diffFilesCollapsed) => void savePreferences({ diffFilesCollapsed })}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
