import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLanguagePreference } from "../../i18n/I18nProvider";
import {
  SYSTEM_LANGUAGE,
  nativeLanguageName,
  resolveLocale,
} from "@supaterm/client-runtime/locales";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "../../i18n/locales";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { getNativeLocales, useGT } from "gt-react-native";

/** General's row that opens the language picker, showing the current choice. */
export function LanguageSettingsSection() {
  const gt = useGT();
  const language = useLanguagePreference();
  return (
    <SettingsSection>
      <SettingsRow
        icon="globe"
        label={gt`Language`}
        value={
          SUPPORTED_LOCALES.includes(language) ? nativeLanguageName(language) : gt`System default`
        }
        target="SettingsLanguage"
      />
    </SettingsSection>
  );
}

export function SettingsLanguageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const language = useLanguagePreference();
  const systemLocale = resolveLocale(
    SYSTEM_LANGUAGE,
    getNativeLocales(),
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );

  return (
    <SettingsScreen title={gt`Language`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          <SettingsChoiceRow
            label={gt`System default`}
            description={nativeLanguageName(systemLocale)}
            selected={preferencesReady && language === SYSTEM_LANGUAGE}
            disabled={!preferencesReady}
            onPress={() => {
              void savePreferences({ language: SYSTEM_LANGUAGE });
            }}
          />
        </SettingsSection>
        <SettingsSection>
          {SUPPORTED_LOCALES.map((locale, index) => (
            <SettingsChoiceRow
              key={locale}
              label={nativeLanguageName(locale)}
              selected={preferencesReady && language === locale}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences({ language: locale });
              }}
            />
          ))}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
