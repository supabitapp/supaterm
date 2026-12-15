import type { DesktopPreviewOverlay } from "../previewStateStore";
import type { RightPanelSurface } from "../rightPanelStore";
import {
  confirmClose,
  confirmTerminalClose,
  type TerminalCloseTarget,
} from "./terminalCloseConfirm";
import { getMessages, mSource, msg, plural, part, type M } from "gt-react";

type BrowserControllersByTabId = Readonly<
  Record<string, Pick<DesktopPreviewOverlay, "controller"> | undefined>
>;

export function agentControlledBrowserCloseConfirmation(
  surfaces: readonly RightPanelSurface[],
  desktopByTabId: BrowserControllersByTabId,
  m: M = mSource,
): string | null {
  const activeBrowserCount = surfaces.filter(
    (surface) =>
      surface.kind === "preview" &&
      surface.resourceId !== null &&
      desktopByTabId[surface.resourceId]?.controller === "agent",
  ).length;
  if (activeBrowserCount === 0) return null;
  if (activeBrowserCount === 1) {
    return [
      m(msg("Close browser while the agent is using it?")),
      m(
        msg(
          "The agent is actively controlling this browser. Closing it may interrupt the current browser action.",
        ),
      ),
    ].join("\n");
  }
  return [
    m(
      msg`${plural(
        { count: activeBrowserCount },
        {
          one: part`Close ${{ count: activeBrowserCount }} browsers while the agent is using them?`,
          other: part`Close ${{ count: activeBrowserCount }} browsers while the agent is using them?`,
        },
      )}`,
    ),
    m(
      msg(
        "The agent is actively controlling these browsers. Closing them may interrupt the current browser actions.",
      ),
    ),
  ].join("\n");
}

export async function confirmRightPanelSurfacesClose(
  surfaces: readonly RightPanelSurface[],
  context: {
    readonly view: Window;
    readonly desktopByTabId: BrowserControllersByTabId;
    readonly terminalCloseTarget: (terminalId: string) => TerminalCloseTarget;
  },
) {
  const browserMessage = agentControlledBrowserCloseConfirmation(
    surfaces,
    context.desktopByTabId,
    await getMessages(),
  );
  if (browserMessage && !(await confirmClose(browserMessage, context.view))) return false;
  return confirmTerminalClose(
    surfaces.flatMap((surface) =>
      surface.kind === "terminal"
        ? surface.terminalIds.map((terminalId) => context.terminalCloseTarget(terminalId))
        : [],
    ),
    context.view,
  );
}
