import { PreviewPanelGroup, PreviewPanelInline, PreviewPanelSibling } from "./PreviewPanelLayout";
import type { CSSProperties, ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import stylesheet from "~/index.css?inline";
import { act, render, type Screen } from "../../../test/render";
import { PreviewPanelShell } from "./PreviewPanelShell";

function Workspace(props: { open: boolean; present?: boolean; children?: ReactNode }) {
  return (
    <div>
      <div data-workspace-area="composer">
        <input aria-label="Message New thread" />
      </div>
      <button type="button" aria-label="Toggle right panel" data-right-panel-toggle />
      {(props.present ?? true) ? (
        <PreviewPanelShell mode="inline" open={props.open}>
          {props.children ?? <div role="region" aria-label="Open a surface" tabIndex={-1} />}
        </PreviewPanelShell>
      ) : null}
    </div>
  );
}

// Mirrors rightPanel.toggle from the composer: the panel opens and the shortcut focuses its content.
async function openPanelFromComposer(screen: Screen) {
  await userEvent.click(screen.getByRole("textbox", { name: "Message New thread" }));
  await screen.rerender(<Workspace open />);
  await act(() => screen.getByRole("region", { name: "Open a surface" }).element().focus());
}

describe("PreviewPanelShell focus", () => {
  it("returns focus to the composer when a panel opened from it collapses", async () => {
    await using screen = await render(<Workspace open={false} />);
    await openPanelFromComposer(screen);

    await screen.rerender(<Workspace open={false} />);

    await expect.element(screen.getByRole("textbox", { name: "Message New thread" })).toHaveFocus();
  });

  it("returns focus to the composer when a panel opened from it unmounts", async () => {
    await using screen = await render(<Workspace open={false} />);
    await openPanelFromComposer(screen);

    await screen.rerender(<Workspace open={false} present={false} />);

    await expect.element(screen.getByRole("textbox", { name: "Message New thread" })).toHaveFocus();
  });
});

describe("resizable panel width", () => {
  it("keeps the dragged width off descendants until the panel toggles", async () => {
    const styles = document.createElement("style");
    styles.textContent = stylesheet;
    document.head.append(styles);
    using _styles = { [Symbol.dispose]: () => styles.remove() };
    await using screen = await render(
      <div data-panel="" style={{ "--resizable-panel-width": "400px" } as CSSProperties}>
        <div>
          <div role="region" aria-label="Panel content" />
        </div>
      </div>,
    );
    const content = screen.getByRole("region", { name: "Panel content" }).element();
    expect(getComputedStyle(content).getPropertyValue("--resizable-panel-width")).toBe("0px");

    content.parentElement!.parentElement!.setAttribute("data-panel-toggling", "");
    expect(getComputedStyle(content).minWidth).toBe("400px");
  });

  it("clamps panel width to the row container without a synchronous clientWidth read on mount", async () => {
    const storageKey = "test:preview-panel-clamp-width";
    const styles = document.createElement("style");
    styles.textContent = stylesheet;
    document.head.append(styles);
    const clientWidthSpy = vi.spyOn(Element.prototype, "clientWidth", "get");
    const panel = (rowWidth: number) => (
      <div style={{ width: rowWidth }}>
        <PreviewPanelGroup maximized={false} style={{ height: 320 }}>
          <PreviewPanelSibling>
            <div>Chat</div>
          </PreviewPanelSibling>
          <PreviewPanelInline
            defaultWidth={600}
            widthStorageKey={storageKey}
            open
            onCollapse={() => undefined}
          >
            <div role="region" aria-label="Clamped panel" />
          </PreviewPanelInline>
        </PreviewPanelGroup>
      </div>
    );
    try {
      vi.stubGlobal("innerWidth", 1280);
      await using screen = await render(panel(800));
      const host = screen.container.querySelector<HTMLElement>("[data-preview-panel-inline]")!;

      // 800 - 360 (sibling column min width) = 440px cap delivered by ResizeObserver.
      await vi.waitFor(() => {
        expect(host.getBoundingClientRect().width).toBe(440);
      });
      expect(clientWidthSpy).not.toHaveBeenCalled();

      await screen.rerender(panel(760));
      await vi.waitFor(() => {
        expect(host.getBoundingClientRect().width).toBe(400);
      });
    } finally {
      vi.unstubAllGlobals();
      clientWidthSpy.mockRestore();
      styles.remove();
      localStorage.removeItem(storageKey);
    }
  });
});
