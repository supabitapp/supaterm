import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { LegendList } from "@legendapp/list/react-native";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  filterThirdPartyLicenseEntries,
  findThirdPartyLicenseEntry,
  formatLicenseBundles,
  thirdPartyLicenseEntryKey,
} from "@supaterm/shared/thirdPartyLicenses";
import { useMemo, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { type AppBarSearch, listSearchMode } from "../../components/ui/AppBar";
import { ListRow } from "../../components/ui/ListRow";
import { CompactListContext, ListRowSeparator } from "../../components/ui/ListSection";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { SettingsScreen } from "./components/SettingsScreen";

import { getMobileThirdPartyLicenses } from "./mobileThirdPartyLicenses";
import { T, useGT, useMessages } from "gt-react-native";

const LICENSE_ROW_MIN_HEIGHT = 66;

function useMobileThirdPartyLicenses() {
  const m = useMessages();
  return useMemo(() => {
    try {
      return getMobileThirdPartyLicenses(m);
    } catch {
      return null;
    }
  }, [m]);
}

export function SettingsOpenSourceLicensesRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const [query, setQuery] = useState("");
  const insets = useSafeAreaInsets();
  const search: AppBarSearch = {
    value: query,
    onChangeText: setQuery,
    mode: listSearchMode,
    placeholder: gt`Search packages`,
    accessibilityLabel: gt`Search open-source licenses`,
    clearAccessibilityLabel: gt`Clear package search`,
  };
  const manifest = useMobileThirdPartyLicenses();
  const entries = manifest?.entries ?? [];
  const filteredEntries = filterThirdPartyLicenseEntries(entries, query, messages);

  if (!manifest) {
    return (
      <SettingsScreen title={gt`Open source licenses`}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-base text-foreground-muted">
            <T>License notices are unavailable in this build.</T>
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={gt`Open source licenses`} search={search}>
      <LegendList
        recycleItems={false}
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: Platform.OS === "ios" ? 18 : Math.max(insets.bottom, 18) + 18,
        }}
        contentInsetAdjustmentBehavior="automatic"
        data={filteredEntries}
        extraData={filteredEntries.length}
        estimatedItemSize={LICENSE_ROW_MIN_HEIGHT}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={thirdPartyLicenseEntryKey}
        ListEmptyComponent={
          <View className="items-center px-6 py-12">
            <Text className="text-center text-base text-foreground-muted">
              <T>No licenses match that search.</T>
            </Text>
          </View>
        }
        renderItem={({ item, index }) => (
          <View
            className="justify-center overflow-hidden border-continuous bg-grouped-card"
            style={{
              minHeight: LICENSE_ROW_MIN_HEIGHT,
              borderTopLeftRadius: index === 0 ? MOBILE_SHAPE.group.compact : 0,
              borderTopRightRadius: index === 0 ? MOBILE_SHAPE.group.compact : 0,
              borderBottomLeftRadius:
                index === filteredEntries.length - 1 ? MOBILE_SHAPE.group.compact : 0,
              borderBottomRightRadius:
                index === filteredEntries.length - 1 ? MOBILE_SHAPE.group.compact : 0,
            }}
          >
            <CompactListContext value>
              <ListRow
                label={item.name}
                labelLines={1}
                labelEllipsizeMode="middle"
                description={[item.version, item.license].filter(Boolean).join(" · ")}
                onPress={() =>
                  navigation.navigate("SettingsOpenSourceLicense", {
                    entryKey: thirdPartyLicenseEntryKey(item),
                  })
                }
              />
            </CompactListContext>
            {index > 0 ? (
              <View pointerEvents="none" className="absolute inset-x-0 top-0">
                <ListRowSeparator />
              </View>
            ) : null}
          </View>
        )}
        showsVerticalScrollIndicator={false}
      />
    </SettingsScreen>
  );
}

type LicenseDetailProps = StaticScreenProps<{ readonly entryKey: string }>;

export function SettingsOpenSourceLicenseRouteScreen({ route }: LicenseDetailProps) {
  const messages = useMessages();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const manifest = useMobileThirdPartyLicenses();
  const entry = manifest
    ? findThirdPartyLicenseEntry(manifest.entries, route.params.entryKey)
    : undefined;
  const sourceUrl = entry?.sourceUrl?.match(/^https?:\/\//) ? entry.sourceUrl : null;

  if (!entry) {
    return (
      <SettingsScreen title={gt`License notice`}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-base text-foreground-muted">
            <T>This license notice is unavailable.</T>
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={gt`License notice`}>
      <ScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-1 border-b border-separator pb-3">
          <Text accessibilityRole="header" textRole="title" className="font-supaterm-semibold">
            {entry.name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {[entry.version, entry.license, formatLicenseBundles(entry.bundles, messages)]
              .filter((value): value is string => Boolean(value))
              .join(" · ")}
          </Text>
          {sourceUrl ? (
            <Pressable
              accessibilityHint={gt`Opens the project website`}
              accessibilityRole="link"
              onPress={() => void tryOpenExternalUrl(sourceUrl)}
              className="min-h-[48px] max-w-full flex-row items-center gap-2 self-start py-2 active:opacity-60"
            >
              <Text textRole="footnote" className="shrink font-supaterm-medium text-primary-text">
                <T>Project source</T>
              </Text>
              <SymbolView
                name="arrow.up.right"
                size={16}
                tintColorClassName={"accent-primary-text"}
                type="monochrome"
                weight="semibold"
              />
            </Pressable>
          ) : null}
        </View>

        <Text selectable textRole="body">
          {entry.noticeText}
        </Text>
      </ScrollView>
    </SettingsScreen>
  );
}
