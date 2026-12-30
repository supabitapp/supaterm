import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SettingsScreen } from "./components/SettingsScreen";
import { LinkedEnvironmentsSections } from "../connection/LinkedEnvironmentsSection";
import { LocalEnvironmentList } from "../connection/LocalEnvironmentList";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import {} from "../showcase/showcaseEnvironmentRows";
import { useGT } from "gt-react-native";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { AvailableEnvironmentRow, EnvironmentListRow, useOpenSwipe } from "./EnvironmentListRows";
import { refreshServerUpdates, UpdateAllServersSection } from "./UpdateAllServersSection";
const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";
export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const localEnvironments = SHOWCASE_ENABLED
    ? applyShowcaseLocalEnvironmentDisplayUrls(connectedEnvironments)
    : connectedEnvironments;
  const pinnedEnvironments = localEnvironments.filter((environment) => environment.isPinned);
  const unpinnedEnvironments = localEnvironments.filter((environment) => !environment.isPinned);
  const headerIconColor = useUniwindTheme()["--color-icon"];
  const [refreshing, setRefreshing] = useState(false);
  const refreshPendingRef = useRef(false);
  const refresh = async () => {
    if (refreshPendingRef.current) return;
    refreshPendingRef.current = true;
    setRefreshing(true);
    await Promise.all([
      refreshServerUpdates(),
      relaySession ? controller.refreshRelayEnvironments() : null,
    ]);
    refreshPendingRef.current = false;
    setRefreshing(false);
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
          onPress: add,
        },
      ]}
    >
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        {pinnedEnvironments.length > 0 ? (
          <LocalEnvironmentList
            title={gt({ context: "section heading for pinned environments" })`Pinned`}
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
        ) : null}
        {unpinnedEnvironments.length > 0 || pinnedEnvironments.length === 0 ? (
          <LocalEnvironmentList
            title={
              pinnedEnvironments.length > 0
                ? gt({ context: "section heading for unpinned environments" })`Other environments`
                : undefined
            }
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
        ) : null}
        <LinkedEnvironmentsSections />
      </ScrollView>
    </SettingsScreen>
  );
}
