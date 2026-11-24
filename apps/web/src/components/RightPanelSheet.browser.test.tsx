import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { BrowserSurfaceSlot } from "../browser/BrowserSurfaceSlot";
import { useBrowserSurfaceStore } from "../browser/browserSurfaceStore";
import { resolveHostedBrowserWebviewWrapperStyle } from "../browser/hostedBrowserWebviewStyle";
import { RightPanelSheet } from "./RightPanelSheet";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";

it("names the open right-panel dialog", async () => {
  await using _screen = await render(
    <RightPanelSheet open animationDurationMs={0} onClose={() => {}}>
      <div>Panel content</div>
    </RightPanelSheet>,
  );
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog).not.toHaveAccessibleName("");
});

function HostedPage(props: { readonly tabId: string }) {
  const presentation = useBrowserSurfaceStore((state) => state.byTabId[props.tabId]);
  if (presentation?.visible !== true || presentation.rect === null) return null;
  return (
    <div
      data-testid="hosted-page"
      className="fixed"
      style={resolveHostedBrowserWebviewWrapperStyle({
        active: true,
        renderingActive: true,
        rect: presentation.rect,
        zIndex: presentation.zIndex,
        hiddenSize: presentation.rect,
      })}
    />
  );
}

it("shows a desktop page above the sheet that holds it in the default 1100 px window", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1100, 780);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using _screen = await render(
    <>
      <RightPanelSheet open animationDurationMs={0} onClose={() => {}}>
        <BrowserSurfaceSlot tabId="sheet-page" visible className="h-64 w-full" />
      </RightPanelSheet>
      <HostedPage tabId="sheet-page" />
    </>,
  );

  const hostedPage = page.getByTestId("hosted-page");
  await expect.element(hostedPage).toBeVisible();
  const box = hostedPage.element().getBoundingClientRect();
  expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(
    hostedPage.element(),
  );
});

it("stays open when a held Esc repeats after closing a nested menu", async () => {
  const onClose = vi.fn();
  await using _screen = await render(
    <RightPanelSheet open animationDurationMs={0} onClose={onClose}>
      <Menu>
        <MenuTrigger>Add panel surface</MenuTrigger>
        <MenuPopup>
          <MenuItem>Terminal</MenuItem>
        </MenuPopup>
      </Menu>
    </RightPanelSheet>,
  );
  const trigger = page.getByRole("button", { name: "Add panel surface" });
  await expect.element(trigger).toBeVisible();

  (trigger.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("menu")).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();

  await act(() =>
    trigger.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(onClose).not.toHaveBeenCalled();

  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
});
