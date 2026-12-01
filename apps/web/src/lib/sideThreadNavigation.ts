import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
} from "@supaterm/client-runtime/side-thread";
import type { LinkedThreadTarget } from "@supaterm/client-runtime/linked-thread";
import type { OrchestrationV2ThreadHandoff, ScopedThreadRef } from "@supaterm/contracts";
import type { useNavigate } from "@tanstack/react-router";

import { openSideChatBeside, openThreadBeside } from "../chatPanes/actions";
import { getClientSettings } from "../hooks/useSettings";
import { readEnvironment } from "../state/environments";
import { useRightPanelStore } from "../rightPanelStore";
import { buildThreadRouteParams, threadRouteLocation } from "../threadRoutes";

export function openSideThread(input: {
  readonly threadRef: ScopedThreadRef;
  readonly intent: SideThreadOpenIntent;
  readonly navigate: ReturnType<typeof useNavigate>;
  readonly pair?: { readonly parentRef: ScopedThreadRef; readonly sideChatRef: ScopedThreadRef };
}) {
  const { threadRef, pair } = input;
  const place = resolveSideThreadOpenTarget({
    preference: getClientSettings().sideThreadOpenTarget,
    intent: input.intent,
    panelAvailable: true,
  });
  const target = { kind: "server", threadRef } as const;
  if (place === "panel") {
    const opened = pair
      ? openSideChatBeside(target, {
          parentRef: pair.parentRef,
          sideChat: { kind: "server", threadRef: pair.sideChatRef },
        })
      : openThreadBeside(target, "right");
    if (opened) return;
  }
  void input.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(threadRef),
  });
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
    panelAvailable: panelRef !== null,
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
