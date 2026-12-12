import { getTerminalLabel } from "@supaterm/shared/terminalLabels";
import { describe, expect, it } from "vite-plus/test";
import type { RightPanelSurface } from "../rightPanelStore";

import { confirmDialogsFor } from "../confirmDialog";
import {
  agentControlledBrowserCloseConfirmation,
  confirmRightPanelSurfacesClose,
} from "./rightPanelCloseConfirm";

describe("agent browser close confirmation", () => {
  const surfaces = [
    { id: "browser:one", kind: "preview", resourceId: "tab-1" },
    { id: "browser:two", kind: "preview", resourceId: "tab-2" },
    { id: "diff", kind: "diff" },
  ] satisfies RightPanelSurface[];

  it("only warns for browsers under active agent control", () => {
    expect(
      agentControlledBrowserCloseConfirmation(surfaces, {
        "tab-1": { controller: "none" },
        "tab-2": { controller: "human" },
      }),
    ).toBeNull();

    expect(
      agentControlledBrowserCloseConfirmation([surfaces[0]!], {
        "tab-1": { controller: "agent" },
      }),
    ).toBe(
      [
        "Close browser while the agent is using it?",
        "The agent is actively controlling this browser. Closing it may interrupt the current browser action.",
      ].join("\n"),
    );
  });

  it("counts every agent-controlled browser in a bulk close", () => {
    expect(
      agentControlledBrowserCloseConfirmation(surfaces, {
        "tab-1": { controller: "agent" },
        "tab-2": { controller: "agent" },
      }),
    ).toContain("Close 2 browsers");
  });
});

describe("right panel bulk close confirmation", () => {
  const surfaces = [
    {
      id: "terminal:term-1",
      kind: "terminal",
      resourceId: "term-1",
      terminalIds: ["term-1", "term-2"],
      activeTerminalId: "term-1",
    },
    {
      id: "terminal:term-3",
      kind: "terminal",
      resourceId: "term-3",
      terminalIds: ["term-3"],
      activeTerminalId: "term-3",
    },
    { id: "browser:one", kind: "preview", resourceId: "tab-1" },
    { id: "diff", kind: "diff" },
  ] satisfies RightPanelSurface[];

  const terminalCloseTarget = (runningTerminalIds: readonly string[]) => (terminalId: string) => ({
    label: getTerminalLabel(terminalId),
    hasRunningSubprocess: runningTerminalIds.includes(terminalId),
  });

  async function closeSurfaces(running: string[], browser?: "accept" | "decline") {
    const view = {} as Window;
    const queue = confirmDialogsFor(view);
    const messages: string[] = [];
    const unsubscribe = queue.subscribe(() => {
      const dialog = queue.read();
      if (dialog.status === "confirming") {
        messages.push(dialog.message);
        queue.respond(dialog, browser === "accept" && messages.length === 1);
      } else if (dialog.status === "closing") {
        queue.completeClose(dialog);
      }
    });
    const confirmed = await confirmRightPanelSurfacesClose(surfaces, {
      view,
      desktopByTabId: browser ? { "tab-1": { controller: "agent" } } : {},
      terminalCloseTarget: terminalCloseTarget(running),
    });
    unsubscribe();
    return { confirmed, messages };
  }

  it("asks once, naming only the running terminals across every closed tab", async () => {
    const { confirmed, messages } = await closeSurfaces(["term-1", "term-3"]);
    expect(confirmed).toBe(false);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('"Terminal 1"');
    expect(messages[0]).toContain('"Terminal 3"');
    expect(messages[0]).not.toContain('"Terminal 2"');
  });

  it("closes idle terminals without asking", async () => {
    await expect(closeSurfaces([])).resolves.toEqual({ confirmed: true, messages: [] });
  });

  it("asks about running terminals after the agent's browser close is accepted", async () => {
    const { confirmed, messages } = await closeSurfaces(["term-1"], "accept");
    expect(confirmed).toBe(false);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("Close browser while the agent is using it?");
    expect(messages[1]).toContain('"Terminal 1"');
  });

  it("skips the terminal prompt when closing the agent's browser is declined", async () => {
    const { confirmed, messages } = await closeSurfaces(["term-1"], "decline");
    expect(confirmed).toBe(false);
    expect(messages).toHaveLength(1);
  });
});
