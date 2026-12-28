import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestLinkedThreadsResult } from "@supaterm/contracts/pullRequest";

import type { PaneSplitEdge } from "./chatPanes/layout";
import type { DraftId } from "./composerDraftStore";
import {
  dispatchCommandPalette,
  isCommandPaletteMounted,
  isCommandPalettePopupMounted,
  useCommandPaletteStore,
} from "./commandPaletteStore";
import { focusedThreadPopout } from "./threadPopoutStore";

export interface CommandPaletteLinkedThreads {
  readonly environmentId: EnvironmentId;
  readonly threads: PullRequestLinkedThreadsResult["threads"];
}

export interface CommandPaletteOpenDetail {
  readonly open?: "add-project" | "new-thread-in";
  /** Opens as the picker for a thread to show on that side of the focused pane. */
  readonly openBeside?: PaneSplitEdge;
  /** With add-project: the draft the new project is picked for. */
  readonly draftId?: DraftId | null;
  readonly query?: string;
  readonly linkedThreads?: CommandPaletteLinkedThreads;
}

export function openCommandPalette(detail: CommandPaletteOpenDetail = {}): void {
  // With no palette on screen (e.g. /pair) the request is dropped; kept in the
  // store, it would pop a stale palette once the app shell mounts.
  if (!isCommandPaletteMounted()) return;
  if (focusedThreadPopout()) void window.desktopBridge?.revealWindow();
  if (detail.openBeside !== undefined) {
    dispatchCommandPalette({ _tag: "OpenBeside", edge: detail.openBeside });
  } else if (detail.open === "new-thread-in") {
    dispatchCommandPalette({ _tag: "OpenNewThreadIn" });
  } else if (detail.open === "add-project") {
    dispatchCommandPalette({
      _tag: "OpenAddProject",
      ...(detail.draftId ? { draftId: detail.draftId } : {}),
    });
  } else if (detail.query !== undefined) {
    dispatchCommandPalette({
      _tag: "OpenSearch",
      query: detail.query,
      ...(detail.linkedThreads ? { linkedThreads: detail.linkedThreads } : {}),
    });
  } else {
    dispatchCommandPalette({ _tag: "SetOpen", open: true });
  }
}

/** True while the palette popup is on screen, including its closing animation. */
export function isCommandPaletteOpen(view?: Window): boolean {
  return (
    (view === undefined || view === window) &&
    (useCommandPaletteStore.getState().open || isCommandPalettePopupMounted())
  );
}
