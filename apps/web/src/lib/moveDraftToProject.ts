import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";

import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../composerDraftStore";
import { getClientSettings } from "../hooks/useSettings";
import { moveDraftToProject, resolveNewDraftWorkspace } from "./newDraftWorkspace";

function draftHasUnsentContent(draftId: DraftId): boolean {
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  return (
    session !== null &&
    session.promotedTo == null &&
    composerDraftHasUserContent(store.getComposerDraft(draftId))
  );
}

/**
 * Moves an unsent draft the user wrote in to a project added for it, with the workspace a new
 * thread there would start with. Returns false for an empty draft, which the caller should leave
 * alone and open the project's own draft instead: moving it would replace that draft and strand
 * browser tabs on it.
 */
export async function moveUnsentDraftToProject(
  draftId: DraftId,
  project: EnvironmentProject,
  serverConfig: Parameters<typeof resolveNewDraftWorkspace>[1],
): Promise<boolean> {
  if (!draftHasUnsentContent(draftId)) return false;
  const workspace = await resolveNewDraftWorkspace(
    scopeProjectRef(project.environmentId, project.id),
    serverConfig,
  );
  if (!draftHasUnsentContent(draftId)) return false;
  moveDraftToProject({
    draftId,
    project,
    logicalProjectKey: deriveLogicalProjectKeyFromSettings(
      project,
      selectProjectGroupingSettings(getClientSettings()),
    ),
    workspace,
  });
  return true;
}
