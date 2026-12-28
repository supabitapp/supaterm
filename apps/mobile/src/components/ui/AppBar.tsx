import { iosThreadMenuTitle } from "@supaterm/client-runtime/mobile-thread-title";
import { Toolbar } from "./Toolbar";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type {
  HeaderBarButtonMailSearchToolbarItem,
  SearchBarCommands,
  StackHeaderMenuIOS,
} from "react-native-screens";
import { NavigationContext, NavigationRouteContext } from "@react-navigation/native";
import { use, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { View, type TextInputInstance } from "react-native";
import { SearchField } from "./SearchField";
import { useBarOverlap } from "./useBarInset";
import { useNativeMailSearchToolbar } from "../../native/use-native-mail-search-toolbar";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { createNativeHeaderMenu } from "./nativeHeaderMenu.ios";
import { ScreenHeaderButton } from "./ScreenHeaderButton";
import { NativeStackScreenOptions, useScreenOptionsWriter } from "../../native/StackHeader";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/AdaptiveWorkspaceLayout";
import { useSidebarToggle } from "../../features/layout/useSidebarToggle";
import { InspectorCloseContext } from "../../features/layout/inspector-bar-store";
import {
  createNativeMailSearchToolbarItem,
  NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED,
} from "../../features/layout/native-mail-search-toolbar";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { appBarOverflowMenu, iosIcon } from "./menuActionItems";
import type { AppBarAction, AppBarMenuItem, AppBarProps, AppBarSearch } from "./AppBar.types";
import { useControlTheme } from "./useControlTheme";
import { useGT, useMessages } from "gt-react-native";

export const listSearchMode = "inline";

function titleMenu(items: ReadonlyArray<AppBarMenuItem>, id: string): StackHeaderMenuIOS {
  return {
    id,
    type: "menu",
    children: items.map((item) => {
      const childId = `${id}:${item.id}`;
      const icon = item.icon ? { type: "sfSymbol" as const, name: item.icon } : undefined;
      return "items" in item
        ? { ...titleMenu(item.items, childId), title: item.title, icon }
        : { ...item, id: childId, type: "menuItem", itemType: "action", icon };
    }),
  };
}

type MailMenu = NonNullable<HeaderBarButtonMailSearchToolbarItem["filterMenu"]>;
function mailMenuItems(items: ReadonlyArray<AppBarMenuItem>): MailMenu["items"] {
  return items.map((item) =>
    "items" in item
      ? { type: "submenu", title: item.title ?? "", items: mailMenuItems(item.items) }
      : {
          type: "action",
          title: item.title,
          state: item.selected ? "on" : "off",
          disabled: item.disabled,
          onPress: item.onPress,
        },
  );
}

export function AppBar(props: AppBarProps) {
  const m = useMessages();
  const gt = useGT();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const headerId = useId();
  const { layout } = useAdaptiveWorkspaceLayout();
  const sidebarToggle = useSidebarToggle();
  const closeInspector = use(InspectorCloseContext);
  const setOptions = useScreenOptionsWriter();
  const ownsInspectorBar = closeInspector !== null && !props.embedded && !props.sheet;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- an inspector pane that stops drawing its bar must not leave it in the out-of-tree inspector bar
  useLayoutEffect(() => {
    if (!ownsInspectorBar || !setOptions) return;
    setOptions({ headerShown: true });
    return () => setOptions({ headerShown: false });
  }, [ownsInspectorBar, setOptions]);
  const splitBackPress = props.backInSplitView?.onPress ?? props.onBack;
  const splitBack =
    layout.usesSplitView && props.backInSplitView && splitBackPress
      ? { ...props.backInSplitView, onPress: splitBackPress }
      : null;
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  // A thread opened from another thread sits on it, not beside the list, so it keeps Back.
  const threadBelow = useSyncExternalStore(
    (onChange) => navigation?.addListener("state", onChange) ?? (() => {}),
    () => {
      const routes = navigation?.getState()?.routes;
      const index = routes?.findIndex((candidate) => candidate.key === route?.key) ?? -1;
      return route?.name === "Thread" && index > 0 && routes?.[index - 1]?.name === "Thread";
    },
  );
  const listBeside = layout.usesSplitView && props.onBackToList !== undefined && !threadBelow;
  const rootBack =
    ownsInspectorBar && props.onBack
      ? props.onBack
      : !layout.usesSplitView && props.onBackToList && navigation?.canGoBack() === false
        ? props.onBackToList
        : props.guardBack && props.onBack
          ? props.onBack
          : null;
  const { themeVariables } = useAppearancePreferences();
  const { colors } = useControlTheme();
  const { menus } = props;
  const usesNativeMailSearchToolbar = useNativeMailSearchToolbar();
  const search = props.search?.mode === "inline" ? undefined : (props.search ?? undefined);
  // Header options merge, so dropping search must clear its bar; only after a search was shown,
  // because bottom toolbars write the same key.
  const [hadSearch, setHadSearch] = useState(search !== undefined);
  if (search !== undefined && !hadSearch) setHadSearch(true);
  const menu = menus?.[0];
  const searchBarRef = useRef<SearchBarCommands>(null);
  const nativeSearchText = useRef(search?.value ?? "");
  const searchValue = search?.value;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the native search bar keeps its own text; a value the caller changes (a reset) has to be pushed into it
  useLayoutEffect(() => {
    if (searchValue === undefined || searchValue === nativeSearchText.current) return;
    nativeSearchText.current = searchValue;
    searchBarRef.current?.setText(searchValue);
  }, [searchValue]);
  const reportSearchText = (text: string) => {
    nativeSearchText.current = text;
    search?.onChangeText(text);
  };
  const compactSearch =
    search !== undefined && !layout.usesSplitView && usesNativeMailSearchToolbar;
  const trailingMenus = compactSearch ? (menus?.slice(1) ?? []) : (menus ?? []);
  // The Duo's vertical bar never overflows: items that don't fit slide under the workspace tabs,
  // and a Live Activity pushes them down further. More than one tool shares one menu there.
  const groupTrailing =
    usesNativeWorkspaceColumns &&
    isDuoDevice(deviceType) &&
    props.onClose === undefined &&
    !props.horizontalActions &&
    (props.actions?.length ?? 0) + trailingMenus.length > 1;
  const inOverflow = (action: AppBarAction) => groupTrailing || action.overflowOnly === true;
  const actions = (props.actions ?? []).filter((action) => !inOverflow(action));
  const overflowItems = (props.actions ?? []).filter(inOverflow).map((action) => ({
    id: action.accessibilityLabel,
    title: action.accessibilityLabel,
    icon: iosIcon(action.icon),
    subtitle: action.subtitle,
    disabled: action.disabled || action.loading,
    selected: action.selected,
    destructive: action.destructive,
    onPress: action.onPress,
  }));
  const overflowMenu = trailingMenus.find((menu) => menu.icon === "ellipsis");
  const visibleMenus: ReadonlyArray<AppBarMenu> = groupTrailing
    ? [
        {
          title: gt`More actions`,
          icon: "ellipsis",
          items: [
            ...overflowItems,
            ...trailingMenus.map((menu) => ({
              id: menu.title,
              title: menu.title,
              icon: iosIcon(menu.icon),
              items: menu.items,
            })),
          ],
        },
      ]
    : overflowItems.length === 0
      ? trailingMenus
      : overflowMenu
        ? trailingMenus.map((menu) =>
            menu === overflowMenu ? { ...menu, items: [...menu.items, ...overflowItems] } : menu,
          )
        : [...trailingMenus, { title: gt`More actions`, icon: "ellipsis", items: overflowItems }];
  // Where the mail toolbar isn't used, the Duo keeps search at the bottom of the pane like its
  // workspace lists; elsewhere inline search is a button in the bar.
  const duoBottomSearch =
    search !== undefined &&
    !compactSearch &&
    NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED &&
    isDuoDevice(deviceType);
  if (props.embedded || props.sheet) return null;
  const { title, subtitle } =
    props.titleMenu?.items.length && !groupTrailing
      ? iosThreadMenuTitle(
          props.title,
          props.subtitle ?? "",
          props.titleMenu.paneWidth,
          actions.length + visibleMenus.length,
        )
      : props;
  const trailingItems = [
    ...actions.map(({ loading, ...action }) =>
      loading ? (
        <Toolbar.Custom key={action.accessibilityLabel}>
          <View
            accessibilityLabel={action.accessibilityLabel}
            className="size-9 items-center justify-center"
          >
            <AppActivityIndicator color={action.tintColor} />
          </View>
        </Toolbar.Custom>
      ) : (
        <ScreenHeaderButton
          key={action.accessibilityLabel}
          {...action}
          axisBehavior={props.horizontalActions ? "horizontalOnly" : undefined}
          icon={iosIcon(action.icon)}
          separateBackground={action.separateBackground ?? true}
        />
      ),
    ),
    ...visibleMenus.map((menu) =>
      createNativeHeaderMenu(
        props.horizontalActions ? { ...menu, axisBehavior: "horizontalOnly" } : menu,
      ),
    ),
  ];
  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={[
          props.optionsVersion,
          compactSearch ? menu : undefined,
          search !== undefined,
        ]}
        options={{
          headerShown: true,
          headerBackVisible:
            props.onClose === undefined &&
            splitBack === null &&
            !listBeside &&
            !(props.guardBack && props.onBack),
          // Header options merge, so a guard that ends must turn swipe-back on again.
          ...(props.guardBack !== undefined ? { gestureEnabled: !props.guardBack } : undefined),
          title,
          headerTitleMenu: props.titleMenu?.items.length
            ? titleMenu(props.titleMenu.items, headerId)
            : undefined,
          unstable_headerSubtitle: subtitle || undefined,
          // Always set, so a header that drops the accent goes back to the system style.
          headerSubtitleStyle: props.subtitleAccent
            ? { color: colors["--color-primary-text"], fontSize: 13 }
            : undefined,
          ...(props.matchSearchSurface
            ? { contentStyle: { backgroundColor: themeVariables["--color-sheet-solid"] } }
            : undefined),
          ...(search
            ? {
                unstable_headerToolbarItems: compactSearch
                  ? () => [
                      createNativeMailSearchToolbarItem(
                        {
                          showsSearchDismissButton: true,
                          placeholder: search.placeholder,
                          onSearchTextChange: search.onChangeText,
                          searchTextChangeId: `${headerId}-search-text`,
                          ...(menu
                            ? {
                                filterButtonId: `${headerId}-filter`,
                                filterSystemImageName: iosIcon(menu.icon),
                                filterMenu: { title: menu.title, items: mailMenuItems(menu.items) },
                              }
                            : undefined),
                        },
                        m,
                      ),
                    ]
                  : () => [],
                headerSearchBarOptions: compactSearch
                  ? undefined
                  : {
                      allowToolbarIntegration: true,
                      ...(duoBottomSearch
                        ? { placement: "integrated" as const, obscureBackground: false }
                        : undefined),
                      autoCapitalize: "none",
                      hideNavigationBar: false,
                      placeholder: search.placeholder,
                      ref: searchBarRef,
                      onChangeText: (event) => reportSearchText(event.nativeEvent.text),
                      onCancelButtonPress: () => reportSearchText(""),
                      onSearchButtonPress: search.onSubmit,
                    },
              }
            : props.search === null || hadSearch
              ? { unstable_headerToolbarItems: () => [], headerSearchBarOptions: undefined }
              : undefined),
        }}
      />
      {props.onClose ? (
        <Toolbar placement="left">
          <Toolbar.Button
            icon="xmark"
            accessibilityLabel={props.closeAccessibilityLabel ?? gt`Close`}
            onPress={props.onClose}
          />
        </Toolbar>
      ) : rootBack || splitBack || sidebarToggle ? (
        <Toolbar placement="left">
          {rootBack ? (
            <ScreenHeaderButton
              accessibilityLabel={gt`Back`}
              icon="chevron.left"
              onPress={rootBack}
              separateBackground
            />
          ) : null}
          {splitBack ? <ScreenHeaderButton {...splitBack} /> : null}
          {sidebarToggle ? (
            <ScreenHeaderButton
              axisBehavior={usesNativeWorkspaceColumns ? "horizontalOnly" : undefined}
              accessibilityLabel={sidebarToggle.accessibilityLabel}
              icon={sidebarToggle.icon}
              onPress={sidebarToggle.onPress}
              separateBackground={splitBack ? splitBack.separateBackground : true}
            />
          ) : null}
        </Toolbar>
      ) : null}
      {actions.length ||
      visibleMenus.length ||
      props.trailing ||
      props.confirm ||
      closeInspector ? (
        <Toolbar placement="right">
          {props.horizontalActions ? trailingItems.reverse() : trailingItems}
          {props.trailing}
          {props.confirm?.loading ? (
            <Toolbar.Custom>
              <View
                className="size-11 items-center justify-center"
                accessible
                accessibilityLabel={props.confirm.label}
                accessibilityState={{ busy: true }}
              >
                <AppActivityIndicator colorClassName="accent-prominent-action" />
              </View>
            </Toolbar.Custom>
          ) : props.confirm ? (
            <Toolbar.Button
              icon={props.confirm.forward ? "arrow.right" : "checkmark"}
              variant="prominent"
              visibilityPriority="high"
              tintColor={colors["--color-prominent-action"]}
              accessibilityLabel={props.confirm.label}
              disabled={props.confirm.disabled}
              onPress={props.confirm.onPress}
            />
          ) : null}
          {closeInspector ? (
            <ScreenHeaderButton
              accessibilityLabel={gt`Close inspector`}
              icon="xmark"
              onPress={closeInspector}
              separateBackground
            />
          ) : null}
        </Toolbar>
      ) : null}
      {props.search?.mode === "inline" ? <AppBarSearchField search={props.search} /> : null}
      {duoBottomSearch ? (
        <Toolbar placement="bottom">
          <Toolbar.SearchBarSlot />
        </Toolbar>
      ) : null}
    </>
  );
}

function AppBarSearchField({ search }: { readonly search: AppBarSearch }) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  const overlap = useBarOverlap();
  return (
    <View
      className="flex-row px-4"
      style={{ paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? overlap : 0 }}
    >
      <SearchField
        inputRef={search.inputRef ?? inputRef}
        autoFocus={false}
        accessibilityLabel={search.accessibilityLabel ?? search.placeholder}
        clearAccessibilityLabel={search.clearAccessibilityLabel ?? gt`Clear search`}
        placeholder={search.placeholder}
        value={search.value}
        onChangeText={search.onChangeText}
        onSubmit={search.onSubmit}
        onClear={search.onClear}
      />
    </View>
  );
}

export type {
  AppBarAction,
  AppBarConfirm,
  AppBarMenu,
  AppBarMenuItem,
  AppBarProps,
  AppBarSearch,
} from "./AppBar.types";
