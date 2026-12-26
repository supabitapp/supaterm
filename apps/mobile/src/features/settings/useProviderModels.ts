import { useAtomValue } from "@effect/atom-react";
import {
  describeProviderInstance,
  providerInstanceFailureText,
  selectedProjectIds,
} from "@supaterm/client-runtime/provider-instance-settings";
import {
  type ModelPreferenceWrite,
  outstandingModelWrites,
  providerModelLists,
  providerModelLocks,
  settleModelWrite,
} from "@supaterm/client-runtime/provider-models";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerSettingsPatch } from "@supaterm/contracts/settings";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { type SettingsTarget, useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { useProviderInstanceEditor } from "./useProviderInstanceEditor";

/** A provider's models and the changes to them, or null once the provider is gone. */
export function useProviderModels(
  environment: SettingsTarget,
  instanceId: ProviderInstanceId,
  readOnly: boolean,
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, serverConfig } = environment;
  const { settings } = serverConfig;
  const { projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const projectIds = selectedProjectIds(projectGroups, selectedProjectKey, environmentId);
  const { row, providers, save } = useProviderInstanceEditor(environment, instanceId, projectIds);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const commandOptions = {
    reportFailure: false,
    reportDefect: false,
  };
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, commandOptions);
  const toggle = useAtomCommand(serverEnvironment.toggleModelFavorite, commandOptions);
  const favorites = useAtomValue(serverEnvironment.modelFavoritesAtom(environmentId));
  const [storedWrites, setWrites] = useState<ReadonlyArray<ModelPreferenceWrite>>([]);
  const writes = outstandingModelWrites(storedWrites, settings);
  if (writes !== storedWrites) setWrites(writes);
  if (row === undefined) return null;

  const description = describeProviderInstance(
    { config: serverConfig, providers, row, projectIds },
    m,
  );
  const lists = providerModelLists({
    description,
    providers,
    settings: favorites === null ? settings : { ...settings, favorites },
    writes,
  });
  const reportFailure = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return;
    Dialog.alert(
      gt`Model preferences not saved`,
      providerInstanceFailureText(result, m) ?? gt`The connection dropped before this finished.`,
    );
  };
  return {
    description,
    lists,
    toggleFavorite: async (model: string) => {
      reportFailure(await toggle({ environmentId, provider: instanceId, model, providers }));
    },
    locks: providerModelLocks({
      description,
      policy: serverConfig.managedPolicy,
      environment: environment.label,
      readOnly,
      canWriteSettings,
    }),
    saveInstance: save,
    /** Hides or orders models. The page shows it at once and takes it back if it fails. */
    write: async (patch: ServerSettingsPatch) => {
      setWrites((current) => [...current, { patch, saved: null }]);
      const result = await updateSettings({ environmentId, input: { patch } });
      const latest = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
      setWrites((current) =>
        settleModelWrite(current, patch, result._tag === "Success" ? (latest ?? settings) : null),
      );
      reportFailure(result);
    },
  };
}

export type ProviderModels = NonNullable<ReturnType<typeof useProviderModels>>;
