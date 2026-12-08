import { useRef } from "react";
import type { SearchBarCommands } from "react-native-screens";

import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  dispatchHardwareKeyboardCommand,
  useHardwareKeyboardCommand,
} from "../../keyboard/hardwareKeyboardCommands";
import { getConnectionAwareBrandHeaderOptions } from "./brand-header-options";
import { createWorkspaceListHeaderItems } from "./workspace-list-header-items";
import { WorkspaceHeaderActions } from "./WorkspaceHeaderActions";
import { useThreadSearchHistory } from "../../home/useThreadSearchHistory";
import {
  workspaceListFilterIcon,
  workspaceListFilterMenu,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";
import { useGT, useMessages } from "gt-react-native";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  return props.sidebar ? (
    <SidebarColumnHeader {...props} sidebar={props.sidebar} />
  ) : (
    <PhoneListHeader {...props} />
  );
}

function PhoneListHeader(props: WorkspaceListHeaderProps) {
  const messages = useMessages();
  const { search } = props;
  const searchHistory = useThreadSearchHistory(
    (query) => {
      search.onChangeText(query);
      dispatchHardwareKeyboardCommand("focusSearch");
    },
    () => search.onChangeText(""),
  );
  if (props.selecting) return null;
  const filter = searchHistory.menu
    ? {
        ...props.filter,
        items: [
          ...props.filter.items,
          {
            id: "search-history",
            title: searchHistory.menu.title,
            items: searchHistory.menu.items,
          },
        ],
      }
    : props.filter;
  return <WorkspaceHeaderActions filterMenu={workspaceListFilterMenu(filter, messages)} />;
}

function SidebarColumnHeader(
  props: WorkspaceListHeaderProps & {
    readonly sidebar: NonNullable<WorkspaceListHeaderProps["sidebar"]>;
  },
) {
  const gt = useGT();
  const { search, sidebar } = props;
  const searchBarRef = useRef<SearchBarCommands>(null);
  const searchHistory = useThreadSearchHistory(
    (query) => {
      searchBarRef.current?.setText(query);
      search.onChangeText(query);
      searchBarRef.current?.focus();
    },
    () => {
      searchBarRef.current?.setText("");
      search.onChangeText("");
    },
  );
  useHardwareKeyboardCommand("focusSearch", () => {
    const focus = () => searchBarRef.current?.focus();
    if (!sidebar.visible) {
      sidebar.onRequestVisibility();
      // Focus once the revealed sidebar has slid in.
      setTimeout(focus, 240);
    } else {
      focus();
    }
    return true;
  });
  const items = createWorkspaceListHeaderItems({
    filter: {
      accessibilityLabel: gt`Filter threads`,
      icon: workspaceListFilterIcon(props.filter.customized),
      title: gt`Thread list options`,
      items: [
        ...props.filter.items,
        ...(searchHistory.menu
          ? [
              {
                id: "search-history",
                title: searchHistory.menu.title,
                items: searchHistory.menu.items,
              },
            ]
          : []),
      ],
    },
    onOpenSettings: props.onOpenSettings,
  });

  return (
    <NativeStackScreenOptions
      optionsVersion={[items, sidebar.width]}
      options={{
        ...getConnectionAwareBrandHeaderOptions({
          headerWidth: sidebar.width,
          trailingItemCount: items.length,
          onOpenEnvironments: props.onOpenEnvironments,
          fallbackTitleStyle: { fontSize: 18, fontWeight: "800" },
        }),
        headerSearchBarOptions: {
          ref: searchBarRef,
          autoCapitalize: "none",
          hideNavigationBar: false,
          hideWhenScrolling: false,
          obscureBackground: false,
          placeholder: search.placeholder,
          placement: "stacked",
          onCancelButtonPress: () => {
            searchHistory.remember(search.value);
            search.onChangeText("");
          },
          onChangeText: (event) => search.onChangeText(event.nativeEvent.text),
          onSearchButtonPress: () => searchHistory.remember(search.value),
        },
        unstable_headerRightItems: () => items,
      }}
    />
  );
}
