import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { planProjectRemoval } from "@supaterm/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@supaterm/client-runtime/state/runtime";
import { shellSnapshotSequence } from "@supaterm/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react";

import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { useComposerDraftStore } from "../composerDraftStore";
import { captainDeletionNote } from "../lib/threadDeleteConfirmation";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import type { SidebarProjectGroupMember, SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { readThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderDoneShelf";
import { projectEnvironment } from "../state/projects";
import { environmentShell } from "../state/shell";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  checkProjectAccess,
  checkProjectConnection,
  reportProjectFailure,
} from "./useProjectGroupUpdate";

/**
 * Confirms, then removes `members` of `group`, which may be one machine's part of `allMembers`.
 * Resolves true once nothing of the project is left.
 */
export function useRemoveProjectMembers() {
  const gt = useGT();
  const resolveMessage = useMessages();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return async (
    members: ReadonlyArray<SidebarProjectGroupMember>,
    group: Pick<SidebarProjectSnapshot, "displayName" | "memberProjects">,
    allMembers: ReadonlyArray<SidebarProjectGroupMember>,
  ): Promise<boolean> => {
    if (checkProjectAccess(members, gt`Failed to remove project`, resolveMessage)) return false;
    const api = readLocalApi();
    if (!api) return false;

    const hasOtherMembers = group.memberProjects.length < allMembers.length;
    const threads = readThreadShells();
    const { projectThreads, isWholeGroup, confirmationMessage, confirmedThreads, draftMoves } =
      planProjectRemoval(
        {
          members,
          groupMemberCount: group.memberProjects.length,
          hasOtherMembers,
          checkouts: allMembers,
          displayName: group.displayName,
          threads,
          unloadedThreadCount: readUnloadedThreadCount(members, threads),
          snapshotSequence: (environmentId) =>
            shellSnapshotSequence(
              appAtomRegistry.get(environmentShell.stateValueAtom(environmentId)),
            ),
        },
        resolveMessage,
      );
    const isRemoved = (environmentId: EnvironmentId, projectId: ProjectId) =>
      members.some((member) => member.environmentId === environmentId && member.id === projectId);
    const confirmed = await settlePromise(async () => {
      // A captain's threads can be in other projects, and go with it all the same.
      const captainNote = await captainDeletionNote(
        projectThreads
          .filter((thread) => thread.captain != null)
          .map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
        resolveMessage,
        (worker, captain) => isRemoved(captain.environmentId, worker.projectId),
      );
      return api.dialogs.confirm(
        [confirmationMessage, ...(captainNote === null ? [] : [captainNote])].join("\n"),
        { variant: "destructive" },
      );
    });
    if (confirmed._tag === "Failure" || !confirmed.value) return false;
    if (checkProjectAccess(members, gt`Failed to remove project`, resolveMessage)) return false;
    if (checkProjectConnection(members, gt`Failed to remove project`, resolveMessage)) return false;

    const draftStore = useComposerDraftStore.getState();
    const removed: Array<SidebarProjectGroupMember> = [];
    const deleteMembers = async () => {
      for (const member of members) {
        if (checkProjectAccess([member], gt`Failed to remove project`, resolveMessage))
          return false;
        const result = mapAtomCommandResult(
          await deleteProject({
            environmentId: member.environmentId,
            input: {
              projectId: member.id,
              force: true,
              ...confirmedThreads(member),
            },
          }),
          () => undefined,
        );
        if (result._tag === "Failure") {
          reportProjectFailure(
            gt`Failed to remove "${{ title: member.title }}"`,
            result,
            resolveMessage,
          );
          return false;
        }
        removed.push(member);
        await waitForProjectRemoval(scopeProjectRef(member.environmentId, member.id));
      }
      return true;
    };
    const allRemoved = await deleteMembers();
    for (const { from: member, to: remainingMember } of draftMoves(removed)) {
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      if (remainingMember) {
        const remainingRef = scopeProjectRef(remainingMember.environmentId, remainingMember.id);
        // A checkout can hold a group draft per thread group besides its ordinary draft.
        for (
          let draft = draftStore.getDraftThreadByProjectRef(projectRef);
          draft;
          draft = draftStore.getDraftThreadByProjectRef(projectRef)
        ) {
          draftStore.setDraftThreadContext(draft.draftId, {
            projectRef: remainingRef,
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      // After the move, so only drafts that go with the checkout lose their files.
      releaseProjectDraftUploads(
        projectRef,
        projectThreads.flatMap((thread) =>
          thread.environmentId === member.environmentId && thread.projectId === member.id
            ? [scopeThreadRef(thread.environmentId, thread.id)]
            : [],
        ),
      );
      draftStore.clearProjectDraftThreadId(projectRef);
    }

    return allRemoved && isWholeGroup && !hasOtherMembers;
  };
}
