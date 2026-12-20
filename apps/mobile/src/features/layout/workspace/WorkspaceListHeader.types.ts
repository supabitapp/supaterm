import { msg, mSource } from "gt-react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { type MessageResolver } from "../../../i18n/messages";
import { workspaceFilterMenuFromAppBarItems } from "./workspace-filter-menu";

/** The header of the workspace thread list, on Home and in the sidebar column. */
export interface WorkspaceListHeaderProps {
  /** Spoken for the brand title, such as "Supaterm, Threads". */
  readonly accessibilityLabel: string;
  /** The connection status beside the brand opens environment settings. */
  readonly onOpenEnvironments: () => void;
  readonly search: {
    readonly value: string;
    readonly onChangeText: (value: string) => void;
    readonly onActiveChange?: (active: boolean) => void;
    readonly placeholder: string;
    readonly accessibilityLabel: string;
  };
  readonly filter: {
    readonly customized: boolean;
    readonly items: ReadonlyArray<AppBarMenuItem>;
  };
  /** iOS: a settings button. Android reaches Settings from the workspace navigation. */
  readonly onOpenSettings?: () => void;
  /** iPhone: the thread selection owns the bar's trailing items while it is active. */
  readonly selecting?: boolean;
  /**
   * Set when the list is the workspace's sidebar column, which draws its own bar on iOS. Without
   * it the iOS workspace root's toolbar draws the list's bar and search.
   */
  readonly sidebar?: {
    readonly width: number;
    readonly visible: boolean;
    readonly onRequestVisibility: () => void;
  };
}

export function workspaceListFilterIcon(customized: boolean) {
  return customized
    ? "line.3.horizontal.decrease.circle.fill"
    : "line.3.horizontal.decrease.circle";
}

export function workspaceListFilterMenu(
  filter: WorkspaceListHeaderProps["filter"],
  resolve: MessageResolver = mSource,
) {
  return workspaceFilterMenuFromAppBarItems({
    title: resolve(msg("Thread list options")),
    accessibilityLabel: resolve(msg("Filter threads")),
    ...filter,
  });
}
