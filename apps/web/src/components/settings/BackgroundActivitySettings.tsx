import { SettingsSelectTrigger } from "./SettingsSelectTrigger";
import { useScopedSettingsWriteAllowed } from "./useScopedSettings";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { SettingsIcon } from "@supaterm/icons";
import { useRef, useState } from "react";
import { type BackgroundActivityProfile } from "@supaterm/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@supaterm/contracts/settings";
import { resolveServerBackgroundActivitySettings } from "@supaterm/shared/backgroundActivitySettings";
import * as Duration from "effect/Duration";
import * as Equal from "effect/Equal";
import { useSettingsScope } from "./SettingsScopeContext";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup } from "../ui/select";
import {
  backgroundActivityOverrideSettings,
  backgroundActivitySharedPolicySettings,
  durationToSeconds,
  PROVIDER_HEALTH_INTERVAL_STEP_SECONDS,
  resolveBackgroundActivityProfileOption,
} from "./SettingsPanels.logic";
import { IntervalSecondsField } from "./IntervalSecondsField";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsSwitch } from "./SettingsSwitch";
import { PolicyTooltip, SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { msg, plural, T, useGT, useMessages, type Msg } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const BACKGROUND_ACTIVITY_PROFILE_LABELS: Record<BackgroundActivityProfile, string> = {
  balanced: msg("Balanced"),
  performance: msg("Performance"),
  "battery-saver": msg("Battery saver"),
};

type BackgroundActivityProfileOption = BackgroundActivityProfile | "advanced";

const BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS: Record<
  BackgroundActivityProfileOption,
  string | Msg
> = {
  ...BACKGROUND_ACTIVITY_PROFILE_LABELS,
  advanced: msg({ context: "background activity power profile" })`Advanced`,
};

const BACKGROUND_ACTIVITY_PROFILE_DESCRIPTIONS: Record<BackgroundActivityProfile, string> = {
  balanced: msg("Pauses probes for idle clients, locked hosts, or low power mode."),
  performance: msg("Keeps probing while any client is connected."),
  "battery-saver": msg("Also pauses probes on battery power."),
};

const BACKGROUND_ACTIVITY_BOOLEAN_OVERRIDES: ReadonlyArray<{
  readonly key:
    | "pauseWhenHostLocked"
    | "pauseWhenHostLowPower"
    | "pauseWhenClientLowPower"
    | "pauseWhenOnBattery";
  readonly label: string;
}> = [
  { key: "pauseWhenHostLocked", label: msg("Pause when host is locked") },
  { key: "pauseWhenHostLowPower", label: msg("Pause on host low power") },
  { key: "pauseWhenClientLowPower", label: msg("Pause on client low power") },
  { key: "pauseWhenOnBattery", label: msg("Pause on battery") },
];

function resetBackgroundActivitySettings() {
  return {
    backgroundActivity: DEFAULT_UNIFIED_SETTINGS.backgroundActivity,
  };
}

function backgroundActivityProfileSettings(profile: BackgroundActivityProfile) {
  return {
    backgroundActivity: {
      schemaVersion: 1 as const,
      profile,
      overrides: {},
    },
  };
}

function BackgroundActivityAdvancedDialog({
  open,
  onOpenChange,
  finalFocus,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly finalFocus: () => HTMLElement | null;
}) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const canWriteSettings = useScopedSettingsWriteAllowed();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const activeProfile = resolvedBackgroundActivity.profile;
  const automaticGitFetchIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.automaticGitFetchInterval,
  );
  const providerHealthRefreshIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.providerHealthRefreshInterval,
  );
  const hostPowerMonitorActiveIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.hostPowerMonitorActiveInterval,
  );
  const hostPowerMonitorIdleIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.hostPowerMonitorIdleInterval,
  );

  return (
    <Dialog open={open && canWriteSettings} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>
            <T>Background activity</T>
          </DialogTitle>
          <DialogDescription>
            <T>Tune the shared power policy and the background intervals that feed it.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={!canWriteSettings} className="min-w-0 space-y-4">
            <SettingsGroup>
              <SettingsRow
                title={gt`Shared policy`}
                description={gt`Controls whether background work may run after a subscribed interval fires.`}
                control={
                  <Select
                    value={activeProfile}
                    onValueChange={(value) => {
                      if (
                        value === "balanced" ||
                        value === "performance" ||
                        value === "battery-saver"
                      ) {
                        updateSettings({
                          backgroundActivity: backgroundActivitySharedPolicySettings(
                            settings,
                            value,
                          ),
                        });
                      }
                    }}
                  >
                    <SettingsSelectTrigger label={gt`Shared background policy`}>
                      {m(BACKGROUND_ACTIVITY_PROFILE_LABELS[activeProfile])}
                    </SettingsSelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem hideIndicator value="balanced">
                        {m(BACKGROUND_ACTIVITY_PROFILE_LABELS.balanced)}
                      </SelectItem>
                      <SelectItem hideIndicator value="performance">
                        {m(BACKGROUND_ACTIVITY_PROFILE_LABELS.performance)}
                      </SelectItem>
                      <SelectItem hideIndicator value="battery-saver">
                        {m(BACKGROUND_ACTIVITY_PROFILE_LABELS["battery-saver"])}
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                }
              />
              <SettingsRow
                title={searchableSetting("git-fetch-interval").title}
                description={gt`Refresh remote branch status in the background.`}
                control={
                  <>
                    <IntervalSecondsField
                      label={gt({
                        context: "setting name in number field labels",
                      })`Git fetch interval`}
                      value={automaticGitFetchIntervalSeconds}
                      min={0}
                      step={5}
                      onCommit={(seconds, options) =>
                        updateSettings(
                          backgroundActivityOverrideSettings(
                            settings.backgroundActivity,
                            resolvedBackgroundActivity,
                            { automaticGitFetchInterval: Duration.seconds(seconds) },
                          ),
                          options,
                        )
                      }
                    />
                    <span className="text-sm text-muted-foreground sm:text-xs">
                      {gt`${plural({ count: automaticGitFetchIntervalSeconds }, { one: "second", other: "seconds" })}`}
                    </span>
                  </>
                }
              />
              <SettingsRow
                title={gt`Provider health interval`}
                description={gt`Refresh provider availability, versions, and auth state. Model catalog updates follow Provider update checks.`}
                control={
                  <>
                    <IntervalSecondsField
                      label={gt({
                        context: "setting name in number field labels",
                      })`provider health interval`}
                      value={providerHealthRefreshIntervalSeconds}
                      min={0}
                      step={PROVIDER_HEALTH_INTERVAL_STEP_SECONDS}
                      onCommit={(seconds, options) =>
                        updateSettings(
                          backgroundActivityOverrideSettings(
                            settings.backgroundActivity,
                            resolvedBackgroundActivity,
                            { providerHealthRefreshInterval: Duration.seconds(seconds) },
                          ),
                          options,
                        )
                      }
                    />
                    <span className="text-sm text-muted-foreground sm:text-xs">
                      {gt`${plural({ count: providerHealthRefreshIntervalSeconds }, { one: "second", other: "seconds" })}`}
                    </span>
                  </>
                }
              />
              <SettingsRow
                title={gt`Host power monitor`}
                description={gt`Poll host power state while clients are active.`}
                control={
                  <>
                    <IntervalSecondsField
                      label={gt({
                        context: "setting name in number field labels",
                      })`active host power interval`}
                      value={hostPowerMonitorActiveIntervalSeconds}
                      min={5}
                      step={5}
                      onCommit={(seconds, options) =>
                        updateSettings(
                          backgroundActivityOverrideSettings(
                            settings.backgroundActivity,
                            resolvedBackgroundActivity,
                            { hostPowerMonitorActiveInterval: Duration.seconds(seconds) },
                          ),
                          options,
                        )
                      }
                    />
                    <span className="text-sm text-muted-foreground sm:text-xs">
                      {gt`${plural({ count: hostPowerMonitorActiveIntervalSeconds }, { one: "second", other: "seconds" })}`}
                    </span>
                  </>
                }
              />
              <SettingsRow
                title={gt`Idle host monitor`}
                description={gt`Poll host power state when no foreground client is active.`}
                control={
                  <>
                    <IntervalSecondsField
                      label={gt({
                        context: "setting name in number field labels",
                      })`idle host power interval`}
                      value={hostPowerMonitorIdleIntervalSeconds}
                      min={5}
                      step={30}
                      onCommit={(seconds, options) =>
                        updateSettings(
                          backgroundActivityOverrideSettings(
                            settings.backgroundActivity,
                            resolvedBackgroundActivity,
                            { hostPowerMonitorIdleInterval: Duration.seconds(seconds) },
                          ),
                          options,
                        )
                      }
                    />
                    <span className="text-sm text-muted-foreground sm:text-xs">
                      {gt`${plural({ count: hostPowerMonitorIdleIntervalSeconds }, { one: "second", other: "seconds" })}`}
                    </span>
                  </>
                }
              />
            </SettingsGroup>
            <SettingsGroup>
              {BACKGROUND_ACTIVITY_BOOLEAN_OVERRIDES.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex min-h-14 cursor-pointer items-center justify-between gap-6 px-3 py-3 text-base font-medium text-balance in-disabled:cursor-not-allowed sm:min-h-13 sm:px-4 sm:text-sm"
                >
                  <span className="min-w-0 wrap-anywhere">{m(label)}</span>
                  <SettingsSwitch
                    checked={resolvedBackgroundActivity[key]}
                    onCheckedChange={(checked) =>
                      updateSettings(
                        backgroundActivityOverrideSettings(
                          settings.backgroundActivity,
                          resolvedBackgroundActivity,
                          {
                            [key]: Boolean(checked),
                          },
                        ),
                      )
                    }
                  />
                </label>
              ))}
            </SettingsGroup>
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!canWriteSettings}
            onClick={() => updateSettings(resetBackgroundActivitySettings())}
          >
            <T>Reset all</T>
          </Button>
          <Button onClick={() => onOpenChange(false)}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function BackgroundActivitySettingsRow() {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, environment } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const isEnvironmentScope = scope.environmentIds.length === 1 && environmentId !== null;
  const [backgroundActivityDialogOpen, setBackgroundActivityDialogOpen] = useState(false);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const configureButtonRef = useRef<HTMLButtonElement>(null);
  const mixedBackgroundActivity = useScopedSettingsMixed(["backgroundActivity"]);
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const activeBackgroundActivityProfile = resolvedBackgroundActivity.profile;
  const backgroundActivityProfileOption = resolveBackgroundActivityProfileOption(settings);
  const backgroundActivityDescription =
    backgroundActivityProfileOption === "advanced"
      ? gt`Uses custom intervals. Shared policy: ${{ profile: m(BACKGROUND_ACTIVITY_PROFILE_LABELS[activeBackgroundActivityProfile]) }}.`
      : m(BACKGROUND_ACTIVITY_PROFILE_DESCRIPTIONS[resolvedBackgroundActivity.profile]);
  const canResetBackgroundActivity = !Equal.equals(
    settings.backgroundActivity,
    DEFAULT_UNIFIED_SETTINGS.backgroundActivity,
  );

  return (
    <SettingsRow
      serverScoped
      settingKeys={["backgroundActivity"]}
      id={searchableSetting("background-activity").id}
      title={
        <span className="inline-flex items-center gap-1.5">
          <T>Shared policy</T>
          <PolicyTooltip>
            {gt`This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.`}
          </PolicyTooltip>
        </span>
      }
      description={backgroundActivityDescription}
      resetAction={
        canResetBackgroundActivity ? (
          <SettingResetButton
            label={gt({ context: "setting name in a reset button label" })`background activity`}
            onClick={() => updateSettings(resetBackgroundActivitySettings())}
          />
        ) : null
      }
      control={
        <>
          <Select
            value={mixedBackgroundActivity ? null : backgroundActivityProfileOption}
            onValueChange={(value) => {
              if (value === "advanced") {
                if (isEnvironmentScope) setBackgroundActivityDialogOpen(true);
                return;
              }
              if (value === "balanced" || value === "performance" || value === "battery-saver") {
                updateSettings(backgroundActivityProfileSettings(value));
              }
            }}
          >
            <SettingsSelectTrigger ref={profileTriggerRef} label={gt`Background activity profile`}>
              {mixedBackgroundActivity
                ? gt({ context: "settings differ between environments" })`Mixed`
                : m(BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS[backgroundActivityProfileOption])}
            </SettingsSelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem hideIndicator value="balanced">
                {m(BACKGROUND_ACTIVITY_PROFILE_LABELS.balanced)}
              </SelectItem>
              <SelectItem hideIndicator value="performance">
                {m(BACKGROUND_ACTIVITY_PROFILE_LABELS.performance)}
              </SelectItem>
              <SelectItem hideIndicator value="battery-saver">
                {m(BACKGROUND_ACTIVITY_PROFILE_LABELS["battery-saver"])}
              </SelectItem>
              <SelectItem hideIndicator value="advanced" disabled={!isEnvironmentScope}>
                {isEnvironmentScope
                  ? m(BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS.advanced)
                  : gt`Advanced (one environment)`}
              </SelectItem>
            </SelectPopup>
          </Select>
          {backgroundActivityProfileOption === "advanced" && isEnvironmentScope ? (
            <SharedTooltipTrigger
              render={
                <Button
                  ref={configureButtonRef}
                  size="icon-sm"
                  variant="outline"
                  aria-label={gt`Configure advanced background activity`}
                  onClick={() => setBackgroundActivityDialogOpen(true)}
                >
                  <SettingsIcon className="size-4" />
                </Button>
              }
              label={
                <>
                  <T>Configure background activity</T>
                </>
              }
            />
          ) : null}
          <BackgroundActivityAdvancedDialog
            open={backgroundActivityDialogOpen && isEnvironmentScope}
            onOpenChange={setBackgroundActivityDialogOpen}
            finalFocus={() => configureButtonRef.current ?? profileTriggerRef.current}
          />
        </>
      }
    />
  );
}
