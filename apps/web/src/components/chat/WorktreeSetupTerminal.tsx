import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, WorktreeSetupSnapshot } from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";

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

interface SetupTerminal {
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
  readonly label: string;
  readonly cwd: string;
  readonly worktreePath: string | null;
}

function useTerminalShownElsewhere(
  threadRef: ScopedThreadRef | null,
  terminalId: string | undefined,
): boolean {
  const inDrawer = useTerminalUiStateStore((state) => {
    const drawer = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef);
    return (
      terminalId !== undefined &&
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
      terminalId !== undefined &&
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
 * The setup script's terminal while the card should draw it. The PTY takes the size of its smallest
 * view, so the card gives it up while the drawer or right panel shows it. A script that succeeds
 * closes its terminal just before its stage settles; the last one stays so the card can close on it.
 */
export function useWorktreeSetupTerminal(
  activeThreadRef: ScopedThreadRef | null,
  { threadId, setupScript, stages }: WorktreeSetupSnapshot,
): SetupTerminal | null {
  // A card on its way out can outlive its thread, and setup terminals share one id across threads.
  const threadRef = activeThreadRef?.threadId === threadId ? activeThreadRef : null;
  const terminalId = setupScript?.terminalId;
  const summary = useKnownTerminalSessions({
    environmentId: threadRef?.environmentId ?? null,
    threadId: threadRef?.threadId ?? null,
  })?.find((session) => session.target.terminalId === terminalId)?.state.summary;
  const shownElsewhere = useTerminalShownElsewhere(threadRef, terminalId);
  const [held, setHeld] = useState<SetupTerminal | null>(null);
  const current =
    held?.threadRef.threadId === threadId && held.terminalId === terminalId ? held : null;
  const readable = summary?.status === "running" || summary?.status === "exited";
  if (threadRef && terminalId && readable && current?.cwd !== summary.cwd) {
    const { label, cwd, worktreePath } = summary;
    setHeld({ threadRef, terminalId, label, cwd, worktreePath });
  }
  const failed = stages.some((stage) => stage.id === "setup-script" && stage.status === "failed");
  return shownElsewhere || (failed && !readable) ? null : current;
}

export function WorktreeSetupTerminal({ terminal }: { terminal: SetupTerminal }) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  return (
    <div
      data-terminal-owner="inline"
      className="mb-1 ml-8 h-50 overflow-hidden rounded-md border border-border bg-(--terminal-background) py-1 ps-1.5 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
    >
      <TerminalViewport
        inline
        advancedTypography={advancedTypography}
        threadRef={terminal.threadRef}
        threadId={terminal.threadRef.threadId}
        terminalId={terminal.terminalId}
        terminalLabel={terminal.label}
        cwd={terminal.cwd}
        worktreePath={terminal.worktreePath}
        onSessionExited={ignoreSessionExit}
        visible
        keybindings={keybindings}
      />
    </div>
  );
}
