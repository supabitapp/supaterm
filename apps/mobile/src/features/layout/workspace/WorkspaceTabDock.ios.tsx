import { selectedNavigationTab, visibleNavigationTabs } from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { useGT, useMessages } from "gt-react-native";
import { View, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { useDeviceType } from "../../../native/native-layout-metrics";
import {
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    selectedTab: string;
    tabLabels: Readonly<Record<string, string>>;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    composeLabel: string;
    compact?: boolean;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("SupatermNativeControls", "SidebarTabBar");

/**
 * The workspace tab bar wherever it's drawn. A sidebar column hosts it so it slides with the
 * column. A page uses that same width, or the whole window when the split is collapsed.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const gt = useGT();
  const workspace = useWorkspaceTabs()!;
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = [...visibleNavigationTabs(order, hidden), "settings" as const];
  const selectTab = useSelectWorkspaceTab();
  const m = useMessages();
  const tabLabels = Object.fromEntries(
    tabs.map((tab) => [tab, tab === "settings" ? gt`Settings` : m(WORKSPACE_TAB_LABELS[tab])]),
  );
  const { colors, colorScheme } = useControlTheme();
  // Floating tabs carry compose beside them, and keep its room when it's gone so the tabs hold still.
  const compact = useFloatingWorkspaceTabs();
  // A split view keeps compose in its sidebar, beside the tabs, and never in the detail column.
  const sidebarPicker = useSidebarWorkspaceTabs() === "picker";
  const sidebarCompose = sidebarPicker || (deviceType === "pad" && layout.usesSplitView);
  const surface = colors[sidebarCompose ? "--color-drawer" : "--color-screen"];
  const onCompose =
    (compact || sidebarCompose) &&
    !workspace.settingsOpen &&
    workspace.state.selectedTab === "threads"
      ? startNewTask
      : undefined;
  const width =
    props.placement === "column"
      ? undefined
      : layout.usesSplitView
        ? nativeSidebarColumnWidth(layout)
        : windowWidth;
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.map((tab) => `${tab}=${tabLabels[tab]}`).join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 128,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      {props.placement === "column" ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            inset: 0,
            top: 16,
            experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(surface, 0)} 0%, ${themeColorWithAlpha(surface, 0.9)} 45%, ${surface} 100%)`,
          }}
        />
      ) : null}
      <NativeSidebarTabBar
        key={tabBarKey}
        tabs={tabs}
        selectedTab={selectedNavigationTab(
          order,
          workspace.state.selectedTab,
          workspace.settingsOpen,
          hidden,
        )}
        tabLabels={tabLabels}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        showsCompose={onCompose !== undefined}
        composeLabel={gt`New chat`}
        compact={compact}
        onCompose={() => onCompose?.()}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
        style={{
          position: "absolute",
          bottom: 0,
          left: compact ? 8 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: compact ? 12 + (onCompose ? 0 : 64) : sidebarCompose && !onCompose ? 74 : 0,
          height: 128,
        }}
      />
    </View>
  );
}
