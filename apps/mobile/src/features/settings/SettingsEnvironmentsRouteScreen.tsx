import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@supaterm/contracts";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { SettingsScreen } from "./components/SettingsScreen";
import { LinkedEnvironmentsSections } from "../connection/LinkedEnvironmentsSection";
import { LocalEnvironmentList } from "../connection/LocalEnvironmentList";
import { PullRequestRoutingSettings } from "../connection/PullRequestRoutingSettings";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  applyShowcaseLocalEnvironmentDisplayUrls,
  resolveShowcaseEnvironmentUpdateDisplayUrl,
} from "../showcase/showcaseEnvironmentRows";
import { T, useGT } from "gt-react-native";
const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";
export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onSetEnvironmentEnabled,
    onSetEnvironmentPinned,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const localEnvironments = SHOWCASE_ENABLED
    ? applyShowcaseLocalEnvironmentDisplayUrls(connectedEnvironments)
    : connectedEnvironments;
  const pinnedEnvironments = localEnvironments.filter((environment) => environment.isPinned);
  const unpinnedEnvironments = localEnvironments.filter((environment) => !environment.isPinned);
  const headerIconColor = useUniwindTheme()["--color-icon"];
  const openEnvironment = (environmentId: EnvironmentId) => {
    navigation.navigate("SettingsEnvironmentDetail", { environmentId });
  };
  const handleUpdateEnvironment = (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => {
    if (!SHOWCASE_ENABLED) return onUpdateEnvironment(environmentId, updates);
    const actualEnvironment = connectedEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    const presentedEnvironment = localEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    return onUpdateEnvironment(environmentId, {
      ...updates,
      displayUrl:
        actualEnvironment && presentedEnvironment
          ? resolveShowcaseEnvironmentUpdateDisplayUrl({
              actualDisplayUrl: actualEnvironment.displayUrl,
              presentedDisplayUrl: presentedEnvironment.displayUrl,
              submittedDisplayUrl: updates.displayUrl,
            })
          : updates.displayUrl,
    });
  };
  return (
    <SettingsScreen
      title={gt`Environments`}
      actions={[
        {
          accessibilityLabel: gt`Connect an environment`,
          icon: "plus",
          tintColor: headerIconColor,
          onPress: () => navigation.navigate("SettingsEnvironmentNew"),
        },
      ]}
    >
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        {pinnedEnvironments.length > 0 ? (
          <View collapsable={false} className="gap-2">
            <Text
              accessibilityRole="header"
              textRole="footnote"
              className="px-4 font-supaterm-medium text-foreground-secondary"
            >
              <T context="section heading for pinned environments">Pinned</T>
            </Text>
            <LocalEnvironmentList
              environments={pinnedEnvironments}
              expandedId={null}
              onToggle={openEnvironment}
              opensDetails
              onReconnect={onReconnectEnvironment}
              onRemove={onRemoveEnvironmentPress}
              onSetEnabled={onSetEnvironmentEnabled}
              onSetPinned={onSetEnvironmentPinned}
              onUpdate={handleUpdateEnvironment}
            />
          </View>
        ) : null}
        {unpinnedEnvironments.length > 0 || pinnedEnvironments.length === 0 ? (
          <View
            collapsable={false}
            className={pinnedEnvironments.length > 0 ? "mt-5 gap-2" : undefined}
          >
            {pinnedEnvironments.length > 0 ? (
              <Text
                accessibilityRole="header"
                textRole="footnote"
                className="px-4 font-supaterm-medium text-foreground-secondary"
              >
                <T context="section heading for unpinned environments">Other environments</T>
              </Text>
            ) : null}
            <LocalEnvironmentList
              environments={unpinnedEnvironments}
              expandedId={null}
              onToggle={openEnvironment}
              opensDetails
              onReconnect={onReconnectEnvironment}
              onRemove={onRemoveEnvironmentPress}
              onSetEnabled={onSetEnvironmentEnabled}
              onSetPinned={onSetEnvironmentPinned}
              onUpdate={handleUpdateEnvironment}
            />
          </View>
        ) : null}
        <LinkedEnvironmentsSections />
        <PullRequestRoutingSettings />
      </ScrollView>
    </SettingsScreen>
  );
}
