import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  pullRequestConversationThreads,
  type PullRequestDetailView,
  type PullRequestRef,
  type PullRequestConversationThread,
} from "@supaterm/contracts/pullRequest";
import { canResolvePullRequestThread } from "@supaterm/client-runtime/pull-request-editing";
import { useAtomValue } from "@effect/atom-react";
import {
  isThreadResolutionPending,
  pullRequestPendingEditsFor,
} from "@supaterm/client-runtime/state/pull-requests";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { msg, useGT, useMessages } from "gt-react";

export function useResolvingCommentIds(
  environmentId: EnvironmentId,
  reference: PullRequestRef,
  detail: PullRequestDetailView,
) {
  const edits = useAtomValue(pullRequestPendingEditsFor(environmentId, reference));
  const ids = new Set<string>();
  if (edits.length > 0) {
    for (const thread of pullRequestConversationThreads(detail)) {
      if (!isThreadResolutionPending(edits, thread.id)) continue;
      for (const comment of thread.comments) ids.add(comment.id);
    }
  }
  return ids;
}

/**
 * Resolves or unresolves a thread from the conversation, so threads without a diff line (such as
 * GitLab overview threads) can be resolved too. Callers put it on the thread's first comment only.
 */
export function PullRequestResolveThreadButton({
  environmentId,
  reference,
  detail,
  thread,
  onRefresh,
  editing = false,
  size = "xs",
  className = "shrink-0",
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  thread: Pick<PullRequestConversationThread, "id" | "isResolved" | "canResolve">;
  onRefresh: () => void;
  editing?: boolean;
  size?: "xs" | "compact";
  className?: string;
}) {
  const m = useMessages();
  const gt = useGT();
  const pending = useAtomValue(pullRequestPendingEditsFor(environmentId, reference), (edits) =>
    isThreadResolutionPending(edits, thread.id),
  );
  const setThreadResolution = useAtomCommand(pullRequestEnvironment.setThreadResolution, {
    reportFailure: false,
  });
  if (!detail.capabilities.review.resolve || !canResolvePullRequestThread(detail, thread)) {
    return null;
  }

  const toggle = async () => {
    const result = await setThreadResolution({
      environmentId,
      input: { ...reference, threadId: thread.id, resolved: !thread.isResolved },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: m(msg("The conversation could not be updated")) });
      return;
    }
    onRefresh();
  };

  return (
    <Button
      size={size}
      variant="ghost"
      className={className}
      disabled={pending || editing}
      onClick={() => void toggle()}
    >
      {thread.isResolved ? gt`Unresolve` : gt`Resolve`}
    </Button>
  );
}
