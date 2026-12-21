import type { ViewStyle } from "react-native";
import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export const THREAD_LIST_SCREEN_INSET_CLASS_NAME = "px-5";
export const THREAD_LIST_SIDEBAR_INSET_CLASS_NAME = "px-3";
export const THREAD_LIST_ROW_CONTENT_CLASS_NAME = "px-3 py-2.5";
export const THREAD_LIST_ROW_DIVIDER_CLASS_NAME = "ml-5 h-px bg-border-subtle";
export const THREAD_LIST_ROW_DIVIDERS = false;
export const THREAD_LIST_SIDEBAR_ROW_STYLE = {
  borderRadius: 20,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 20,
  overflow: "hidden",
  marginHorizontal: 8,
  marginVertical: 2,
} satisfies ViewStyle;

export const THREAD_LIST_GROUP_INSETS = {
  headingClassName: "pl-3",
  railClassName: "left-3",
  marginLeft: THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE.marginHorizontal,
  menuMarginRight: { sidebar: 3.5, screen: 3.5 },
};

export const THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY = { idle: 0.3, active: 0.5 };

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export function getThreadListNewBranchMenuTitle(
  branch: string,
  resolve: MessageResolver = mSource,
) {
  return resolve(msg`New thread on ${{ branch }}`);
}

export function getThreadListRowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
) {
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const backgroundColor = theme[sidebarPane ? "--color-drawer" : "--color-screen"];
  const style: ViewStyle = {
    backgroundColor: selected ? selectedBackgroundColor : backgroundColor,
    borderRadius: THREAD_LIST_SIDEBAR_ROW_STYLE.borderRadius,
  };
  const swipeContainerStyle = THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE;

  return {
    className: undefined,
    interactionClassName: sidebarPane ? "bg-thread-hover" : "bg-row-hover",
    interactionOpacity: selected ? 0 : 1,
    foregroundClassName: sidebarPane ? "text-drawer-foreground" : "text-foreground",
    mutedForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted",
    tertiaryForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-tertiary",
    mutedIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-muted",
    tertiaryIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-tertiary",
    style,
    cardStyle: sidebarPane ? { ...style, ...THREAD_LIST_SIDEBAR_ROW_STYLE } : style,
    swipeContainerStyle,
    swipeBackgroundColor: backgroundColor,
    providerIconSurfaceColor: selected ? selectedBackgroundColor : backgroundColor,
  };
}
