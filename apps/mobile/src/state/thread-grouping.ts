import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_SIDEBAR_THREAD_GROUPING,
  type SidebarThreadGrouping,
} from "@supaterm/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { useAtomCommand } from "./use-atom-command";

export function useMobileThreadGrouping() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const grouping =
    (loaded ? preferences.value.threadGrouping : undefined) ?? DEFAULT_SIDEBAR_THREAD_GROUPING;
  const setGrouping = (threadGrouping: SidebarThreadGrouping) =>
    void savePreferences({ threadGrouping });
  return { grouping, setGrouping, loaded };
}
