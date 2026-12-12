import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
  type SideThreadPair,
} from "@supaterm/client-runtime/side-thread";
import type { LinkedThreadTarget } from "@supaterm/client-runtime/linked-thread";
import type { OrchestrationV2ThreadHandoff, ScopedThreadRef } from "@supaterm/contracts";
import { useNavigate } from "@tanstack/react-router";

import { useOwnerWindow } from "./ownerWindow";
import { openSideChatBeside, openThreadBeside } from "../chatPanes/actions";
import { getClientSettings } from "../hooks/useSettings";
import { readEnvironment } from "../state/environments";
import { useRightPanelStore } from "../rightPanelStore";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { buildThreadRouteParams, threadRouteLocation } from "../threadRoutes";

export function useOpenSideThread() {
  const navigate = useNavigate();
  const view = useOwnerWindow();
  return (input: {
    readonly threadRef: ScopedThreadRef;
    readonly intent: SideThreadOpenIntent;
    readonly pair: SideThreadPair | null;
  }) => {
    const { threadRef, pair } = input;
    const place = resolveSideThreadOpenTarget({
      preference: getClientSettings().sideThreadOpenTarget,
      intent: input.intent,
      panelAvailable: view === window,
    });
    const target = { kind: "server", threadRef } as const;
    if (place === "panel") {
      const opened = pair
        ? openSideChatBeside(target, {
            parentRef: pair.parentRef,
            sideChat: { kind: "server", threadRef: pair.childRef },
          })
        : openThreadBeside(target, "right");
      if (opened) return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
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
