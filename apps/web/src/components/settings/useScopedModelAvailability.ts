import { chooseSeparateModel } from "@supaterm/client-runtime/provider-instance-settings";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { isProviderReviewGuideCapable, type ServerProvider } from "@supaterm/contracts/server";
import {
  type ClientSettings,
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
  type ServerSettingsPatch,
  type UnifiedSettings,
} from "@supaterm/contracts/settings";
import * as Equal from "effect/Equal";

import { getClientSettings, mergeEnvironmentSettings } from "../../hooks/useSettings";
import {
  getCustomModelOptionsByInstance,
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import {
  readEnvironmentProviders,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "../../state/environments";
import type { ScopedSettingsTarget } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { useGT } from "gt-react";

type ModelSettingKey = Extract<keyof ServerSettings, `${string}ModelSelection`>;

const isModelSettingKey = (key: string): key is ModelSettingKey => key.endsWith("ModelSelection");

interface ModelAvailabilityOptions {
  readonly supportsCapability?: ((provider: ServerProvider) => boolean) | undefined;
  readonly textGeneration?: boolean | undefined;
}

const modelAvailabilityOptions = (key: ModelSettingKey): ModelAvailabilityOptions => ({
  supportsCapability:
    key === "reviewGuideModelSelection" ? isProviderReviewGuideCapable : undefined,
  textGeneration: key !== "defaultModelSelection" && key !== "fallbackModelSelection",
});

function lacksModel(
  { settings, projectId }: ScopedSettingsTarget,
  providers: readonly ServerProvider[] | undefined,
  { supportsCapability, textGeneration = false }: ModelAvailabilityOptions,
  { instanceId, model }: Pick<ModelSelection, "instanceId" | "model">,
  sourceDriver: ProviderDriverKind | undefined,
  clientSettings: ClientSettings,
): boolean {
  if (!providers) return false;
  const entry = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(providers),
    settings,
    projectId,
  ).find((option) => option.instanceId === instanceId);
  const optionsForInstance = textGeneration
    ? getTextGenerationModelOptionsByInstance
    : getCustomModelOptionsByInstance;
  const options = optionsForInstance(
    mergeEnvironmentSettings(settings, clientSettings),
    providers,
  ).get(instanceId);
  return (
    (supportsCapability !== undefined &&
      !providers.some(
        (provider) => provider.instanceId === instanceId && supportsCapability(provider),
      )) ||
    !entry?.enabled ||
    !entry.isAvailable ||
    (sourceDriver !== undefined && entry.driverKind !== sourceDriver) ||
    !options?.some((option) => option.slug === model && !option.isUnavailable)
  );
}

/** The targets that cannot run a model `patch` sets, read when it is saved. */
export function targetsLackingModel(
  targets: readonly ScopedSettingsTarget[],
  source: ScopedSettingsTarget,
  patch: ServerSettingsPatch,
): readonly ScopedSettingsTarget[] {
  return Object.keys(patch)
    .filter(isModelSettingKey)
    .flatMap((key) => {
      const { instanceId, model } = patch[key] ?? {};
      // A reset goes everywhere: a server without the default model falls back by itself.
      if (
        instanceId === undefined ||
        model === undefined ||
        Equal.equals(patch[key], DEFAULT_SERVER_SETTINGS[key])
      ) {
        return [];
      }
      const driver = readEnvironmentProviders(source.environmentId)?.find(
        (provider) => provider.instanceId === instanceId,
      )?.driver;
      return targets.filter((target) =>
        lacksModel(
          target,
          readEnvironmentProviders(target.environmentId),
          modelAvailabilityOptions(key),
          { instanceId, model },
          driver,
          getClientSettings(),
        ),
      );
    });
}

/** `chooseSeparateModel` over the selected environments: `preferred`, then each ready provider's. */
export function separateModelSeed(input: {
  readonly key: ModelSettingKey;
  readonly targets: readonly ScopedSettingsTarget[];
  readonly source: ScopedSettingsTarget | null;
  readonly settings: UnifiedSettings;
  readonly providers: readonly ServerProvider[];
  readonly entries: readonly ProviderInstanceEntry[];
  readonly preferred: ModelSelection;
}): ModelSelection {
  const { key, targets, source, settings, providers, entries, preferred } = input;
  if (source === null) return preferred;
  const ready = new Set(
    entries.filter(isProviderInstancePickerReady).map((entry) => entry.instanceId),
  );
  return chooseSeparateModel({
    candidates: [
      preferred,
      ...providers
        .filter((provider) => ready.has(provider.instanceId))
        .map((provider) => resolveAppModelSelectionState(settings, [provider])),
    ],
    shownTarget: source,
    targetsLacking: (selection) => targetsLackingModel(targets, source, { [key]: selection }),
  });
}

/** Why no selected environment can run a model. Saving skips the ones that lack it. */
export function useScopedModelDisabledReason(
  key: ModelSettingKey,
  settings: UnifiedSettings,
  entries: readonly ProviderInstanceEntry[],
  options: ModelAvailabilityOptions = {},
) {
  const gt = useGT();
  const availability = { ...modelAvailabilityOptions(key), ...options };
  const { targets } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  return (instanceId: ProviderInstanceId, model: string): string | null => {
    const driver = entries.find((entry) => entry.instanceId === instanceId)?.driverKind;
    const first = targets[0];
    return first !== undefined &&
      targets.every((target) =>
        lacksModel(
          target,
          providersByEnvironment.get(target.environmentId),
          availability,
          { instanceId, model },
          driver,
          settings,
        ),
      )
      ? gt`This model is unavailable on ${{ environment: first.label }}. Select that environment to choose its model separately.`
      : null;
  };
}
