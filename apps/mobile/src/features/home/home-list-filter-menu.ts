import { threadSearchSortLabel } from "@supaterm/client-runtime/state/thread-search";
import { THREAD_GROUPING_OPTIONS } from "@supaterm/client-runtime/state/thread-grouping";
import { THREAD_ROWS_OPTIONS } from "@supaterm/client-runtime/thread-row-layout";
import { orderPinnedEnvironmentsFirst } from "@supaterm/client-runtime/state/presentation";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import type { SidebarThreadGrouping, SidebarThreadRows } from "@supaterm/contracts/settings";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/environmentMachineSymbols";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { msg, mSource } from "gt-react-native";
import { type MessageResolver } from "../../i18n/messages";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly icon: (typeof ENVIRONMENT_MACHINE_SYMBOLS)[EnvironmentMachineKind];
}

export function homeListFilterEnvironments(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>,
) {
  return orderPinnedEnvironmentsFirst(
    Arr.sort(
      environments.flatMap((environment) =>
        environment.isEnabled
          ? [
              {
                environmentId: environment.environmentId,
                label: environment.environmentLabel,
                icon: ENVIRONMENT_MACHINE_SYMBOLS[
                  machineByEnvironmentId.get(environment.environmentId) ?? "server"
                ],
                connectionState: environment.connectionState,
                isPinned: environment.isPinned,
              },
            ]
          : [],
      ),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    ),
    (environment) => environment.isPinned,
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
  readonly offline?: boolean | undefined;
}

type HomeListFilterMenuAction = {
  readonly type: "action";
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly state?: "on" | "off";
  readonly onPress: () => void;
};

export type HomeListFilterMenuSubmenu = {
  readonly type: "submenu";
  readonly title: string;
  readonly items: HomeListFilterMenuAction[];
};

export interface HomeListFilterMenu {
  readonly title: string;
  readonly items: Array<HomeListFilterMenuAction | HomeListFilterMenuSubmenu>;
}

export interface HomeListFilterMenuInput {
  readonly searchSort?: { readonly newestFirst: boolean; readonly toggle: () => void };
  readonly grouping: SidebarThreadGrouping;
  readonly onGroupingChange: (grouping: SidebarThreadGrouping) => void;
  readonly rows: SidebarThreadRows;
  readonly onRowsChange: (rows: SidebarThreadRows) => void;
  readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
  readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onProjectChange: (projectKey: string | null) => void;
  readonly onResetScope: () => void;
  readonly hideOfflineEnvironments: boolean;
  readonly onHideOfflineEnvironmentsChange: (hide: boolean) => void;
  readonly onSelectThreads?: () => void;
}

export function buildHomeListFilterMenu(
  props: HomeListFilterMenuInput,
  resolve: MessageResolver = mSource,
): HomeListFilterMenu {
  const items: Array<HomeListFilterMenuAction | HomeListFilterMenuSubmenu> = [];

  const sort = props.searchSort;
  if (sort) {
    items.push({
      type: "submenu",
      title: resolve(msg("Search order")),
      items: [false, true].map((newestFirst) => ({
        type: "action",
        id: newestFirst ? "search:newest" : "search:best",
        title: resolve(threadSearchSortLabel(newestFirst)),
        state: sort.newestFirst === newestFirst ? "on" : "off",
        onPress: () => {
          if (sort.newestFirst !== newestFirst) sort.toggle();
        },
      })),
    });
  }
  if (props.onSelectThreads) {
    items.push({
      type: "action",
      id: "select-threads",
      title: resolve(msg("Select threads")),
      icon: "checkmark.circle",
      onPress: props.onSelectThreads,
    });
  }

  items.push({
    type: "submenu",
    title: resolve(msg("Group by")),
    items: THREAD_GROUPING_OPTIONS.map((option) => ({
      type: "action",
      id: `grouping:${option.value}`,
      title: resolve(option.label),
      state: option.value === props.grouping ? "on" : "off",
      onPress: () => props.onGroupingChange(option.value),
    })),
  });

  items.push({
    type: "submenu",
    title: resolve(msg("Thread rows")),
    items: THREAD_ROWS_OPTIONS.map((option) => ({
      type: "action",
      id: `rows:${option.value}`,
      title: resolve(option.label),
      state: option.value === props.rows ? "on" : "off",
      onPress: () => props.onRowsChange(option.value),
    })),
  });

  items.push({
    type: "submenu",
    title: resolve(msg("Show environment")),
    items: [
      {
        type: "action",
        id: "all-environments",
        title: resolve(msg("All environments")),
        state: props.selectedEnvironmentId === null ? "on" : "off",
        onPress: () => props.onEnvironmentChange(null),
      },
      ...props.environments.map((environment) => ({
        type: "action" as const,
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        icon: environment.icon,
        state:
          props.selectedEnvironmentId === environment.environmentId
            ? ("on" as const)
            : ("off" as const),
        onPress: () => props.onEnvironmentChange(environment.environmentId),
      })),
      {
        type: "action",
        id: "hide-offline-environments",
        title: resolve(msg("Hide offline environments")),
        state: props.hideOfflineEnvironments ? "on" : "off",
        onPress: () => props.onHideOfflineEnvironmentsChange(!props.hideOfflineEnvironments),
      },
    ],
  });

  if (props.projects.length > 0) {
    items.push({
      type: "submenu",
      title: resolve(msg("Show project")),
      items: [
        {
          type: "action",
          id: "project:all",
          title: resolve(msg("All projects")),
          state: props.selectedProjectKey === null ? "on" : "off",
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          type: "action" as const,
          id: `project:${project.key}`,
          title: project.label,
          ...(project.offline
            ? { subtitle: resolve(msg({ context: "connection status" })`Offline`) }
            : {}),
          state: props.selectedProjectKey === project.key ? ("on" as const) : ("off" as const),
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  if (props.selectedEnvironmentId !== null || props.selectedProjectKey !== null) {
    items.push({
      type: "action",
      id: "reset",
      title: resolve(msg("Reset filters")),
      onPress: props.onResetScope,
    });
  }

  return {
    title: resolve(msg("Thread list options")),
    items,
  };
}

/** The thread list options as an `AppBar` menu, for the workspace list header. */
export function buildHomeListFilterMenuItems(
  props: HomeListFilterMenuInput,
  resolve: MessageResolver = mSource,
): AppBarMenuItem[] {
  return buildHomeListFilterMenu(props, resolve).items.map((item) =>
    item.type === "submenu"
      ? {
          id: item.title,
          title: item.title,
          items: item.items.map((action) => ({
            id: action.id,
            title: action.title,
            subtitle: action.subtitle,
            icon: action.icon,
            selected: action.state === "on",
            onPress: action.onPress,
          })),
        }
      : {
          id: item.id,
          title: item.title,
          subtitle: item.subtitle,
          icon: item.icon,
          selected: item.state === "on",
          onPress: item.onPress,
        },
  );
}
