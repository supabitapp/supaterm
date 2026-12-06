import { render as renderUi } from "../../../test/render";
import "../../index.css";

import { type ReactNode } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerBannerStack, NoticeText } from "./ComposerBannerStack";

function noticeRow(width: string, children: ReactNode) {
  return (
    <div data-testid="row" className="flex items-center gap-1.5" style={{ width }}>
      <NoticeText detailsLabel="Show details" className="min-w-0 truncate">
        {children}
      </NoticeText>
    </div>
  );
}

it("leaves out the details button while a popover opened from the notice text is open", async () => {
  await using screen = await renderUi(
    // Offset from the viewport origin, where the popover's fixed focus guards sit.
    <div style={{ paddingLeft: "10rem" }}>
      {noticeRow(
        "20rem",
        <span>
          <Popover>
            <PopoverTrigger nativeButton={false} render={<span role="button" tabIndex={0} />}>
              Waiting on command
            </PopoverTrigger>
            <PopoverPopup>Output</PopoverPopup>
          </Popover>
        </span>,
      )}
    </div>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Waiting on command" }));
  await expect.element(screen.getByText("Output")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Show details" }))
    .not.toBeInTheDocument();
});

it.each([
  { variant: "warning", alert: true },
  { variant: "info", alert: false },
] as const)(
  "interrupts a screen reader only for a $variant notice that warns",
  async ({ variant, alert }) => {
    await using screen = await renderUi(
      <ComposerBannerStack items={[{ id: "notice", variant, icon: null, title: "Notice" }]} />,
    );
    await expect.element(screen.getByText("Notice", { exact: true })).toBeVisible();
    expect(screen.container.querySelector('[role="alert"]') !== null).toBe(alert);
  },
);
