import { useAtomValue } from "@effect/atom-react";
import { toggleCollapsedThreadGroup } from "@supaterm/client-runtime/state/thread-grouping";
import { toggleThreadGroupCollapse } from "@supaterm/client-runtime/state/thread-groups";
import { useMemo } from "react";
import type { ThreadListGroupHeading } from "./threadList";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

const NO_COLLAPSED_GROUPS: readonly string[] = [];

export function useThreadListShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const pinnedShelfExpanded =
    !loaded || preferencesResult.value.threadListPinnedShelfExpanded !== false;
  const activeShelfExpanded =
    !loaded || preferencesResult.value.threadListActiveShelfExpanded !== false;
  const doneShelfExpanded = loaded && preferencesResult.value.threadListDoneShelfExpanded === true;
  const snoozedShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const collapsedGroups =
    (loaded ? preferencesResult.value.threadListCollapsedGroups : undefined) ?? NO_COLLAPSED_GROUPS;
  const toggledGroups = loaded ? preferencesResult.value.threadListToggledGroups : null;
  const toggledGroupKeys = useMemo(() => new Set(toggledGroups ?? []), [toggledGroups]);

  const togglePinnedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListPinnedShelfExpanded: current.threadListPinnedShelfExpanded === false,
      }),
    });
  };
  const toggleActiveShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListActiveShelfExpanded: current.threadListActiveShelfExpanded === false,
      }),
    });
  };
  const toggleDoneShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListDoneShelfExpanded: current.threadListDoneShelfExpanded !== true,
      }),
    });
  };
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded: current.threadListWorkingShelfExpanded !== true,
      }),
    });
  };
  const toggleGroup = (key: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListCollapsedGroups: toggleCollapsedThreadGroup(
          current.threadListCollapsedGroups ?? NO_COLLAPSED_GROUPS,
          key,
        ),
      }),
    });
  };
  const toggleThreadGroup = ({ section, group }: ThreadListGroupHeading) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListToggledGroups: toggleThreadGroupCollapse(
          current.threadListToggledGroups ?? [],
          section,
          group.id,
        ),
      }),
    });
  };

  return {
    loaded,
    pinnedShelfExpanded,
    activeShelfExpanded,
    doneShelfExpanded,
    snoozedShelfExpanded,
    workingShelfExpanded,
    collapsedGroups,
    toggledGroupKeys,
    toggleThreadGroup,
    togglePinnedShelf,
    toggleActiveShelf,
    toggleDoneShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleGroup,
  } as const;
}
