import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { resolveThreadCurrentPullRequestLink } from "@supaterm/client-runtime/thread-pull-requests";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts";
import { CheckIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import { use } from "react";

import { cn } from "~/lib/utils";
import { useProject, useQuietThreadShell, useQuietThreadShellSelector } from "~/state/entities";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { textDirection } from "~/textDirection";
import {
  resolveSidebarThreadStatus,
  resolveThreadStatusPresentation,
  SidebarRelativeTime,
  ThreadTopStatusLabel,
} from "../sidebar/ThreadTopStatus";
import type { CreatedThreadItem } from "./MessagesTimeline.logic";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";

export function CreatedThreadsTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "created-threads" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const projectId = useQuietThreadShellSelector(ctx.threadRef, (shell) => shell?.projectId);
  const branch = useQuietThreadShellSelector(ctx.threadRef, (shell) => shell?.branch);
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60">
      {row.items.map((item) => (
        <li key={item.id}>
          <CreatedThread
            environmentId={ctx.activeThreadEnvironmentId}
            item={item}
            creatorProjectId={projectId}
            creatorBranch={branch}
          />
        </li>
      ))}
    </ul>
  );
}

function CreatedThread({
  environmentId,
  item,
  creatorProjectId,
  creatorBranch,
}: {
  environmentId: EnvironmentId;
  item: CreatedThreadItem;
  creatorProjectId: ProjectId | undefined;
  creatorBranch: string | null | undefined;
}) {
  const gt = useGT();
  const { onOpenThread } = use(TimelineRowCtx);
  const thread = useQuietThreadShell(scopeThreadRef(environmentId, item.targetThreadId));
  const title = thread?.title || item.title || gt`Created thread`;
  const content = (
    <>
      <EnvironmentSubagentAvatar
        environmentId={environmentId}
        providerInstanceId={thread?.providerInstanceId ?? item.targetProviderInstanceId}
        plain
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1 truncate font-medium" dir={textDirection(title)}>
            {title}
          </span>
          {thread ? <CreatedThreadStatus thread={thread} /> : null}
        </span>
        <CreatedThreadDetail
          environmentId={environmentId}
          item={item}
          thread={thread}
          creatorProjectId={creatorProjectId}
          creatorBranch={creatorBranch}
        />
      </span>
    </>
  );
  const className = "flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left text-sm";
  if (onOpenThread === null) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      onClick={() => onOpenThread(item.targetThreadId)}
      className={cn(
        className,
        "cursor-pointer transition-colors hover:bg-muted/50 active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
    >
      {content}
    </button>
  );
}

function CreatedThreadStatus({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const shown = resolveSidebarThreadStatus(thread, thread.lastVisitedAt ?? undefined, null, gt);
  // The sidebar clears a failure once it is opened; this list is a record of how each run ended.
  const topStatus =
    shown.topStatus ??
    (thread.latestRun?.status === "failed"
      ? resolveThreadStatusPresentation(gt, { kind: "failed", preparing: false, goal: false })
      : null);
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums">
      {topStatus ? (
        <ThreadTopStatusLabel topStatus={topStatus} status={shown.status} thread={thread} />
      ) : thread.latestRun?.completedAt ? (
        <>
          <SidebarRelativeTime timestamp={thread.latestRun.completedAt} />
          {thread.latestRun.status === "completed" ? (
            <>
              <CheckIcon aria-hidden className="size-3.5 text-success" />
              <span className="sr-only">{gt({ context: "thread status" })`Done`}</span>
            </>
          ) : null}
        </>
      ) : null}
    </span>
  );
}

/** Always one line, so a row keeps its height while its thread works. */
function CreatedThreadDetail({
  environmentId,
  item,
  thread,
  creatorProjectId,
  creatorBranch,
}: {
  environmentId: EnvironmentId;
  item: CreatedThreadItem;
  thread: EnvironmentThreadShell | null;
  creatorProjectId: ProjectId | undefined;
  creatorBranch: string | null | undefined;
}) {
  const instanceId = thread?.modelSelection.instanceId ?? item.targetProviderInstanceId;
  const modelSlug = thread?.modelSelection.model ?? item.targetModel;
  const model = useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) => {
    const provider = providers.find((entry) => entry.instanceId === instanceId);
    const known = provider?.models.find((entry) => entry.slug === modelSlug);
    return known ? getTriggerDisplayModelName(known, provider?.driver) : modelSlug;
  });
  const project = useProject(
    thread && creatorProjectId !== undefined && thread.projectId !== creatorProjectId
      ? scopeProjectRef(environmentId, thread.projectId)
      : null,
  );
  const branch = thread && thread.branch !== creatorBranch ? thread.branch : null;
  const pullRequest =
    resolveThreadCurrentPullRequestLink(thread?.pullRequests ?? []) ?? thread?.branchPullRequest;
  const error = thread?.latestRun?.status === "failed" ? thread.runtime?.lastError : null;
  if (error) {
    return (
      <span dir="auto" className="truncate text-xs/4 text-destructive-foreground">
        {error}
      </span>
    );
  }
  return (
    <span className="flex h-4 min-w-0 items-center gap-1.5 text-xs text-secondary-label">
      <span className="min-w-0 truncate">{model}</span>
      {project ? (
        <>
          <span aria-hidden>·</span>
          <span className="min-w-0 truncate" dir={textDirection(project.title)}>
            {project.title}
          </span>
        </>
      ) : null}
      {branch ? (
        <>
          <span aria-hidden>·</span>
          <span className="min-w-0 truncate" dir="ltr">
            {branch}
          </span>
        </>
      ) : null}
      {pullRequest ? (
        <>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">#{pullRequest.number}</span>
        </>
      ) : null}
    </span>
  );
}
