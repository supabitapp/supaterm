import { useRouter } from "@tanstack/react-router";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { releaseComposerDraftUploads } from "../lib/composerDraftUploads";
import { draftHasUnsentWork } from "../lib/draftHasUnsentWork";
import { waitForProjectRemoval } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { msg, useMessages } from "gt-react";

export function useRemoveClonedProject() {
  const m = useMessages();
  const router = useRouter();
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });

  return async (projectRef: ScopedProjectRef) => {
    const result = await deleteProject({
      environmentId: projectRef.environmentId,
      // Leave deletion unforced so a thread created since the failed clone cannot be silently deleted.
      input: { projectId: projectRef.projectId },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to remove project")),
          description: error instanceof Error ? error.message : m(msg("An error occurred.")),
        }),
      );
      return false;
    }
    await waitForProjectRemoval(projectRef);
    // Re-read the route after deletion; the user may have left this project.
    const routeParams = router.state.matches[router.state.matches.length - 1]?.params ?? {};
    const routeTarget = resolveThreadRouteTarget(routeParams);
    let clearedOpenDraft = false;
    const draftStore = useComposerDraftStore.getState();
    for (const [key, draft] of Object.entries(draftStore.draftThreadsByThreadKey)) {
      if (
        draft.environmentId !== projectRef.environmentId ||
        draft.projectId !== projectRef.projectId
      ) {
        continue;
      }
      const draftId = DraftId.make(key);
      if (draft.promotedTo == null && draftHasUnsentWork(draftId)) continue;
      releaseComposerDraftUploads(draftId);
      draftStore.clearDraftThread(draftId);
      if (routeTarget?.kind === "draft" && routeTarget.draftId === draftId) clearedOpenDraft = true;
    }
    if (clearedOpenDraft) void router.navigate({ to: "/", replace: true });
    return true;
  };
}
