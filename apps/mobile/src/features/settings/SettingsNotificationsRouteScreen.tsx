import { useAtomValue } from "@effect/atom-react";
import {
  environmentWriteFailure,
  writeToEnvironments,
} from "@supaterm/client-runtime/environment-matrix";
import {
  PHONE_ALERT_HOLD_DESCRIPTION,
  PHONE_ALERT_HOLD_TITLE,
  phoneAlertHoldTargets,
} from "@supaterm/client-runtime/phone-alert-hold";
import { scopedSwitch } from "@supaterm/client-runtime/scoped-switch";
import type { EnvironmentConnectionSummary } from "@supaterm/client-runtime/state/presentation";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import native from "@supaterm/mobile-push";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useEffect, useState } from "react";
import { AccessibilityInfo, AppState, Linking, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { workspaceConnections } from "../../state/workspace";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  gateway,
  refreshPush,
  notificationsAllowed,
  setPushPreferences,
  supportsLiveUpdates,
  testPush,
} from "../push/mobilePush";
import { eligiblePushHosts } from "../push/PushCoordinator";
import {
  activePushHosts,
  liveBinding,
  pushPreferences,
  supportsLiveActivity,
  type PreferenceChanges,
} from "../push/subscriptions";
import { environmentPresentations } from "../../state/presentation";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

function PhoneAlertHoldRow() {
  const m = useMessages();
  const { environments } = useEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [saving, setSaving] = useState<boolean | null>(null);
  const targets = phoneAlertHoldTargets(environments, (id) => writable.has(id));
  if (targets.length === 0) return null;
  const state = scopedSwitch(targets, m);
  const save = async (on: boolean) => {
    setSaving(on);
    const outcome = await writeToEnvironments(state.writes(on), ({ environmentId }) =>
      updateSettings({ environmentId, input: { patch: { holdPhoneAlertsAtComputer: on } } }),
    );
    setSaving(null);
    const failure = environmentWriteFailure(outcome, m);
    if (failure !== null) Dialog.alert(failure.title, failure.message);
  };
  return (
    <>
      <ListRowSeparator hasLeading />
      <SettingsSwitchRow
        icon="desktopcomputer"
        label={m(PHONE_ALERT_HOLD_TITLE)}
        subtitle={[m(PHONE_ALERT_HOLD_DESCRIPTION), state.note].filter(Boolean).join("\n")}
        disabled={state.disabled || saving !== null}
        value={saving ?? (state.mixed ? null : state.value)}
        onValueChange={(on) => void save(on)}
      />
    </>
  );
}

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(pushPreferences);
  const [pending, setPending] = useState<PreferenceChanges | null>(null);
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
  const alerts = preferences?.alerts === true;
  const permitted = alerts || !ios ? !blocked : !liveBlocked;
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

  async function run(task: () => Promise<unknown>, changes: PreferenceChanges = {}) {
    setPending(changes);
    setFeedback(undefined);
    try {
      await task();
    } catch {
      setFeedback(gt`Check your connection and notification permissions, then try again.`);
    }
    setPending(null);
  }
  const save = (changes: PreferenceChanges) =>
    run(async () => {
      if (changes.alerts || (changes.live && !ios)) {
        const granted = await notificationsAllowed("request");
        setBlocked(!granted);
        if (!granted) return;
      }
      if (changes.live && ios && native && !(await native.activitiesAllowed())) {
        setLiveBlocked(true);
        return;
      }
      await setPushPreferences(changes);
      if (changes.alerts === false) setBlocked(false);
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
        <SettingsSection
          title={gt`Agent activity`}
          problem={feedback}
          footer={gateway ? undefined : gt`Available in preview and production builds`}
        >
          <SettingsSwitchRow
            icon="bell.badge"
            label={gt`Device notifications`}
            subtitle={gt`Show thread names, projects and models from all paired environments.`}
            disabled={disabled}
            value={values.alerts === true}
            onValueChange={(value) => void save({ alerts: value })}
          />
          {blocked ? (
            <>
              <ListRowSeparator hasLeading />
              <ListActionRow
                icon="arrow.up.right"
                disabled={disabled}
                label={gt`Open settings`}
                description={gt`Allow notifications in system settings.`}
                onPress={() => void run(() => Linking.openSettings())}
              />
            </>
          ) : null}
          <ListRowSeparator hasLeading />
          <SettingsSwitchRow
            icon="person.badge.clock"
            label={gt`Only when a thread needs you`}
            subtitle={gt`Approvals, questions and failures. Finished turns stay quiet.`}
            disabled={disabled || !alerts || blocked}
            value={values.onlyWhenNeeded === true}
            onValueChange={(value) => void save({ onlyWhenNeeded: value })}
          />
          <PhoneAlertHoldRow />
          {supportsLiveActivity ? (
            <>
              <ListRowSeparator hasLeading />
              <SettingsSwitchRow
                icon="terminal"
                label={liveLabel}
                subtitle={
                  ios
                    ? gt`Show thread details on the Lock Screen and Dynamic Island. Start a run here or open the app while it’s running.`
                    : gt`Follow active threads in a silent notification on your lock screen.`
                }
                disabled={disabled || (!preferences?.live && ((!ios && blocked) || liveBlocked))}
                value={values.live === true}
                onValueChange={(live) => void save({ live })}
              />
            </>
          ) : null}
          {(enabled || ios) && liveBlocked ? (
            <>
              <ListRowSeparator hasLeading />
              <ListActionRow
                icon="arrow.up.right"
                label={gt`Open settings`}
                description={gt`Allow live activity in system settings.`}
                disabled={disabled}
                onPress={() => void run(() => Linking.openSettings())}
              />
            </>
          ) : enabled && !blocked && promoted && gateway ? (
            <>
              <ListRowSeparator hasLeading />
              <ListActionRow
                icon="arrow.up.right"
                label={gt`Live Update settings`}
                disabled={disabled}
                onPress={() => void run(liveSettings)}
              />
            </>
          ) : null}
        </SettingsSection>
        {enabled && permitted ? <PairedEnvironments disabled={disabled} alerts={alerts} /> : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function PairedEnvironments({ disabled, alerts }: { disabled: boolean; alerts: boolean }) {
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
      title={gt`Paired environments`}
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
            <NotificationTestRow
              key={action}
              host={host}
              disabled={disabled}
              action={action === "test" && !alerts ? "ready" : action}
            />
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
  action: "test" | "setup" | "ready" | null;
  disabled: boolean;
}) {
  const gt = useGT();
  const { environmentId, environmentLabel } = host;
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const machine = resolveEnvironmentMachineKind(config);
  const outdated = useAtomValue(
    environmentPresentations.presentationAtom(environmentId),
    (presentation) => presentation?.entry.serverUpdateRequired === true,
  );
  const live = useAtomValue(pushPreferences)?.live === true;
  const binding = useAtomValue(liveBinding(environmentId));
  const icon = ENVIRONMENT_MACHINE_SYMBOLS[machine];
  const liveSupported = supportsLiveUpdates(config);
  const liveDetail = !live
    ? undefined
    : !liveSupported
      ? gt`Live Activities need a newer Supaterm on this computer`
      : binding === "bound"
        ? gt`Live Activity connected`
        : binding === "retrying"
          ? gt`Live Activity reconnecting`
          : undefined;
  if (!action || action === "ready") {
    return (
      <ListRowLayout
        icon={icon}
        label={environmentLabel}
        description={
          host.connectionState !== "connected"
            ? gt`Not connected`
            : outdated || config?.mobilePush !== true
              ? gt`Update Supaterm on this computer`
              : action === "ready"
                ? (liveDetail ?? gt`Ready`)
                : gt`No notification access`
        }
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
      description={status === "failed" ? error : enrolled ? liveDetail : gt`Setting up`}
      disabled={disabled}
      loading={status === "sending"}
      onPress={() => void send()}
    />
  );
}
