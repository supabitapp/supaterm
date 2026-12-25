import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import {
  type BackgroundActivitySettings,
  IDLE_COMPACTION_MODES,
  type IdleCompactionMode,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@supaterm/contracts/settings";
import {
  getBackgroundActivityBaseProfile,
  resolveServerBackgroundActivitySettings,
} from "@supaterm/shared/backgroundActivitySettings";
import * as Duration from "effect/Duration";
import { type M, mSource, msg, type Msg, part, plural } from "gt-i18n";

import type { ProvidersEnvironment } from "./providersMatrix.ts";
import type { ChoiceTarget } from "./scopedChoice.ts";
import type { SwitchTarget } from "./scopedSwitch.ts";

type BackgroundActivityOverridePatch = Partial<{
  [K in keyof BackgroundActivitySettings["overrides"]]:
    | BackgroundActivitySettings["overrides"][K]
    | undefined;
}>;

export function backgroundActivityOverrideSettings(
  current: BackgroundActivitySettings,
  resolved: ReturnType<typeof resolveServerBackgroundActivitySettings>,
  overrides: BackgroundActivityOverridePatch,
) {
  const nextOverrides: BackgroundActivityOverridePatch = {
    automaticGitFetchInterval: resolved.automaticGitFetchInterval,
    providerHealthRefreshInterval: resolved.providerHealthRefreshInterval,
    hostPowerMonitorActiveInterval: resolved.hostPowerMonitorActiveInterval,
    hostPowerMonitorIdleInterval: resolved.hostPowerMonitorIdleInterval,
    pauseWhenHostLocked: resolved.pauseWhenHostLocked,
    pauseWhenHostLowPower: resolved.pauseWhenHostLowPower,
    pauseWhenClientLowPower: resolved.pauseWhenClientLowPower,
    pauseWhenOnBattery: resolved.pauseWhenOnBattery,
    ...overrides,
  };
  for (const [key, value] of Object.entries(nextOverrides)) {
    if (value === undefined) {
      delete nextOverrides[key as keyof typeof nextOverrides];
    }
  }
  return {
    backgroundActivity: {
      schemaVersion: 1 as const,
      profile: "custom" as const,
      baseProfile: getBackgroundActivityBaseProfile(current),
      overrides: nextOverrides as BackgroundActivitySettings["overrides"],
    },
  };
}

/** Why a session can't change a setting there, in one short line, or null when it can. */
function settingLock(
  { config }: ProvidersEnvironment,
  key: keyof ServerSettings,
  allowed: boolean,
): string | Msg | null {
  if (!allowed) return msg("View only");
  const policy = config?.managedPolicy;
  return policy !== undefined && isManagedSettingPath(policy, key)
    ? msg`Managed by ${{ organization: policy.organization }}.`
    : null;
}

export function autoUpdateTargets(
  environments: ReadonlyArray<ProvidersEnvironment>,
): ReadonlyArray<SwitchTarget<ProvidersEnvironment>> {
  return environments.flatMap((environment) => {
    if (environment.config === null) return [];
    const lock = settingLock(environment, "autoUpdateProviders", environment.canManage);
    return [
      {
        environment,
        on: environment.config.settings.autoUpdateProviders,
        blocked: { on: lock, off: lock },
      },
    ];
  });
}

const INTERVAL_SECONDS = [0, 60, 300, 900, 1_800, 3_600];

const statusCheckSeconds = (settings: ServerSettings): number =>
  Math.round(
    Duration.toMillis(
      resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
    ) / 1_000,
  );

/** How often an environment looks at its providers' status, versions and models. */
export function statusCheckTargets(
  environments: ReadonlyArray<ProvidersEnvironment>,
): ReadonlyArray<ChoiceTarget<ProvidersEnvironment, number>> {
  return environments.flatMap((environment) =>
    environment.config === null
      ? []
      : [
          {
            environment,
            value: statusCheckSeconds(environment.config.settings),
            blocked: settingLock(environment, "backgroundActivity", environment.canWriteSettings),
          },
        ],
  );
}

/** The intervals to pick from, with what an environment has now, such as one typed on web. */
export const statusCheckOptions = (
  targets: ReadonlyArray<ChoiceTarget<ProvidersEnvironment, number>>,
): ReadonlyArray<number> =>
  [...new Set([...INTERVAL_SECONDS, ...targets.map(({ value }) => value)])].sort(
    (left, right) => left - right,
  );

export const statusCheckLabel = (seconds: number, resolve: M = mSource): string =>
  resolve(
    seconds === 0
      ? msg({ context: "checks that never run" })`Off`
      : seconds % 60 === 0
        ? msg`${plural(
            { count: seconds / 60 },
            {
              one: part`Every ${{ count: seconds / 60 }} minute`,
              other: part`Every ${{ count: seconds / 60 }} minutes`,
            },
          )}`
        : msg`${plural(
            { count: seconds },
            {
              one: part`Every ${{ count: seconds }} second`,
              other: part`Every ${{ count: seconds }} seconds`,
            },
          )}`,
  );

export const statusCheckPatch = (settings: ServerSettings, seconds: number): ServerSettingsPatch =>
  backgroundActivityOverrideSettings(
    settings.backgroundActivity,
    resolveServerBackgroundActivitySettings(settings),
    {
      providerHealthRefreshInterval: Duration.seconds(seconds),
    },
  );

export function idleCompactionTargets(
  environments: ReadonlyArray<ProvidersEnvironment>,
): ReadonlyArray<ChoiceTarget<ProvidersEnvironment, IdleCompactionMode>> {
  return environments.flatMap((environment) =>
    environment.config === null
      ? []
      : [
          {
            environment,
            value: environment.config.settings.idleCompaction,
            blocked: settingLock(environment, "idleCompaction", environment.canWriteSettings),
          },
        ],
  );
}

export const idleCompactionOptions = IDLE_COMPACTION_MODES.map(({ value }) => value);

/** The mode in few enough words for a phone's row; that one is in beta is said under the list. */
export const idleCompactionShortLabel = (mode: IdleCompactionMode, resolve: M = mSource): string =>
  mode === "beforeCacheExpires"
    ? resolve(msg("Before cache expires"))
    : mode === "onReturn"
      ? resolve(msg("When you return"))
      : resolve(msg("Never"));
