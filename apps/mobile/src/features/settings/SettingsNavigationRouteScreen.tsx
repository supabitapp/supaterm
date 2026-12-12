import { OPTIONAL_NAVIGATION_ENTRIES } from "@supaterm/client-runtime/navigation-entries";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  moveNavigationTab,
  navigationCustomizationAvailable,
  toggleNavigationTabVisibility,
  resolveHiddenNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { Button } from "../../components/ui/Button";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useEnabledNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { resolveWorkspaceTabOrder } from "../layout/workspace/workspace-tabs-state";
import { useGT, useMessages } from "gt-react-native";

export function SettingsNavigationRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const order = useNavigationTabOrder();
  const { layout } = useAdaptiveWorkspaceLayout();
  const capacity = Platform.OS === "android" && layout.usesSplitView ? 5 : 4;
  const enabled = useEnabledNavigationTabs();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = resolveHiddenNavigationTabs(
    AsyncResult.isSuccess(preferences) ? preferences.value.hiddenNavigationTabs : undefined,
  );
  const customizable = navigationCustomizationAvailable();
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  return (
    <SettingsScreen title={gt`Navigation tabs`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <SettingsSection
          title={customizable ? gt`Tab order` : gt`Navigation entries`}
          footer={
            customizable
              ? gt`Phones show the first four enabled sections; Android tablet rails show all enabled sections. Remaining sections appear at the top of Settings. Hidden sections appear only here. Settings always stays last. Saved on this device.`
              : gt`Choose which links appear in navigation. Settings always stays visible. Saved on this device.`
          }
        >
          {order
            .filter(
              (tab) => customizable || OPTIONAL_NAVIGATION_ENTRIES.some((entry) => entry === tab),
            )
            .map((tab, index) => {
              const label = m(WORKSPACE_TAB_LABELS[tab]);
              const isHidden = hidden.includes(tab);
              const position = enabled.indexOf(tab);
              const moveTo = (target: number) => {
                void save({
                  transform: (current) => ({
                    navigationTabOrder: moveNavigationTab(
                      resolveWorkspaceTabOrder(current.navigationTabOrder),
                      tab,
                      target,
                    ),
                  }),
                });
              };
              return (
                <View key={tab}>
                  {index > 0 ? <ListRowSeparator hasLeading /> : null}
                  <View className="min-h-16 flex-row items-center gap-3 ps-4 pe-2 py-1.5">
                    <View className="size-6 items-center justify-center">
                      <SymbolView
                        name={NAVIGATION_TAB_ICONS[tab]}
                        size={20}
                        tintColorClassName={isHidden ? "accent-icon-muted" : "accent-icon"}
                      />
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text textRole="body">{label}</Text>
                      <Text className="text-xs text-foreground-muted">
                        {isHidden
                          ? gt({ context: "navigation tab visibility status" })`Hidden`
                          : !customizable
                            ? gt`Enabled`
                            : position >= 0 && position < capacity
                              ? gt`Tab ${{ position: position + 1 }}`
                              : gt`In Settings`}
                      </Text>
                    </View>
                    <View className="flex-row items-center">
                      <IconButton
                        icon={isHidden ? "eye.slash" : "eye"}
                        accessibilityLabel={
                          isHidden ? gt`Show ${{ tab: label }}` : gt`Hide ${{ tab: label }}`
                        }
                        disabled={!ready}
                        onPress={() => {
                          void save({
                            transform: (current) => ({
                              hiddenNavigationTabs: toggleNavigationTabVisibility(
                                current.hiddenNavigationTabs,
                                tab,
                              ),
                            }),
                          });
                        }}
                      />
                      {customizable ? (
                        <>
                          <IconButton
                            icon="arrow.up"
                            accessibilityLabel={gt`Move ${{ tab: label }} up`}
                            disabled={!ready || index === 0}
                            onPress={() => moveTo(index - 1)}
                          />
                          <IconButton
                            icon="arrow.down"
                            accessibilityLabel={gt`Move ${{ tab: label }} down`}
                            disabled={!ready || index === order.length - 1}
                            onPress={() => moveTo(index + 1)}
                          />
                        </>
                      ) : null}
                    </View>
                  </View>
                </View>
              );
            })}
        </SettingsSection>
        <Button
          label={gt`Reset tabs`}
          tone="text"
          disabled={!ready}
          onPress={() => {
            void save({ navigationTabOrder: [], hiddenNavigationTabs: [] });
          }}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
