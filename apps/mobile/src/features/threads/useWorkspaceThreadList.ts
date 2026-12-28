import {
  planThreadAdvance,
  threadSelectionKey,
} from "@supaterm/client-runtime/state/thread-selection";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import { use, useLayoutEffect } from "react";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { appAtomRegistry } from "../../state/atom-registry";
import { readThreadShell } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { environmentProjects } from "../../state/projects";
import { registerDoneNavigation } from "../home/thread-dismissal";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { activeThreadRef } from "../shortcuts/appShortcuts";
import { watchShownPage } from "./threadForkNavigation";
import { useThreadList } from "./useThreadList";
import { readSidebarRowThreadKey } from "./useSidebarRowThreadKey";

function newDraft({ environmentId, projectId }: ScopedProjectRef) {
  const source = appAtomRegistry.get(environmentProjects.projectAtom({ environmentId, projectId }));
  const project = source && readNewThreadProject(source);
  return {
    draft: {
      requestId: uuidv4(),
      environmentId: project?.environmentId ?? environmentId,
      projectId: project?.id ?? projectId,
    },
  };
}

export function useWorkspaceThreadList(input: Parameters<typeof useThreadList>[0]) {
  const list = useThreadList(input);
  const { readNavigationRows } = list;
  const active = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const selectDetail = useSelectWorkspaceDetail();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- shares the committed list order with Done actions in the thread header and sidebar
  useLayoutEffect(() => {
    if (!active) return;
    return registerDoneNavigation((threads) => {
      const state = rootNavigationRef.getRootState();
      const current = state && activeThreadRef(state);
      if (!current) return;
      const source = threads.find(
        (thread) =>
          thread.environmentId === current.environmentId && thread.id === current.threadId,
      );
      if (!source) return;
      const stillShown = watchShownPage();
      const key = readSidebarRowThreadKey(threadSelectionKey(source));
      const rows = readNavigationRows(key);
      const markingDone = new Set(threads.map(threadSelectionKey));
      const nextThread = planThreadAdvance({
        rows,
        currentIndex: rows.findIndex(({ thread }) => threadSelectionKey(thread) === key),
        candidate: ({ shelf, thread }) =>
          shelf === "done" || shelf === "snoozed" || markingDone.has(threadSelectionKey(thread))
            ? undefined
            : thread,
      });
      return (completed) => {
        if (
          completed !== source ||
          !stillShown() ||
          readThreadShell(current)?.doneOverride !== "done"
        )
          return;
        const next = nextThread(readThreadShell, new Date().toISOString());
        selectDetail({ name: "Thread", params: next ?? newDraft(source) });
      };
    });
  }, [active, readNavigationRows, selectDetail]);
  return list;
}
