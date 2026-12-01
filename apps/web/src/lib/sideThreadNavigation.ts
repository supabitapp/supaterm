import {
  resolveSideThreadOpenTarget,
  type SideThreadOpenIntent,
} from "@supaterm/client-runtime/side-thread";
import type { LinkedThreadTarget } from "@supaterm/client-runtime/linked-thread";
import type { ScopedThreadRef } from "@supaterm/contracts";
import type { useNavigate } from "@tanstack/react-router";

import { openSideChatBeside, openThreadBeside } from "../chatPanes/actions";
import { getClientSettings } from "../hooks/useSettings";
import { linkedThreadRouteParams } from "../linkedThreadSurface";
import { useRightPanelStore } from "../rightPanelStore";
import { buildThreadRouteParams } from "../threadRoutes";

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
  readonly target: LinkedThreadTarget;
  readonly intent: SideThreadOpenIntent;
  readonly navigate: ReturnType<typeof useNavigate>;
}) {
  const { panelRef, target } = input;
  const place = resolveSideThreadOpenTarget({
    preference: getClientSettings().sideThreadOpenTarget,
    intent: input.intent,
    panelAvailable: panelRef !== null,
  });
  if (place === "panel" && panelRef !== null) {
    if (!openThreadBeside({ kind: "linked", target }, "right")) {
      useRightPanelStore.getState().openLinkedThread(panelRef, target);
    }
    return;
  }
  void input.navigate({
    to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
    params: linkedThreadRouteParams(target),
  });
}
