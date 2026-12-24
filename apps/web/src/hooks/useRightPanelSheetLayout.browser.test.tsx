import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import {
  readRightPanelSheetShown,
  useRightPanelSheetLayout,
  useRightPanelVisibility,
} from "./useRightPanelSheetLayout";

function Layout() {
  return <output>{useRightPanelSheetLayout() ? "sheet" : "inline"}</output>;
}

it("keeps the sheet layout while an element is fullscreen and the viewport grows", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(900, 700);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  let fullscreenElement: Element | null = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreenElement,
  });
  using _fullscreen = {
    [Symbol.dispose]: () => {
      Reflect.deleteProperty(document, "fullscreenElement");
    },
  };
  await using screen = await render(<Layout />);
  const output = screen.getByRole("status");
  await expect.element(output).toHaveTextContent("sheet");

  await act(() => {
    fullscreenElement = document.body;
    document.dispatchEvent(new Event("fullscreenchange"));
  });
  const query = window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const queryChanged = new Promise((resolve) =>
    query.addEventListener("change", resolve, { once: true }),
  );
  await page.viewport(1400, 900);
  await act(() => queryChanged);
  expect(output.element().textContent).toBe("sheet");

  await act(() => {
    fullscreenElement = null;
    document.dispatchEvent(new Event("fullscreenchange"));
  });
  await expect.element(output).toHaveTextContent("inline");
});

it("reports a narrow split's stored panel as hidden until the user opens it", async () => {
  const threadRef = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("split-thread"));
  function SplitChat() {
    const panel = useRightPanelStore((state) =>
      selectThreadRightPanelState(state.byThreadKey, threadRef),
    );
    const visible = useRightPanelVisibility(panel, scopedThreadKey(threadRef), true, true);
    return <output>{visible ? "shown" : "hidden"}</output>;
  }
  useRightPanelStore.getState().open(threadRef, "diff");
  await using screen = await render(<SplitChat />);
  await expect.element(screen.getByRole("status")).toHaveTextContent("hidden");
  expect(readRightPanelSheetShown(threadRef)).toBe(false);

  await act(() => useRightPanelStore.getState().open(threadRef, "files"));
  await expect.element(screen.getByRole("status")).toHaveTextContent("shown");
  expect(readRightPanelSheetShown(threadRef)).toBe(true);
});
