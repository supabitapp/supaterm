import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { lazyPanel } from "../../lib/lazyPanel";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";

const TerminalViewport = lazyPanel(async () => ({
  default: (await import("../ThreadTerminalDrawer")).TerminalViewport,
}));

const ignoreSessionExit = () => {};

function useTerminalShownElsewhere(threadRef: ScopedThreadRef, terminalId: string): boolean {
  const inDrawer = useTerminalUiStateStore((state) => {
    const drawer = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef);
    return (
      drawer.terminalOpen &&
      drawer.terminalGroups.some(
        (group) =>
          group.id === drawer.activeTerminalGroupId && group.terminalIds.includes(terminalId),
      )
    );
  });
  const inPanel = useRightPanelStore((state) => {
    const panel = selectThreadRightPanelState(state.byThreadKey, threadRef);
    return (
      panel.isOpen &&
      panel.surfaces.some(
        (surface) =>
          surface.id === panel.activeSurfaceId &&
          surface.kind === "terminal" &&
          surface.terminalIds.includes(terminalId),
      )
    );
  });
  return inDrawer || inPanel;
}

/**
 * The setup script's own terminal. The PTY takes the size of its smallest view, so this one steps
 * aside for `fallback` while the drawer or right panel shows the same terminal.
 */
export function WorktreeSetupTerminal({
  threadRef,
  terminalId,
  fallback,
}: {
  threadRef: ScopedThreadRef;
  terminalId: string;
  fallback: ReactNode;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const summary = useKnownTerminalSessions(threadRef)?.find(
    (session) => session.target.terminalId === terminalId,
  )?.state.summary;
  const shownElsewhere = useTerminalShownElsewhere(threadRef, terminalId);
  if (summary?.status !== "running" || shownElsewhere) return fallback;
  return (
    <div
      data-terminal-owner="inline"
      className="mb-1 ml-8 h-48 overflow-hidden rounded-md border border-border bg-(--terminal-background) has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
    >
      <TerminalViewport
        inline
        advancedTypography={advancedTypography}
        threadRef={threadRef}
        threadId={threadRef.threadId}
        terminalId={terminalId}
        terminalLabel={summary.label}
        cwd={summary.cwd}
        worktreePath={summary.worktreePath}
        onSessionExited={ignoreSessionExit}
        visible
        keybindings={keybindings}
      />
    </div>
  );
}
