import { useNavigation } from "@react-navigation/native";
import { groupEnvironments } from "@supaterm/client-runtime/environment-page";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { LinkSeveralEnvironmentsAction } from "../connection/LinkSeveralEnvironments";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useEnvironmentActions } from "./environmentActions";
import { EnvironmentEmptyState } from "./EnvironmentEmptyState";
import { EnvironmentListRow, useOpenSwipe } from "./EnvironmentListRows";
import { FleetSection } from "./fleet/FleetSection";
import { refreshServerUpdates, UpdateAllServersSection } from "./UpdateAllServersSection";

export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const {
    run,
    connections: { connectedEnvironments },
  } = useEnvironmentActions();
  const { pinned, others } = groupEnvironments(connectedEnvironments, ({ isPinned }) => isPinned);

  const [refreshing, setRefreshing] = useState(false);
  const refreshPendingRef = useRef(false);
  const refresh = () => {
    if (refreshPendingRef.current) return;
    refreshPendingRef.current = true;
    setRefreshing(true);
    return refreshServerUpdates().finally(() => {
      refreshPendingRef.current = false;
      setRefreshing(false);
    });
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
      actions={
        connectedEnvironments.length === 0
          ? []
          : [{ accessibilityLabel: gt`Add environment`, icon: "plus", onPress: add }]
      }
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
          {connectedEnvironments.length === 0 ? (
            <EnvironmentEmptyState
              title={gt`No machines yet`}
              detail={gt`Add the computer where your agents run.`}
              action={gt`Add environment`}
              onPress={add}
            />
          ) : null}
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
            <SettingsSection separated title={pinned.length > 0 ? gt`On this device` : undefined}>
              {others.map(row)}
            </SettingsSection>
          )}
          <FleetSection />
          <LinkSeveralEnvironmentsAction />
        </ScrollView>
      </SwipeableScrollGateProvider>
    </SettingsScreen>
  );
}
