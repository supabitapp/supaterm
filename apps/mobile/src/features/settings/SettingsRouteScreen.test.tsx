import { initializeGT } from "gt-react-native/testing";
import { act, createContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import de from "../../i18n/translations/de.json";

const { Children } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("react-native", () => ({ View: Children, Platform: { OS: "ios" } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigationState: () => null }));
vi.mock("../../components/ui/Pane", () => ({ usePaneRole: () => "main" }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../native/native-layout-metrics", () => ({ useNativeColumnLayoutMetrics: () => null }));
vi.mock("../../state/fleet", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return { fleetAvailableAtom: Atom.make(true) };
});
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnections: () => ({ savedConnectionsById: {} }),
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../layout/workspace/navigation-tab-order", () => ({
  navigationCustomizationAvailable: () => true,
  overflowNavigationTabs: () => [],
}));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  NAVIGATION_TAB_ICONS: {},
  WORKSPACE_TAB_LABELS: {},
  useNavigationTabOrder: () => [],
  useHiddenNavigationTabs: () => [],
}));
vi.mock("../layout/workspace/workspace-selection-store", () => ({
  currentWorkspaceSelections: () => ({}),
}));
vi.mock("../layout/workspace/workspace-tab-navigation", () => ({
  rememberedSettingsPage: () => null,
}));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => {},
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
  useWorkspaceTabsSelector: () => undefined,
}));
vi.mock("./components/SettingsRow", () => ({
  SettingsRow: ({ label }: { label: string }) => <li>{label}</li>,
}));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: Children,
  SettingsSidebarContext: createContext(null),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [],
    projectGroups: [],
    selectedProjectKey: null,
  }),
}));

import { WorkspaceSettingsList } from "./SettingsRouteScreen";

it("lists its pages in the language the shipped catalog translates them to", async () => {
  initializeGT({ defaultLocale: "en", locale: "de", translations: { de } });
  using _english = { [Symbol.dispose]: () => initializeGT({ defaultLocale: "en" }) };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<WorkspaceSettingsList />));
  expect(Array.from(container.querySelectorAll("li"), (row) => row.textContent)).toEqual([
    "Umgebungen",
    "Freigabe & Zugriff",
    "Mitteilungen",
    "Allgemein",
    "Darstellung",
    "Thread-Zeilen",
    "Chat",
    "Tableiste",
    "Tastatur",
    "Spracheingabe",
    "Anbieter",
    "Threads",
    "Geplante Aufgaben",
    "Werkzeuge",
    "Projekte",
    "Versionskontrolle & Issues",
    "Worktrees",
    "Diffs",
    "Wartung",
    "Info",
    "Archiv",
  ]);
  await act(async () => root.unmount());
});
