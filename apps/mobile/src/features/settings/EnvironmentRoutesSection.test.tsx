import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionRoute,
  entryWithRoutes,
} from "@supaterm/client-runtime/connection";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    routes: [] as ReadonlyArray<unknown>,
    entry: (): unknown => undefined,
    removeRoute: async (_input: { readonly routeId: string }) => ({ _tag: "Success" }),
    alert: (
      _title: string,
      _message: string | undefined,
      _buttons: ReadonlyArray<{ readonly style?: string; readonly onPress?: () => void }>,
    ) => {},
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Children,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Children },
  ReduceMotion: { System: "system" },
  useAnimatedStyle: () => ({}),
  withTiming: (value: number) => value,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("@effect/atom-react", async () => {
  const { createContext } = await import("react");
  return {
    RegistryContext: createContext({ refresh: () => {} }),
    useAtomValue: (atom: unknown) => (typeof atom === "function" ? atom() : null),
  };
});
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: {
    catalogValueAtom: () => ({ entries: new Map([["environment-routes", mocks.entry()]]) }),
    reorderRoutes: "reorder",
    removeRoute: "remove",
  },
}));
vi.mock("../../state/session", () => ({
  environmentSession: {
    preparedConnectionValueAtom: () => () => Option.none(),
    sessionStateAtom: () => () => AsyncResult.success(null),
    relayRouteTransportAtom: () => () => undefined,
    routeLatencyAtoms: () => ({ latencyAtom: () => null, resultAtom: {} }),
  },
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationAtom: () => () => null },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (input: { readonly routeId: string }) =>
    command === "remove" ? mocks.removeRoute(input) : Promise.resolve({ _tag: "Success" }),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (...input: Parameters<typeof mocks.alert>) => mocks.alert(...input),
}));
vi.mock("../../components/ui/RowActions", () => ({
  RowAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/DisclosureChevron", () => ({ DisclosureChevron: () => null }));
vi.mock("../../components/ui/ListSection", () => ({ ListRowSeparator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/StatusPill", () => ({ StatusPill: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../lib/cn", () => ({ cn: () => "" }));
vi.mock("../connection/connectionTone", () => ({ connectionTone: () => ({}) }));
vi.mock("./components/SettingsDragHandle", () => ({
  SettingsDragHandle: () => <span data-drag-handle />,
}));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({ trailing, children }: { trailing?: ReactNode; children?: ReactNode }) => (
    <section>
      {trailing}
      {children}
    </section>
  ),
}));

import { EnvironmentRoutesSection } from "./EnvironmentRoutesSection";

const environmentId = EnvironmentId.make("environment-routes");

function route(name: string): ConnectionRoute {
  const connectionId = `bearer:${name}`;
  const httpBaseUrl = `http://${name}.example.test:4389/`;
  return {
    target: new BearerConnectionTarget({ environmentId, label: "Remote", connectionId }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId,
        label: "Remote",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}

const [first, second, third] = [route("first"), route("second"), route("third")] as const;
mocks.entry = () =>
  entryWithRoutes({ ...first, enabled: true }, mocks.routes as ReadonlyArray<ConnectionRoute>);

/** The section in edit mode over `routes`. `save` shows it again with other saved routes. */
async function editing(routes: ReadonlyArray<ConnectionRoute>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const save = (saved: ReadonlyArray<ConnectionRoute>) => {
    mocks.routes = saved;
    return act(async () =>
      root.render(
        <EnvironmentRoutesSection
          environmentId={environmentId}
          connected={false}
          onAddRoute={() => {}}
        />,
      ),
    );
  };
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((element) => element.textContent === name);
  await save(routes);
  await act(async () => button("Edit")!.click());
  return {
    container,
    save,
    state: () => ({
      toggle: button("Done") ? "Done" : button("Edit") ? "Edit" : null,
      dragHandles: container.querySelectorAll("[data-drag-handle]").length,
    }),
    unmount: () => act(async () => root.unmount()),
  };
}

it("leaves edit mode for good once the saved routes drop to one", async () => {
  const section = await editing([first, second, third]);
  expect(section.state()).toEqual({ toggle: "Done", dragHandles: 3 });
  await section.save([first]);
  expect(section.state()).toEqual({ toggle: null, dragHandles: 0 });
  await section.save([first, second]);
  expect(section.state()).toEqual({ toggle: "Edit", dragHandles: 0 });
  await section.unmount();
});

it("stays in edit mode when removing one of two routes fails", async () => {
  let confirm = () => {};
  mocks.alert = (_title, _message, buttons) => {
    confirm = buttons.find((button) => button.style === "destructive")!.onPress!;
  };
  mocks.removeRoute = async () => ({ _tag: "Failure" });
  const section = await editing([first, second]);
  await act(async () =>
    section.container.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.click(),
  );
  await act(async () => confirm());
  await section.save([first, second]);
  expect(section.state()).toEqual({ toggle: "Done", dragHandles: 2 });
  await section.unmount();
});
