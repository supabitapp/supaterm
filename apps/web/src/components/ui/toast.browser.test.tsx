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

  it("stacks notifications at the top center and keeps older ones reachable", async () => {
    await using _screen = await render(<ToastProvider timeout={0}>{null}</ToastProvider>);
    for (let index = 1; index <= 12; index++) {
      toastManager.add({ type: "info", title: `Notification ${index}` });
    }
    const viewport = document.querySelector<HTMLElement>("[data-slot=toast-viewport]")!;
    await expect.element(page.getByText("+9")).toBeVisible();
    await animationsSettled(viewport, { subtree: true });
    const front = page.getByRole("dialog", { name: "Notification 12" });
    const bounds = front.element().getBoundingClientRect();
    expect((bounds.left + bounds.right) / 2).toBeCloseTo(window.innerWidth / 2, 0);
    expect(bounds.top).toBeLessThan(window.innerHeight / 4);
    await page.getByText("Notification 12").hover();
    await expect.element(viewport).toHaveAttribute("data-expanded");
    await animationsSettled(viewport, { subtree: true });
    expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
    viewport.scrollTop = viewport.scrollHeight;
    expect(viewport.scrollTop).toBeGreaterThan(0);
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
