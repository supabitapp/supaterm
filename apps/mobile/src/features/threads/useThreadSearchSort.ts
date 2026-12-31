import { useAtomValue } from "@effect/atom-react";
import {
  threadSearchSortPreference,
  toggleThreadSearchSort,
} from "@supaterm/client-runtime/state/thread-search";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useServerConfigs } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";

export function useThreadSearchSort() {
  const environments = useWorkspaceEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const local = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) ? preferences.value.threadSearchSort : undefined,
  );
  const current = threadSearchSortPreference(local, useServerConfigs(), writable);
  const save = useAtomCommand(saveMobilePreferences);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  function toggle() {
    const threadSearchSort = toggleThreadSearchSort(current, Date.now());
    void save({ threadSearchSort });
    for (const { environmentId, connectionState } of environments) {
      if (connectionState === "connected" && writable.has(environmentId)) {
        void updateSettings({ environmentId, input: { patch: { threadSearchSort } } });
      }
    }
  }
  return { newestFirst: current.newestFirst, toggle };
}
