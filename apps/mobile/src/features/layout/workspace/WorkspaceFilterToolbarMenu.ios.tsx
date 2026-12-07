import { Toolbar } from "../../../components/ui/Toolbar";
import { toolbarMenuItems } from "../../../components/ui/toolbarMenuItems";
import type { WorkspaceFilterMenu } from "./workspace-filter-menu";
import { workspaceListFilterIcon } from "./WorkspaceListHeader.types";

/** A toolbar's filter menu. Returns an element because toolbars read their direct children. */
export function workspaceFilterToolbarMenu(filterMenu: WorkspaceFilterMenu) {
  return (
    <Toolbar.Menu
      key="workspace-filter"
      accessibilityLabel={filterMenu.accessibilityLabel}
      icon={workspaceListFilterIcon(filterMenu.customized)}
    >
      {toolbarMenuItems(filterMenu.actions, (event) =>
        filterMenu.onPressAction({ nativeEvent: { event } }),
      )}
    </Toolbar.Menu>
  );
}
