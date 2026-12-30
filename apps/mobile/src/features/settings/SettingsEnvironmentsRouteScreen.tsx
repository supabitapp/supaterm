import { useNavigation } from "@react-navigation/native";
import { groupEnvironments } from "@supaterm/client-runtime/environment-page";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { LinkSeveralEnvironmentsAction } from "../connection/LinkSeveralEnvironments";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useEnvironmentActions } from "./environmentActions";
import { EnvironmentListRow, useOpenSwipe } from "./EnvironmentListRows";
import { refreshServerUpdates, UpdateAllServersSection } from "./UpdateAllServersSection";

export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const {
    run,
    connections: { connectedEnvironments },
  } = useEnvironmentActions();
  const headerIconColor = useUniwindTheme()["--color-icon"];
  const { pinned, others } = groupEnvironments(connectedEnvironments, ({ isPinned }) => isPinned);

  const [refreshing, setRefreshing] = useState(false);
  const refreshPendingRef = useRef(false);
  const refresh = async () => {
    if (refreshPendingRef.current) return;
    refreshPendingRef.current = true;
    setRefreshing(true);
    try {
      await refreshServerUpdates();
    } finally {
      refreshPendingRef.current = false;
      setRefreshing(false);
    }
  };
  const openSwipe = useOpenSwipe();
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScrollBeginDrag: openSwipe.close,
  });
  const add = () => navigation.navigate("SettingsEnvironmentNew");
  const row = (environment: ConnectedEnvironmentSummary) => (
    <EnvironmentListRow
      key={environment.environmentId}
      environment={environment}
      runAction={run}
      swipe={openSwipe.handlers}
      onOpen={() =>
        navigation.navigate("SettingsEnvironmentDetail", {
          environmentId: environment.environmentId,
        })
      }
    />
  );

  return (
    <SettingsScreen
      title={gt`Environments`}
      actions={[
        {
          accessibilityLabel: gt`Add environment`,
          icon: "plus",
          tintColor: headerIconColor,
          onPress: add,
        },
      ]}
    >
      <SwipeableScrollGateProvider enabled={swipeEnabled}>
        <ScrollView
          alwaysBounceVertical
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-6 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
          {...scrollGateHandlers}
          refreshControl={
            connectedEnvironments.length > 0 ? (
              <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />
            ) : undefined
          }
        >
          {connectedEnvironments.length === 0 ? <NoEnvironments onAdd={add} /> : null}
          <UpdateAllServersSection />
          {pinned.length === 0 ? null : (
            <SettingsSection
              separated
              title={gt({ context: "section heading for pinned environments" })`Pinned`}
            >
              {pinned.map(row)}
            </SettingsSection>
          )}
          {others.length === 0 ? null : (
            <SettingsSection separated title={gt`On this device`}>
              {others.map(row)}
            </SettingsSection>
          )}
          <LinkSeveralEnvironmentsAction />
        </ScrollView>
      </SwipeableScrollGateProvider>
    </SettingsScreen>
  );
}

function NoEnvironments(props: { readonly onAdd: () => void }) {
  const gt = useGT();
  return (
    <View className="items-center gap-2 pt-16">
      <View className="mb-1 size-[72px] items-center justify-center rounded-[18px] border-continuous bg-grouped-card">
        <SymbolView
          name="server.rack"
          size={34}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
      <Text className="text-xl font-supaterm-bold text-foreground">{gt`No machines yet`}</Text>
      <Text className="mb-2 text-center text-base text-foreground-muted">
        {gt`Add the computer where your agents run.`}
      </Text>
      <View className="self-center">
        <Button label={gt`Add environment`} tone="contrast" onPress={props.onAdd} />
      </View>
    </View>
  );
}
