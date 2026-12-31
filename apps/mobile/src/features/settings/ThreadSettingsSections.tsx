import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AutoMarkDoneDaysField } from "./components/AutoMarkDoneDaysField";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { View } from "react-native";

import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  AUTO_MARK_DONE_KEYS,
  planAutoMarkDoneSettingsSync,
  type AutoMarkDoneSettings,
} from "./autoMarkDoneSettingsSync";
import {
  managedSettingReason,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { T, useGT, useMessages } from "gt-react-native";
import { useFleetToggle } from "../fleet/useFleetToggle";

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

export function NewThreadSettingsSection() {
  const gt = useGT();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const useLastProject =
    AsyncResult.isSuccess(preferences) && preferences.value.useLastProjectForNewThreads !== false;
  const fleetToggle = useFleetToggle();

  return (
    <>
      <SettingsSection title={gt`Labs`} problem={fleetToggle.problem ?? undefined} separated>
        <SettingsSwitchRow
          label={gt`Fold background updates`}
          value={
            AsyncResult.isSuccess(preferences) && preferences.value.foldBackgroundUpdates === true
          }
          onValueChange={(value) => void savePreferences({ foldBackgroundUpdates: value })}
        />
        <SettingsSwitchRow
          label={gt`Fleet`}
          subtitle={gt`Connect all your computers and devices without an account.`}
          value={fleetToggle.enabled}
          disabled={fleetToggle.enrolling}
          onValueChange={(value) => void fleetToggle.setEnabled(value)}
        />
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
