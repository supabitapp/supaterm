import { useAtomValue } from "@effect/atom-react";
import native from "@supaterm/mobile-push";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  gateway,
  refreshPush,
  notificationsAllowed,
  setPushPreferences,
  testPush,
} from "../push/mobilePush";
import { eligiblePushHosts } from "../push/PushCoordinator";
import { activePushHosts, pushPreferences } from "../push/subscriptions";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(pushPreferences);
  const hosts = useAtomValue(eligiblePushHosts);
  const active = useAtomValue(activePushHosts);
  const host = hosts.find(({ environmentId }) => active.has(environmentId));
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [feedback, setFeedback] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  const [liveBlocked, setLiveBlocked] = useState(false);
  const ios = Platform.OS === "ios";
  const promoted = Platform.OS === "android" && Platform.Version >= 36;
  const liveLabel = ios
    ? gt`Live Activities`
    : promoted
      ? gt`Agent Live Updates`
      : gt`Ongoing agent activity`;
  const enabled = preferences?.enabled === true;
  const disabled = !gateway || !preferences || busy !== null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- permissions can change in system settings while this screen is open
  useEffect(() => {
    if (!gateway || !native) return;
    const module = native;
    let current = true;
    const check = () => {
      void notificationsAllowed().then(
        (allowed) => {
          if (current) setBlocked(!allowed);
        },
        () => {
          if (current) setBlocked(true);
        },
      );
      if (enabled && (Platform.OS !== "android" || Platform.Version >= 26))
        void module.activitiesAllowed().then(
          (allowed) => {
            if (current) setLiveBlocked(!allowed);
          },
          () => logDiagnostic("push.activity"),
        );
    };
    if (enabled) check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && (enabled || blocked)) check();
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, [enabled, blocked]);

  async function run(action: "save" | "test", task: () => Promise<unknown>) {
    setBusy(action);
    setFeedback(undefined);
    try {
      await task();
      if (action === "test") setFeedback(gt`Test notification sent`);
    } catch {
      setFeedback(gt`Check your connection and notification permissions, then try again.`);
    }
    setBusy(null);
  }
  const missing = hosts.filter(({ environmentId }) => !active.has(environmentId));
  const liveSettings = () =>
    native?.openLiveUpdateSettings().catch(() => Linking.openSettings()) ?? Linking.openSettings();
  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt`Agent activity`}>
          <SettingsSwitchRow
            icon="bell.badge"
            label={gt`Device notifications`}
            subtitle={
              gateway
                ? gt`Show thread names, projects and models from all paired environments.`
                : gt`Available in preview and production builds`
            }
            disabled={disabled}
            value={enabled}
            onValueChange={(value) =>
              void run("save", async () => {
                if (value) {
                  const granted = await notificationsAllowed("request");
                  setBlocked(!granted);
                  if (!granted) return;
                }
                await setPushPreferences({ enabled: value });
                if (!value) setBlocked(false);
              })
            }
          />
          {blocked ? (
            <ListActionRow
              disabled={disabled}
              label={gt`Open settings`}
              description={gt`Allow notifications in system settings.`}
              onPress={() => void run("save", () => Linking.openSettings())}
            />
          ) : null}
          <SettingsSwitchRow
            icon="person.badge.clock"
            label={gt`Only when a thread needs you`}
            subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
            disabled={disabled || !enabled || blocked}
            value={preferences?.onlyWhenNeeded === true}
            onValueChange={(value) =>
              void run("save", () => setPushPreferences({ onlyWhenNeeded: value }))
            }
          />
          {Platform.OS !== "android" || Platform.Version >= 26 ? (
            <SettingsSwitchRow
              icon="terminal"
              label={liveLabel}
              subtitle={
                ios
                  ? gt`Show thread details on the Lock Screen and Dynamic Island. Start a run here or open the app while it’s running.`
                  : gt`Follow active threads in a silent notification on your lock screen.`
              }
              disabled={disabled || !enabled || blocked || (liveBlocked && !preferences?.live)}
              value={enabled && preferences?.live === true}
              onValueChange={(live) => void run("save", () => setPushPreferences({ live }))}
            />
          ) : null}
          {enabled && !blocked && liveBlocked ? (
            <ListActionRow
              label={gt`Open settings`}
              description={gt`Allow live activity in system settings.`}
              disabled={disabled}
              onPress={() => void run("save", () => Linking.openSettings())}
            />
          ) : enabled && !blocked && promoted && gateway ? (
            <ListActionRow
              label={gt`Live Update settings`}
              disabled={disabled}
              onPress={() => void run("save", liveSettings)}
            />
          ) : null}
        </SettingsSection>
        {enabled && !blocked ? (
          <SettingsSection>
            <ListActionRow
              label={gt`Send test notification`}
              disabled={!host || disabled}
              description={host?.environmentLabel}
              loading={busy === "test"}
              onPress={() => host && void run("test", () => testPush(host.environmentId))}
            />
            {hosts.length === 0 ? (
              <ListRowLayout label={gt`Connect to an environment that supports notifications.`} />
            ) : missing.length ? (
              <ListActionRow
                disabled={disabled}
                label={gt`Retry setup`}
                description={missing.map((env) => env.environmentLabel).join(", ")}
                onPress={() =>
                  void run("save", () =>
                    Promise.all(missing.map(({ environmentId }) => refreshPush(environmentId))),
                  )
                }
              />
            ) : null}
          </SettingsSection>
        ) : null}
        {feedback ? <ListRowLayout label={feedback} /> : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
