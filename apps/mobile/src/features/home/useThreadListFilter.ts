import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";

import { pickableProjectGroups } from "@supaterm/client-runtime/state/project-grouping";

import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useProjects } from "../../state/entities";
import { searchThreadShellsAtom, steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useLaunchingThreads } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import type { WorkspaceListHeaderProps } from "../layout/workspace/WorkspaceListHeader.types";
import { useThreadSearchSort } from "../threads/useThreadSearchSort";
import { useThreadRows } from "../threads/thread-row-layout";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import { useHomeListOptions } from "./home-list-options";
import { useAtomValueWhileVisible } from "./home-route-visibility";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { useMessages } from "gt-react-native";

export function useThreadListFilter(
  visible: boolean,
  searching = false,
  onSelectThreads?: () => void,
) {
  const messages = useMessages();
  const searchSort = useThreadSearchSort();
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(
      searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
      visible,
    ),
  );
  const projects = useProjects();
  const { environments: workspaceEnvironments } = useWorkspaceState();
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    resetScope,
    setThreadGrouping,
    setHideOfflineEnvironments,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        messages,
      ),
    [listOptions.projectGroupingMode, messages, projects, selectedEnvironmentId],
  );
  const projectFilterOptions = useMemo(
    () =>
      pickableProjectGroups(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads,
          pendingTasks: [],
          projectSortOrder: "updated_at",
        }),
      ).map((scope) => ({
        key: scope.key,
        label: scope.title,
        offline: scope.offline,
      })),
    [projectScopes, threads],
  );
  const { rows, setRows } = useThreadRows();
  const selectedProjectKey =
    resolveHomeProjectFilterScope(projectScopes, projects, listOptions)?.key ?? null;
  const filter: WorkspaceListHeaderProps["filter"] = {
    customized: selectedEnvironmentId !== null || selectedProjectKey !== null,
    items: buildHomeListFilterMenuItems(
      {
        searchSort,
        grouping: listOptions.threadGrouping,
        onGroupingChange: setThreadGrouping,
        rows,
        onRowsChange: setRows,
        environments,
        projects: projectFilterOptions,
        selectedEnvironmentId,
        selectedProjectKey,
        onEnvironmentChange: setSelectedEnvironmentId,
        onProjectChange: setSelectedProjectKey,
        onResetScope: resetScope,
        hideOfflineEnvironments: listOptions.hideOfflineEnvironments,
        onHideOfflineEnvironmentsChange: setHideOfflineEnvironments,
        ...(onSelectThreads && threads.some((thread) => thread.archivedAt === null)
          ? { onSelectThreads }
          : {}),
      },
      messages,
    ),
  };
  return {
    threads,
    listOptions,
    projects,
    projectScopes,
    environments,
    selectedProjectKey,
    filter,
  };
}
