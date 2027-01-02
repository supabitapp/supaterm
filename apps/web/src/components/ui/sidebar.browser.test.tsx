import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render, stubGlobal } from "../../../test/render";
import { SharedTooltipProvider, SharedTooltipTrigger } from "./shared-tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarInsetPanel,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "./sidebar";

function SidebarLayoutProbe() {
  return <p>{useSidebar().isMobile ? "Narrow layout" : "Wide layout"}</p>;
}

it("restores collapsed and expanded desktop state after remounting", async () => {
  await page.viewport(1280, 800);
  const storageKey = "sidebar_persistence_test";
  localStorage.removeItem(storageKey);
  const layout = () => (
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>
  );
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  }
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
  }
  await using screen = await render(layout(), { router: false /* no routes involved */ });
  await expect
    .element(screen.getByRole("button", { name: "Toggle Sidebar" }))
    .toHaveAttribute("aria-pressed", "true");
  localStorage.removeItem(storageKey);
});

it("does not reopen the narrow sidebar after the window was widened", async () => {
  await page.viewport(504, 892);
  await using screen = await render(
    <SidebarProvider>
      <SidebarTrigger />
      <SidebarLayoutProbe />
    </SidebarProvider>,
    { router: false /* no routes involved */ },
  );
  const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
  await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(trigger);
  await expect.element(trigger).toHaveAttribute("aria-pressed", "true");

  await page.viewport(1440, 900);
  await expect.element(screen.getByText("Wide layout")).toBeVisible();
  await page.viewport(504, 892);
  await expect.element(screen.getByText("Narrow layout")).toBeVisible();
  await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
});

function CollapseFromInside() {
  const { setOpen } = useSidebar();
  return (
    <button type="button" onClick={() => setOpen(false)}>
      Collapse
    </button>
  );
}

function Harness() {
  return (
    <SidebarProvider defaultOpen>
      <Sidebar>
        <CollapseFromInside />
      </Sidebar>
      <SidebarTrigger />
    </SidebarProvider>
  );
}

describe("Sidebar", () => {
  it("toggles from the trigger and reopens without inert", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(<Harness />, { router: false /* no routes involved */ });
    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    const trigger = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]')!;

    await userEvent.click(trigger);
    await vi.waitFor(() => expect(sidebar.inert).toBe(true));
    await userEvent.click(trigger);
    await vi.waitFor(() => expect(sidebar.inert).toBe(false));
  });

  it("ticks the haptic when a drag snaps the sidebar closed or open, not when it toggles", async () => {
    await page.viewport(1280, 800);
    const performAlignmentHaptic = vi.fn();
    using _desktop = stubGlobal("desktopBridge", { performAlignmentHaptic });
    await using screen = await render(
      <SidebarProvider defaultOpen style={{ height: 600 }}>
        <Sidebar resizable={{}} />
        <SidebarInsetPanel>
          <SidebarTrigger />
        </SidebarInsetPanel>
      </SidebarProvider>,
      { router: false /* no routes involved */ },
    );
    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    const trigger = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]')!;
    const handle = screen.container.querySelector<HTMLElement>('[data-slot="resizable-handle"]')!;
    const { x, y } = handle.getBoundingClientRect();
    const pointer = (type: string, clientX: number) =>
      (type === "pointerdown" ? handle : document).dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          buttons: type === "pointerup" ? 0 : 1,
          clientX,
          clientY: y + 100,
          pointerId: 1,
          pointerType: "mouse",
        }),
      );

    pointer("pointerdown", x);
    await vi.waitFor(() => expect(handle.dataset.separator).toBe("active"));
    pointer("pointermove", 10);
    await vi.waitFor(() => expect(performAlignmentHaptic).toHaveBeenCalledTimes(1));
    pointer("pointermove", x);
    await vi.waitFor(() => expect(performAlignmentHaptic).toHaveBeenCalledTimes(2));
    pointer("pointerup", x);

    await userEvent.click(trigger);
    await vi.waitFor(() => expect(sidebar.inert).toBe(true));
    await userEvent.click(trigger);
    await vi.waitFor(() => expect(sidebar.inert).toBe(false));
    expect(performAlignmentHaptic).toHaveBeenCalledTimes(2);
  });

  it("resets the width on a double-click, but not on one that ended a drag", async () => {
    await page.viewport(1280, 800);
    await using screen = await render(
      <SidebarProvider defaultOpen data-panel-animations="false" style={{ height: 600 }}>
        <Sidebar resizable={{ defaultWidth: 256, minWidth: 208 }} />
        <SidebarInsetPanel>
          <SidebarTrigger />
        </SidebarInsetPanel>
      </SidebarProvider>,
      { router: false /* no routes involved */ },
    );
    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar"]')!;
    const handle = screen.container.querySelector<HTMLElement>('[data-slot="resizable-handle"]')!;
    const pointer = (type: string, clientX: number) =>
      handle.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          buttons: type === "pointerup" ? 0 : 1,
          clientX,
          clientY: handle.getBoundingClientRect().y + 100,
          pointerId: 1,
          pointerType: "mouse",
        }),
      );
    const doubleClick = () => handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const { x } = handle.getBoundingClientRect();
    const initialWidth = sidebar.clientWidth;

    pointer("pointerdown", x);
    await vi.waitFor(() => expect(handle.dataset.separator).toBe("active"));
    pointer("pointermove", x + 60);
    await vi.waitFor(() => expect(sidebar.clientWidth).toBeGreaterThan(initialWidth + 50));
    const dragged = sidebar.clientWidth;
    pointer("pointerup", x + 60);
    doubleClick();
    await vi.waitFor(() => expect(handle.dataset.separator).not.toBe("active"));
    expect(sidebar.clientWidth).toBe(dragged);

    pointer("pointerdown", x + 60);
    pointer("pointerup", x + 60);
    doubleClick();
    await vi.waitFor(() => expect(sidebar.clientWidth).toBe(initialWidth));
  });
});

it("closes a sidebar row's tooltip as soon as the sidebar scrolls", async () => {
  await using screen = await render(
    <SharedTooltipProvider>
      <div className="flex h-48 w-64 flex-col">
        <SidebarContent>
          <SharedTooltipTrigger label="Thread details" render={<button type="button" />}>
            Thread
          </SharedTooltipTrigger>
          <div className="h-96 shrink-0" />
        </SidebarContent>
      </div>
    </SharedTooltipProvider>,
    { router: false /* no routes involved */ },
  );
  const row = screen.getByRole("button", { name: "Thread" });
  await userEvent.hover(row);
  await expect.element(page.getByText("Thread details")).toBeVisible();

  // One pixel keeps the pointer over the row, so only the scroll can close it.
  const viewport = row.element().closest('[data-slot="scroll-area-viewport"]')!;
  viewport.scrollTop = 1;
  await vi.waitFor(() => expect(viewport.scrollTop).toBe(1));
  await expect.element(page.getByText("Thread details")).not.toBeInTheDocument();
});
