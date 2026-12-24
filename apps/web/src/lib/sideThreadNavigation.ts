import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
  type SideThreadPair,
} from "@supaterm/client-runtime/side-thread";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { LinkedThreadTarget } from "@supaterm/client-runtime/linked-thread";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { OrchestrationV2ThreadHandoff } from "@supaterm/contracts/orchestrationV2";
import { useNavigate } from "@tanstack/react-router";

import { useOwnerWindow } from "./ownerWindow";
import { openSideChatBeside, openThreadBeside } from "../chatPanes/actions";
import { getClientSettings } from "../hooks/useSettings";
import { readEnvironment } from "../state/environments";
import { useRightPanelStore } from "../rightPanelStore";
import { isThreadPoppedOut, revealThreadPopout } from "../threadPopoutStore";
import { buildThreadRouteParams, threadRouteLocation } from "../threadRoutes";
import { showSideChatNoRoom } from "../chatPanes/sideChatFeedback";

declare module "@tanstack/react-router" {
  interface HistoryState {
    openInMainPane?: boolean;
  }
}

export function useOpenSideThread() {
  const navigate = useNavigate();
  const view = useOwnerWindow();
  return (input: {
    readonly threadRef: ScopedThreadRef;
    readonly intent: SideThreadOpenIntent;
    readonly pair: SideThreadPair | null;
  }) => {
    const { threadRef, pair } = input;
    if (revealThreadPopout(threadRef)) return;
    const place = resolveSideThreadOpenTarget({
      preference: getClientSettings().sideThreadOpenTarget,
      intent: input.intent,
      panelAvailable: view === window,
    });
    const target = { kind: "server", threadRef } as const;
    if (place === "panel") {
      if (pair) {
        const opened = openSideChatBeside({
          open: scopedThreadKey(threadRef) === scopedThreadKey(pair.childRef) ? "child" : "parent",
          parent: { kind: "server", threadRef: pair.parentRef },
          sideChat: { kind: "server", threadRef: pair.childRef },
        });
        if (opened === "blocked") return void showSideChatNoRoom();
        if (opened === "opened") return;
      } else if (openThreadBeside(target, "right")) return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      state: { openInMainPane: true },
    });
  };
}

export function openLinkedThreadRead(input: {
  readonly panelRef: ScopedThreadRef | null;
  readonly target: LinkedThreadTarget & { readonly autoConnect?: boolean };
  readonly replace?: boolean;
  readonly intent: SideThreadOpenIntent;
  readonly navigate: ReturnType<typeof useNavigate>;
}) {
  const { panelRef, target } = input;
  const place = resolveSideThreadOpenTarget({
    preference: getClientSettings().sideThreadOpenTarget,
    intent: input.intent,
    panelAvailable: panelRef !== null && !isThreadPoppedOut(panelRef),
  });
  const paneTarget = { kind: "linked", target } as const;
  if (place === "panel" && panelRef !== null) {
    if (!openThreadBeside(paneTarget, "right")) {
      useRightPanelStore.getState().openLinkedThread(panelRef, target);
    }
    return;
  }
  void input.navigate({ ...threadRouteLocation(paneTarget), replace: input.replace === true });
}

export function openMovedThread(
  source: ScopedThreadRef,
  handoff: Extract<OrchestrationV2ThreadHandoff, { state: "departed" }>,
  navigate: ReturnType<typeof useNavigate>,
  replace = false,
) {
  const destination = { environmentId: handoff.environmentId, threadId: handoff.threadId };
  if (readEnvironment(handoff.environmentId)?.connection.phase === "connected") {
    void navigate({ to: "/$environmentId/$threadId", params: destination, replace });
    return;
  }
  openLinkedThreadRead({
    panelRef: source,
    target: {
      ...destination,
      viaEnvironmentId: source.environmentId,
      label: handoff.label,
      title: null,
      autoConnect: true,
    },
    intent: "primary",
    navigate,
    replace,
  });
}
