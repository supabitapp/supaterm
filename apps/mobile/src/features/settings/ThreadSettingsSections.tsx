import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AutoMarkDoneDaysField } from "./components/AutoMarkDoneDaysField";
import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment } from "react";
import { View } from "react-native";

import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  AUTO_MARK_DONE_KEYS,
  planAutoMarkDoneSettingsSync,
  type AutoMarkDoneSettings,
} from "./autoMarkDoneSettingsSync";
import type { SettingsTarget } from "./settings-environment-filter";
import {
  managedSettingReason,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { useEnvironmentSettingSave } from "./useSettingsWriter";
import { T, useGT, useMessages } from "gt-react-native";

const AUTO_MARK_DONE_DEFAULT_DAYS = DEFAULT_SERVER_SETTINGS.sidebarAutoMarkDoneAfterDays ?? 7;

/**
 * Thread lifecycle rows on the Threads page. They save through the page's writer so a project
 * override, which is replaced whole, never races another row's write.
 */
export function ThreadBehaviorSettingsRows(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly projectSelected: boolean;
  readonly disabled: boolean;
  readonly write: (
    patch: Partial<AutoMarkDoneSettings> & {
      autoResumeLimitedThreads?: boolean;
      snoozeLimitedThreads?: boolean;
    },
  ) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { projectSelected, disabled, write: writeToAll } = props;
  const displayTargets = props.targets;
  const reference = displayTargets[0] ?? null;
  const referenceSettings = reference?.settings ?? null;

  if (reference === null || referenceSettings === null) {
    return null;
  }

  const { patch: autoMarkDonePatch, mismatches } = planAutoMarkDoneSettingsSync(
    {
      environmentId: reference.environment.environmentId,
      projectId: reference.projectId,
      settings: referenceSettings,
    },
    displayTargets.map((target) => ({
      environmentId: target.environment.environmentId,
      projectId: target.projectId,
      label: target.environment.label,
      settings: target.settings,
    })),
  );

  const disabledFor = (...keys: string[]) =>
    disabled || managedSettingReason(displayTargets, keys, m) !== undefined;
  const afterDays = referenceSettings.sidebarAutoMarkDoneAfterDays;

  return (
    <>
      {!projectSelected ? (
        <SettingsSection title={gt`Usage limits`}>
          <SettingsSwitchRow
            label={gt`Resume after usage limits`}
            value={uniformMobileSetting(displayTargets, "autoResumeLimitedThreads")}
            disabled={disabledFor("autoResumeLimitedThreads")}
            onValueChange={(value) => writeToAll({ autoResumeLimitedThreads: value })}
          />
          <ListRowSeparator />
          <SettingsSwitchRow
            label={gt`Snooze until limits reset`}
            value={uniformMobileSetting(displayTargets, "snoozeLimitedThreads")}
            disabled={disabledFor("snoozeLimitedThreads")}
            onValueChange={(value) => writeToAll({ snoozeLimitedThreads: value })}
          />
        </SettingsSection>
      ) : null}
      <SettingsSection title={gt`Automatically mark as Done`}>
        <SettingsSwitchRow
          label={gt`Automatically mark merged threads as Done`}
          value={referenceSettings.sidebarAutoMarkDoneOnMerge}
          disabled={disabledFor("sidebarAutoMarkDoneOnMerge")}
          onValueChange={(value) => writeToAll({ sidebarAutoMarkDoneOnMerge: value })}
        />
        <ListRowSeparator />
        <SettingsSwitchRow
          label={gt`Automatically mark inactive threads as Done`}
          value={afterDays !== null}
          disabled={disabledFor("sidebarAutoMarkDoneAfterDays")}
          onValueChange={(value) =>
            writeToAll({ sidebarAutoMarkDoneAfterDays: value ? AUTO_MARK_DONE_DEFAULT_DAYS : null })
          }
        />
        {afterDays !== null ? (
          <>
            <ListRowSeparator />
            <ListRowLayout
              label={<T>Inactive days</T>}
              accessory={
                <View className="-my-2.5">
                  <AutoMarkDoneDaysField
                    value={afterDays}
                    disabled={disabledFor("sidebarAutoMarkDoneAfterDays")}
                    onValueChange={(value) => writeToAll({ sidebarAutoMarkDoneAfterDays: value })}
                  />
                </View>
              }
            />
            <ListRowSeparator />
            <SettingsSwitchRow
              label={gt`Keep threads with an open PR`}
              subtitle={gt`Inactivity does not mark threads with an open pull request as Done.`}
              value={referenceSettings.sidebarAutoMarkDoneKeepPullRequests}
              disabled={disabledFor("sidebarAutoMarkDoneKeepPullRequests")}
              onValueChange={(value) => writeToAll({ sidebarAutoMarkDoneKeepPullRequests: value })}
            />
          </>
        ) : null}
      </SettingsSection>
      {!disabled && mismatches.length > 0 ? (
        <SettingsSection
          title={gt`Across environments`}
          footer={gt`Automatically mark as Done defaults differ`}
        >
          <ListActionRow
            icon="arrow.triangle.2.circlepath"
            label={gt`Apply automatic completion defaults`}
            description={mismatches.map((mismatch) => mismatch.label).join(", ")}
            disabled={disabledFor(...AUTO_MARK_DONE_KEYS)}
            onPress={() => writeToAll(autoMarkDonePatch)}
          />
        </SettingsSection>
      ) : null}
    </>
  );
}

/** The connected machines that offer a beta, and whether this device may switch it there. */
export function useBetaMachines(capability: "captainClaims" | "threadGroups") {
  const { environments } = useEnvironments();
  const machines = environments.filter(
    (environment): environment is SettingsTarget =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities[capability] === true,
  );
  const writable = useEnvironmentsWithScope(machines, AuthSettingsWriteScope);
  return machines.map((machine) => ({ machine, canWrite: writable.has(machine.environmentId) }));
}

/** One machine's switch for a beta, since each machine's own setting decides. */
export function MachineBetaSwitch(props: {
  readonly machine: SettingsTarget;
  readonly canWrite: boolean;
  readonly setting: "captainsEnabled" | "threadGroupsEnabled";
  /** Names the beta where its section does not. */
  readonly label?: string;
}) {
  const gt = useGT();
  const { machine, setting, label } = props;
  const saveSetting = useEnvironmentSettingSave(`${setting} beta update`);
  const policy = machine.serverConfig.managedPolicy;
  const managed = isManagedSettingPath(policy, setting);
  const reason = managed ? gt`Managed by ${{ organization: policy?.organization }}.` : undefined;
  return (
    <SettingsSwitchRow
      label={label ?? machine.label}
      subtitle={label ? [machine.label, reason].filter(Boolean).join(" · ") : reason}
      value={machine.serverConfig.settings[setting] === true}
      disabled={managed || !props.canWrite}
      onValueChange={(value) => void saveSetting(machine, { [setting]: value })}
    />
  );
}

export function NewThreadSettingsSection() {
  const gt = useGT();
  const captainMachines = useBetaMachines("captainClaims");
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const useLastProject =
    AsyncResult.isSuccess(preferences) && preferences.value.useLastProjectForNewThreads !== false;

  return (
    <>
      <SettingsSection
        title={gt`Labs`}
        footer={
          captainMachines.length > 0
            ? gt`Captains let one thread run your other threads for you. Turning captains off keeps the ones you have.`
            : undefined
        }
      >
        <SettingsSwitchRow
          label={gt`Fold background updates`}
          value={
            AsyncResult.isSuccess(preferences) && preferences.value.foldBackgroundUpdates === true
          }
          onValueChange={(value) => void savePreferences({ foldBackgroundUpdates: value })}
        />
        {captainMachines.map(({ machine, canWrite }) => (
          <Fragment key={machine.environmentId}>
            <ListRowSeparator />
            <MachineBetaSwitch
              machine={machine}
              canWrite={canWrite}
              setting="captainsEnabled"
              label={gt`Captains`}
            />
          </Fragment>
        ))}
      </SettingsSection>
      <SettingsSection title={gt`New threads`}>
        <SettingsSwitchRow
          label={gt`Use last project`}
          subtitle={gt`Start new threads in the last project you used on this device.`}
          value={useLastProject}
          onValueChange={(value) => {
            void savePreferences({ useLastProjectForNewThreads: value });
          }}
        />
      </SettingsSection>
    </>
  );
}
