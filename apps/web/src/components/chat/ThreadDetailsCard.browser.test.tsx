import "~/index.css";
import { StrictMode, type ComponentProps } from "react";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import { setThreadDetailsOpen } from "../../threadDetailsOpen";
import { PopoverCreateHandle } from "../ui/popover";
import { ChatCanvasContext } from "./ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chatCanvasLayout";
import { ThreadDetailsCard } from "./ThreadDetailsCard";
import { ThreadDetailsPresence } from "./ThreadDetailsMotion";

vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: () => ({ data: null, error: null }) as never,
}));

const threadA: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread-a"),
};
const threadB: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread-b"),
};
const container = { width: 1200, height: 800 };
const placement = { x: 924, y: 12, right: 12, width: 264, height: 400 } as const;

function setup() {
  useRightPanelStore.setState({ threadPanelPopoverOpenByThreadKey: {} });
  setThreadDetailsOpen(true);
  const anchor = document.createElement("div");
  document.body.append(anchor);
  return {
    anchor: { current: anchor },
    handle: PopoverCreateHandle(),
    [Symbol.dispose]: () => anchor.remove(),
  };
}

function Card({
  threadRef,
  inline,
  fixture,
  height = placement.height,
  children,
  rows = 1,
  automationRows = 0,
  serverOverflowRows = 0,
  issueListRows = 0,
}: {
  threadRef: ScopedThreadRef;
  inline: boolean;
  fixture: ReturnType<typeof setup>;
  height?: number;
  children?: ComponentProps<typeof ThreadDetailsCard>["children"];
  /** Rows of 100px shown at full density. Compact always takes 50px. */
  rows?: number;
  /** Rows of 100px in an automations list shown at full density. */
  automationRows?: number;
  /** Rows of 100px that expanded server lists add, which density ignores. */
  serverOverflowRows?: number;
  /** Rows of 100px that expanded linked issues add, which density ignores. */
  issueListRows?: number;
}) {
  return (
    // The web root renders in StrictMode, which re-runs ref callbacks on every mount.
    <StrictMode>
      <ChatCanvasContext
        value={{
          container,
          lane: { padding: 48, minChatWidth: 640 },
          layout: resolveChatCanvasLayout({ container, preview: null }),
          previewKey: null,
          measureDetailsCard: () => {},
          detailsPopoverSideOffset: 0,
          preferredDetailsCard: placement,
          detailsCardPlacement: inline ? { ...placement, height } : null,
        }}
      >
        <ThreadDetailsCard
          threadRef={threadRef}
          anchor={fixture.anchor}
          handle={fixture.handle}
          contentKey={String(rows)}
        >
          {children ??
            ((density) => (
              <>
                <p style={{ height: density === "full" ? rows * 100 : 50 }}>
                  Details for {threadRef.threadId}
                </p>
                <button type="button" aria-roledescription="sortable" aria-pressed="false">
                  Grip
                </button>
                {density === "full" && automationRows > 0 ? (
                  <section data-thread-automations-panel style={{ height: automationRows * 100 }} />
                ) : null}
                {density === "full" && serverOverflowRows > 0 ? (
                  <div
                    data-thread-details-server-overflow
                    style={{ height: serverOverflowRows * 100 }}
                  />
                ) : null}
                {issueListRows > 0 ? (
                  <div data-thread-details-issue-list style={{ height: issueListRows * 100 }} />
                ) : null}
              </>
            ))}
        </ThreadDetailsCard>
      </ChatCanvasContext>
    </StrictMode>
  );
}

it("reopens after a normal close", async () => {
  using fixture = setup();
  await using _screen = await render(<Card threadRef={threadB} inline={false} fixture={fixture} />);
  const setOpen = (open: boolean) =>
    act(() => useRightPanelStore.getState().setThreadPanelPopoverOpen(threadB, open));
  await setOpen(true);
  await expect.element(page.getByText("Details for thread-b")).toBeVisible();
  await setOpen(false);
  await expect.element(page.getByText("Details for thread-b")).not.toBeInTheDocument();
  await setOpen(true);
  await expect.element(page.getByText("Details for thread-b")).toBeVisible();
});

it("keeps details hidden in every thread once hidden in one", async () => {
  using fixture = setup();
  await using screen = await render(<Card threadRef={threadB} inline fixture={fixture} />);
  await expect.element(page.getByText("Details for thread-b")).toBeVisible();

  await act(() => setThreadDetailsOpen(false));
  await expect.element(page.getByText("Details for thread-b")).not.toBeInTheDocument();
  await screen.rerender(<Card threadRef={threadA} inline fixture={fixture} />);
  await expect.element(page.getByText("Details for thread-a")).not.toBeInTheDocument();

  await act(() => setThreadDetailsOpen(true));
  await expect.element(page.getByText("Details for thread-a")).toBeVisible();
});

it("keeps repositories in compact mode when the server block is still exiting", async () => {
  using fixture = setup();
  const card = (height: number) => (
    <Card inline threadRef={threadA} fixture={fixture} height={height}>
      {(density) => (
        <>
          <div style={{ height: 220 }} />
          <ThreadDetailsPresence>
            {density === "full" ? <div style={{ height: 60 }}>Dev server</div> : null}
          </ThreadDetailsPresence>
          {density !== "essential" ? <div style={{ height: 32 }}>Pinned repository</div> : null}
        </>
      )}
    </Card>
  );
  await using screen = await render(card(360));
  await expect.element(page.getByText("Dev server")).toBeVisible();
  await screen.rerender(card(300));
  await expect.element(page.getByText("Dev server")).not.toBeInTheDocument();
  await expect.element(page.getByText("Pinned repository")).toBeVisible();
});
