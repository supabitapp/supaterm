import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { HomeWidgetCard } from "./HomeWidgetCard";

function Card({ row }: { readonly row: string }) {
  return (
    <div style={{ height: 150 }}>
      <HomeWidgetCard.Root>
        <HomeWidgetCard.Body>
          <button type="button">{row}</button>
        </HomeWidgetCard.Body>
      </HomeWidgetCard.Root>
    </div>
  );
}

it("mounts a body only near the visible part of the scroller, and keeps one that holds focus", async () => {
  await using screen = await render(
    <div data-home-scroller="" data-testid="scroller" style={{ height: 300, overflowY: "auto" }}>
      <Card row="first" />
      <div style={{ height: 2000 }} />
      <Card row="last" />
    </div>,
  );
  const scroller = screen.getByTestId("scroller").element();
  const first = screen.getByRole("button", { name: "first" });
  const last = screen.getByRole("button", { name: "last" });

  await expect.element(first).toBeInTheDocument();
  await expect.element(last).not.toBeInTheDocument();

  scroller.scrollTop = scroller.scrollHeight;
  await expect.element(last).toBeInTheDocument();
  await expect.element(first).not.toBeInTheDocument();

  (last.element() as HTMLElement).focus();
  scroller.scrollTop = 0;
  // The first body mounting shows the scroll was observed, so the last one was kept, not missed.
  await expect.element(first).toBeInTheDocument();
  await expect.element(last).toHaveFocus();
});
