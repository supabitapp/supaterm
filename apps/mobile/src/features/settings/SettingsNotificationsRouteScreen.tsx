import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentConnectionSummary } from "@supaterm/client-runtime/state/presentation";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { useGT } from "gt-react-native";
import { Fragment, useEffect, useState } from "react";
import { AccessibilityInfo, AppState, Linking, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { ListRowSeparator } from "../../components/ui/ListSection";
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
import {
  activePushHosts,
  pushPreferences,
  supportsLiveActivity,
  type PushPreferences,
} from "../push/subscriptions";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(pushPreferences);
  const [pending, setPending] = useState<Partial<PushPreferences> | null>(null);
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
  const values = { ...preferences, ...pending };
  const disabled = !gateway || !preferences || pending !== null;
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
      if (enabled && supportsLiveActivity)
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

  async function run(task: () => Promise<unknown>, changes: Partial<PushPreferences> = {}) {
    setPending(changes);
    setFeedback(undefined);
    try {
      await task();
    } catch {
      setFeedback(gt`Check your connection and notification permissions, then try again.`);
    }
    setPending(null);
  }
  const save = (changes: Partial<PushPreferences>) =>
    run(async () => {
      if (changes.enabled) {
        const granted = await notificationsAllowed("request");
        setBlocked(!granted);
        if (!granted) return;
      }
      await setPushPreferences(changes);
      if (changes.enabled === false) setBlocked(false);
    }, changes);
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
            value={values.enabled === true}
            onValueChange={(enabled) => void save({ enabled })}
          />
          {blocked ? (
            <ListActionRow
              disabled={disabled}
              label={gt`Open settings`}
              description={gt`Allow notifications in system settings.`}
              onPress={() => void run(() => Linking.openSettings())}
            />
          ) : null}
          <SettingsSwitchRow
            icon="person.badge.clock"
            label={gt`Only when a thread needs you`}
            subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
            disabled={disabled || !enabled || blocked}
            value={values.onlyWhenNeeded === true}
            onValueChange={(value) => void save({ onlyWhenNeeded: value })}
          />
          {supportsLiveActivity ? (
            <SettingsSwitchRow
              icon="terminal"
              label={liveLabel}
              subtitle={
                ios
                  ? gt`Show thread details on the Lock Screen and Dynamic Island. Start a run here or open the app while it’s running.`
                  : gt`Follow active threads in a silent notification on your lock screen.`
              }
              disabled={disabled || !enabled || blocked || (liveBlocked && !preferences?.live)}
              value={values.enabled === true && values.live === true}
              onValueChange={(live) => void save({ live })}
            />
          ) : null}
          {enabled && !blocked && liveBlocked ? (
            <ListActionRow
              label={gt`Open settings`}
              description={gt`Allow live activity in system settings.`}
              disabled={disabled}
              onPress={() => void run(() => Linking.openSettings())}
            />
          ) : enabled && !blocked && promoted && gateway ? (
            <ListActionRow
              label={gt`Live Update settings`}
              disabled={disabled}
              onPress={() => void run(liveSettings)}
            />
          ) : null}
        </SettingsSection>
        {feedback ? <ListRowLayout label={feedback} /> : null}
        {enabled && !blocked ? <TestNotifications disabled={disabled} /> : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function TestNotifications({ disabled }: { disabled: boolean }) {
  const gt = useGT();
  const hosts = useAtomValue(workspaceConnections.environmentsAtom).filter(
    (host) => host.isEnabled,
  );
  const eligible = useAtomValue(eligiblePushHosts);
  const active = useAtomValue(activePushHosts);
  const actions = new Map(
    eligible.map(
      ({ environmentId }) => [environmentId, active.has(environmentId) ? "test" : "setup"] as const,
    ),
  );
  return (
    <SettingsSection
      title={gt`Send test notification`}
      footer={
        eligible.length === 0
          ? gt`Connect to an environment that supports notifications.`
          : undefined
      }
    >
      {hosts.map((host, index) => {
        const action = actions.get(host.environmentId) ?? null;
        return (
          <Fragment key={host.environmentId}>
            {index > 0 ? <ListRowSeparator hasLeading /> : null}
            <NotificationTestRow key={action} host={host} disabled={disabled} action={action} />
          </Fragment>
        );
      })}
    </SettingsSection>
  );
}

function NotificationTestRow({
  host,
  action,
  disabled,
}: {
  host: EnvironmentConnectionSummary;
  action: "test" | "setup" | null;
  disabled: boolean;
}) {
  const gt = useGT();
  const { environmentId, environmentLabel } = host;
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const machine = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    resolveEnvironmentMachineKind,
  );
  const icon = ENVIRONMENT_MACHINE_SYMBOLS[machine];
  if (!action) {
    return (
      <ListRowLayout
        icon={icon}
        label={environmentLabel}
        detail={host.connectionState !== "connected" ? gt`Not connected` : gt`Unavailable`}
      />
    );
  }
  const enrolled = action === "test";
  const error = gt`Check your connection and notification permissions, then try again.`;
  const announce = (message: string) =>
    AccessibilityInfo.announceForAccessibilityWithOptions(`${environmentLabel}. ${message}`, {
      queue: true,
    });
  async function send() {
    setStatus("sending");
    try {
      if (enrolled) {
        await testPush(environmentId);
        setStatus("sent");
        announce(gt`Test notification sent`);
      } else {
        await refreshPush(environmentId);
        setStatus("idle");
      }
    } catch {
      setStatus("failed");
      announce(error);
    }
  }
  const sent = status === "sent" ? gt({ context: "test notification status" })`Sent` : undefined;
  const actionLabel = enrolled ? gt({ context: "verb, button" })`Send` : gt`Retry setup`;
  return (
    <ListActionRow
      icon={sent ? "checkmark.circle" : icon}
      label={environmentLabel}
      accessibilityLabel={
        enrolled
          ? gt`Send test notification from ${{ environment: environmentLabel }}`
          : gt`Retry setup for ${{ environment: environmentLabel }}`
      }
      accessibilityValue={sent ? { text: sent } : undefined}
      actionLabel={actionLabel}
      description={status === "failed" ? error : undefined}
      disabled={disabled}
      loading={status === "sending"}
      onPress={() => void send()}
    />
  );
}
