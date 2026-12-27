import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

const bridge = vi.hoisted(() => ({ ios: undefined as StackHeaderConfigProps["ios"] }));

vi.mock("react-native", () => ({ StyleSheet: { flatten: (style: unknown) => style } }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: () => false,
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeLayoutMetrics: () => null,
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    HeaderConfig: ({ ios }: StackHeaderConfigProps) => {
      bridge.ios = ios;
      return null;
    },
  },
}));

vi.mock("@react-navigation/native", () => ({ useRoute: () => ({ key: "thread" }) }));
vi.mock("./StackHeader", () => ({
  useScreenOptionsWriter: () => undefined,
  NativeStackScreenOptions: ({ options }: { options: ScreenOptions }) => (
    <V5StackHeader canGoBack={false} options={options} />
  ),
}));

import type { ScreenOptions } from "./StackHeader";
import { NativeHeaderToolbar } from "./NativeHeaderToolbar";
import { V5StackHeader } from "./V5StackHeader.ios";

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("keeps an open snooze menu's native selection tied to the same preset after reordering", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const picked = vi.fn();
  const render = (presets: string[]) => {
    act(() =>
      root.render(
        <NativeHeaderToolbar placement="right">
          <NativeHeaderToolbar.Menu title="Snooze until">
            {presets.map((preset) => (
              <NativeHeaderToolbar.MenuAction key={preset} onPress={() => picked(preset)}>
                {preset}
              </NativeHeaderToolbar.MenuAction>
            ))}
          </NativeHeaderToolbar.Menu>
        </NativeHeaderToolbar>,
      ),
    );
    const button = bridge.ios?.trailingItems?.[0];
    if (button?.type !== "item" || !button.menu) throw new Error("Expected the snooze menu");
    return button.menu.children;
  };
  try {
    const shown = render(["after:60", "today:18"]);
    const current = render(["today:18", "after:60"]);
    const selection = current.find((item) => item.id === shown[0]?.id);
    if (selection?.type !== "menuItem") throw new Error("Expected the selected preset");
    selection.onPress?.();
    expect(picked).toHaveBeenCalledWith("after:60");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
