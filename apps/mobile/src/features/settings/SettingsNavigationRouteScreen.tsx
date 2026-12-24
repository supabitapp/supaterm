import { OPTIONAL_NAVIGATION_ENTRIES } from "@supaterm/client-runtime/navigation-entries";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NAVIGATION_TAB_ORDER,
  moveNavigationTab,
  navigationCustomizationAvailable,
  toggleNavigationTabVisibility,
  resolveHiddenNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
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
  const isDefault =
    hidden.length === 0 && order.every((tab, index) => tab === NAVIGATION_TAB_ORDER[index]);
  const save = useAtomCommand(saveMobilePreferences);
  return (
    <SettingsScreen title={gt`Navigation tabs`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={customizable ? gt`Tab order` : undefined}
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
                  <ListRowLayout
                    icon={NAVIGATION_TAB_ICONS[tab]}
                    label={label}
                    description={
                      !customizable
                        ? undefined
                        : isHidden
                          ? gt({ context: "navigation tab visibility status" })`Hidden`
                          : position >= 0 && position < capacity
                            ? gt`Tab ${{ position: position + 1 }}`
                            : gt`In Settings`
                    }
                    accessory={
                      <>
                        <ThemedSwitch
                          accessibilityLabel={label}
                          accessibilityHint={
                            isHidden ? gt`Show ${{ tab: label }}` : gt`Hide ${{ tab: label }}`
                          }
                          value={!isHidden}
                          disabled={!ready}
                          onValueChange={() => {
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
                          <View className="flex-row items-center">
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
                          </View>
                        ) : null}
                      </>
                    }
                  />
                </View>
              );
            })}
        </SettingsSection>
        <SettingsSection>
          <ListActionRow
            icon="arrow.uturn.backward"
            label={gt`Reset tabs`}
            disabled={!ready || isDefault}
            onPress={() => {
              void save({ navigationTabOrder: [], hiddenNavigationTabs: [] });
            }}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
