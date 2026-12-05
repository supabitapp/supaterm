import "~/index.css";

import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { RightPanelSheet } from "../components/RightPanelSheet";
import { BrowserSurfaceSlot } from "./BrowserSurfaceSlot";
import { browserSurfaceElementId, useBrowserSurfaceStore } from "./browserSurfaceStore";

it("presents a webview in the right panel sheet above the sheet, and its overlays above the webview", async () => {
  const onFind = vi.fn();
  const onClose = vi.fn();
  await using _screen = await render(
    <RightPanelSheet open animationDurationMs={0} onClose={onClose}>
      <BrowserSurfaceSlot tabId="sheet-tab" visible className="h-40 w-40">
        <button type="button" className="pointer-events-auto" onClick={onFind}>
          Find in page
        </button>
      </BrowserSurfaceSlot>
    </RightPanelSheet>,
  );
  const sheet = document.querySelector('[data-slot="sheet-viewport"]');
  const sheetZIndex = Number(getComputedStyle(sheet!).zIndex);
  const webviewZIndex = useBrowserSurfaceStore.getState().byTabId["sheet-tab"]?.zIndex ?? 0;

  expect(sheetZIndex).toBe(46);
  expect(webviewZIndex).toBeGreaterThan(sheetZIndex);
  // The sheet aria-hides the webview's fixed layer, so the slot must own it for screen readers.
  expect(sheet!.querySelector("[data-browser-surface-slot]")?.getAttribute("aria-owns")).toBe(
    browserSurfaceElementId("sheet-tab"),
  );

  const find = page.getByRole("button", { name: "Find in page" });
  await expect.element(find).toBeVisible();
  const layer = find.element().closest<HTMLElement>("[data-browser-surface-overlay]");
  expect(Number(layer && getComputedStyle(layer).zIndex)).toBeGreaterThan(webviewZIndex);

  await find.click();
  expect(onFind).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

it("keeps overlays in place for an inline slot", async () => {
  await using _screen = await render(
    <div data-testid="panel">
      <BrowserSurfaceSlot tabId="inline-tab" visible className="h-40 w-40">
        <button type="button">Find in page</button>
      </BrowserSurfaceSlot>
    </div>,
  );
  const find = page.getByRole("button", { name: "Find in page" });
  await expect.element(find).toBeVisible();
  expect(find.element().closest('[data-testid="panel"]')).not.toBeNull();
  expect(useBrowserSurfaceStore.getState().byTabId["inline-tab"]?.zIndex).toBe(30);
  expect(document.querySelector("[data-browser-surface-slot]")?.hasAttribute("aria-owns")).toBe(
    false,
  );
});

// Stands in for the desktop page: a fixed layer at the app root, where the presented rect says.
function PageLayer(props: { tabId: string }) {
  const surface = useBrowserSurfaceStore((state) => state.byTabId[props.tabId]);
  if (!surface?.rect) return null;
  const { x, y, width, height } = surface.rect;
  return createPortal(
    <div
      data-testid="page"
      className="fixed bg-white"
      style={{ left: x, top: y, width, height, zIndex: surface.zIndex }}
    />,
    document.body,
  );
}

it("lands a split pane sheet's overlays on its page and above it", async () => {
  const onFind = vi.fn();
  const onClose = vi.fn();
  function SplitPane() {
    const [pane, setPane] = useState<HTMLDivElement | null>(null);
    return (
      <div className="flex h-96">
        <div className="w-24 shrink-0" />
        {/* A split pane contains its fixed descendants, the right panel sheet among them. */}
        <div ref={setPane} className="relative w-72 shrink-0" style={{ contain: "layout" }}>
          {pane ? (
            <RightPanelSheet open animationDurationMs={0} onClose={onClose} container={pane}>
              <BrowserSurfaceSlot tabId="split-tab" visible className="h-40 w-40">
                <button
                  type="button"
                  className="pointer-events-auto absolute inset-0"
                  onClick={onFind}
                >
                  Find in page
                </button>
              </BrowserSurfaceSlot>
            </RightPanelSheet>
          ) : null}
        </div>
      </div>
    );
  }
  await using _screen = await render(
    <>
      <SplitPane />
      <PageLayer tabId="split-tab" />
    </>,
  );
  const find = page.getByRole("button", { name: "Find in page" });
  await expect.element(find).toBeVisible();
  await expect.element(page.getByTestId("page")).toBeInTheDocument();
  const box = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height].map(Math.round);
  };
  const slot = document.querySelector('[data-browser-surface-slot="split-tab"]')!;
  expect(box(find.element().closest("[data-browser-surface-overlay]")!)).toEqual(box(slot));

  const [x, y, width, height] = box(slot);
  expect(document.elementFromPoint(x! + width! / 2, y! + height! / 2)).toBe(find.element());
  await find.click();
  expect(onFind).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});
