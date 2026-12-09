import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@supaterm/client-runtime/state/entities";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { createPortal } from "react-dom";

import { ComposerHandleContext } from "../composerHandleContext";
import { useStableCallback } from "../hooks/useStableCallback";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { useRightPanelStore } from "../rightPanelStore";
import { useQuietThreadShell, useThreadState } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import {
  closeThreadPopout,
  returnThreadToMainWindow,
  type ThreadPopout,
} from "../threadPopoutStore";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
} from "../threadRoutes";
import ChatView from "./ChatView";
import { useOpenThreadFamily } from "./ThreadRouteView";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";

/** Draws a popped-out thread's chat into its window. */
export function ThreadPopoutWindow({ popout }: { readonly popout: ThreadPopout }) {
  const navigate = useNavigate();
  const { key, threadRef } = popout;
  const shell = useQuietThreadShell(threadRef);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(threadRef.environmentId),
  );
  // An archived or deleted thread leaves the shell, so its own detail says which it was.
  const unlistedDetail = useThreadState(shell === null ? threadRef : null);
  useOpenThreadFamily(threadRef, bootstrapComplete && shell === null);
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom).has(
    threadKey(threadRef),
  );
  const gone =
    hidden ||
    resolveThreadRouteRenderState({
      bootstrapComplete,
      serverThreadExists: shell !== null,
      serverThreadDeleted: shell?.deletedAt != null,
      unlistedThreadDetail: unlistedDetail,
      draftThreadExists: false,
    }) === "missing";
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the native window once its thread is deleted, archived or hidden by a tag filter
  useEffect(() => {
    if (gone) closeThreadPopout(threadRef);
  }, [gone, threadRef]);

  const returnToMainWindow = useStableCallback(() => {
    returnThreadToMainWindow(threadRef);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- returns the thread to the main window when the pop-out opens the right panel or the terminal, which only the main window draws
  useEffect(() => {
    const stopPanel = useRightPanelStore.subscribe((state, previous) => {
      if (
        state.byThreadKey[key]?.isOpen === true &&
        state.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key]
      )
        returnToMainWindow();
    });
    const stopTerminal = useTerminalUiStateStore.subscribe((state, previous) => {
      if (
        selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef).terminalOpen &&
        !selectThreadTerminalUiState(previous.terminalUiStateByThreadKey, threadRef).terminalOpen
      )
        returnToMainWindow();
    });
    return () => {
      stopPanel();
      stopTerminal();
    };
  }, [key, returnToMainWindow, threadRef]);

  if (gone) return null;
  return createPortal(
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      {/* React moves a title to the head of the document it is drawn in: the native window's name. */}
      <title>{shell?.title}</title>
      <OwnerWindowContext value={popout.window}>
        <PortalContainerContext value={popout.popups}>
          <SharedTooltipProvider>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
              />
            </ComposerHandleContext>
          </SharedTooltipProvider>
        </PortalContainerContext>
      </OwnerWindowContext>
    </div>,
    popout.chat,
  );
}
