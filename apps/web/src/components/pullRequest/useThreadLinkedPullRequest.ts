import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { VcsStatusResult } from "@supaterm/contracts/git";
import type {
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@supaterm/contracts/threadPullRequest";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { useEffect, useRef, useEffectEvent } from "react";
import {
  selectActiveRightPanelSurface,
  openPanelInPlace,
  useRightPanelStore,
} from "../../rightPanelStore";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useLinkedThreadPullRequest } from "../ThreadStatusIndicators";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { msg, useMessages } from "gt-react";

/** Relink replaced closed/merged requests to the newer open request on the same branch, moving its panel. */
export function useThreadLinkedPullRequest(input: {
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId | null;
  readonly persisted: ThreadLinkedPullRequest | null;
  // The shell's links that resolve the persisted link's live status.
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly branchPullRequest: ThreadLinkedPullRequest | null | undefined;
  readonly projectId: ProjectId | null;
  readonly projectRepository: string | null;
  readonly threadBranch: string | null;
  readonly gitStatus: Pick<VcsStatusResult, "refName" | "pr"> | null;
}) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const { serverThreadRef, persisted, projectId, projectRepository, threadBranch, gitStatus } =
    input;
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const persistedStatus = useLinkedThreadPullRequest(
    input.environmentId,
    input.pullRequests,
    input.branchPullRequest,
  );
  const detected = gitStatus?.pr;
  const replacement: ThreadLinkedPullRequest | null =
    persisted === null ||
    (persistedStatus?.pr.state !== "merged" && persistedStatus?.pr.state !== "closed") ||
    gitStatus?.refName !== threadBranch ||
    detected?.state !== "open" ||
    detected.headRef !== threadBranch ||
    projectId === null ||
    projectRepository === null ||
    (persisted.projectId === projectId &&
      persisted.repository.toLowerCase() === projectRepository.toLowerCase() &&
      persisted.number === detected.number)
      ? null
      : { projectId, repository: projectRepository, number: detected.number, url: detected.url };

  const relinkKeysRef = useRef(new Map<string, string>());
  const relinkWriteRef = useRef(Promise.resolve());
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- persists the detected PR to the server thread once per change and retargets the open right panel store
  useEffect(() => {
    if (serverThreadRef === null) return;
    const threadKey = scopedThreadKey(serverThreadRef);
    if (replacement === null) {
      relinkKeysRef.current.delete(threadKey);
      return;
    }
    const relinkKey = `${replacement.projectId}:${replacement.repository}#${replacement.number}`;
    if (relinkKeysRef.current.get(threadKey) === relinkKey) return;
    relinkKeysRef.current.set(threadKey, relinkKey);
    const openSurface = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      serverThreadRef,
    );
    if (
      openSurface?.kind === "pull-request" &&
      persisted !== null &&
      openSurface.projectId === persisted.projectId &&
      openSurface.repository.toLowerCase() === persisted.repository.toLowerCase() &&
      openSurface.number === persisted.number
    ) {
      openPanelInPlace(() =>
        useRightPanelStore.getState().openPullRequest(serverThreadRef, replacement),
      );
    }

    relinkWriteRef.current = relinkWriteRef.current.then(async () => {
      if (relinkKeysRef.current.get(threadKey) !== relinkKey) return;
      const result = await updateThreadMetadata({
        environmentId: serverThreadRef.environmentId,
        input: { threadId: serverThreadRef.threadId, linkedPullRequest: replacement },
      });
      if (relinkKeysRef.current.get(threadKey) !== relinkKey) return;
      if (result._tag !== "Failure") return;
      relinkKeysRef.current.delete(threadKey);
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: readMessages()(msg("Unable to update the thread pull request")),
          description:
            error instanceof Error ? error.message : readMessages()(msg("An error occurred.")),
        }),
      );
    });
  }, [persisted, replacement, serverThreadRef, updateThreadMetadata]);

  const linked = replacement ?? persisted;
  return {
    linked,
    linkedKey: linked ? JSON.stringify([linked.projectId, linked.repository, linked.number]) : null,
    hasDetail: persisted !== null,
  };
}
