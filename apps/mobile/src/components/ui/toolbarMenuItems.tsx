import type { MenuAction } from "@react-native-menu/menu";

import { Toolbar } from "./Toolbar";

/** Returns elements, not a component, because toolbars read their direct children. */
export function toolbarMenuItems(
  actions: ReadonlyArray<MenuAction>,
  onEvent: (event: string) => void,
) {
  return actions.map((action) =>
    action.subactions ? (
      <Toolbar.Menu
        key={action.id ?? action.title}
        title={action.title}
        icon={action.image}
        inline={action.displayInline}
      >
        {toolbarMenuItems(action.subactions, onEvent)}
      </Toolbar.Menu>
    ) : (
      <Toolbar.MenuAction
        key={action.id ?? action.title}
        icon={action.image}
        subtitle={action.subtitle}
        destructive={action.attributes?.destructive}
        disabled={action.attributes?.disabled}
        isOn={action.state === "on"}
        onPress={() => onEvent(action.id ?? "")}
      >
        {action.title}
      </Toolbar.MenuAction>
    ),
  );
}
