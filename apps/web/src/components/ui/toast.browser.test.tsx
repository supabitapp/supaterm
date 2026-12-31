import "~/index.css";
import { animationsSettled } from "~/lib/motion";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AnchoredToastProvider, ToastProvider, toastManager } from "./toast";

describe("toastManager", () => {
  it("shows a toast added before any provider mounted", async () => {
    toastManager.add({ type: "info", title: "Raised before the first render" });

    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);

    await expect.element(page.getByText("Raised before the first render")).toBeVisible();
  });

  it("keeps overflow notifications reachable below thread details", async () => {
    await using screen = await render(
      <ToastProvider timeout={0}>
        <aside className="fixed right-4 bottom-12 h-[190px] w-48 [anchor-name:--notification-space]" />
      </ToastProvider>,
    );
    for (let index = 1; index <= 6; index++) {
      toastManager.add({ type: "info", title: `Notification ${index}` });
    }
    const viewport = document.querySelector<HTMLElement>("[data-slot=toast-viewport]")!;
    await expect.element(viewport).toHaveAttribute("data-position", "bottom-right");
    await expect.element(page.getByText("+3")).toBeVisible();
    await page.getByText("Notification 6").hover();
    await expect.element(viewport).toHaveAttribute("data-expanded");
    await expect.element(page.getByText("Notification 1")).toBeVisible();
    await animationsSettled(viewport, { subtree: true });
    expect(viewport.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      screen.container.querySelector("aside")!.getBoundingClientRect().top,
    );
    expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
    viewport.scrollTop = -viewport.scrollHeight;
    expect(viewport.scrollTop).toBeLessThan(0);
  });

  it("clamps a long error description unless the toast asks for all of it", async () => {
    const clamped = "Clamped: the peer said no. ".repeat(8);
    const whole = "Whole: the peer said no. ".repeat(8);
    toastManager.add({ type: "error", title: "Clamped error", description: clamped });
    toastManager.add({
      type: "error",
      title: "Whole error",
      description: whole,
      data: { fullDescription: true },
    });

    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);

    await expect.element(page.getByText(clamped.trim())).toHaveClass("line-clamp-4");
    await expect.element(page.getByText(whole.trim())).not.toHaveClass("line-clamp-4");
  });

  it("keeps the empty anchored toast viewport out of the accessibility tree", async () => {
    await using _screen = await render(<AnchoredToastProvider>{null}</AnchoredToastProvider>);

    const anchoredViewport = document.querySelector("[data-slot=toast-viewport-anchored]");
    expect(anchoredViewport).toHaveAttribute("aria-live", "polite");
    expect(anchoredViewport).not.toHaveAttribute("tabindex");
    expect(anchoredViewport).toHaveProperty("onclick", null);
    expect(document.querySelector("[data-slot=toast-portal-anchored]")).toHaveAttribute(
      "role",
      "none",
    );
  });
});
