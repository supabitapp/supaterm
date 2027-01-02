import { useGT } from "gt-react";
import * as Arr from "effect/Array";
import { ChevronDownIcon } from "@supaterm/icons";
import { use } from "react";
import { cn } from "../../lib/utils";
import { WorkLogGroupContent } from "./WorkLog";
import { V2LifecycleRow } from "./V2LifecycleRow";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

export function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { item } = row.projectedItem;
  // Without a thread behind the view, as on a share link page, its requests are answered elsewhere.
  const visibility = ctx.threadRef === null ? "inherited" : row.projectedItem.visibility;
  const retryRunId =
    visibility === "local" &&
    item.type === "run_interrupt_result" &&
    item.runId !== null &&
    ctx.retryableWorkspacePreparationRunIds.has(item.runId)
      ? item.runId
      : null;
  if (row.subagents) {
    const disclosure = row.agentDisclosure;
    const groups = Arr.groupWith(row.subagents, (a, b) => a.overflow === b.overflow);
    return (
      <>
        {groups.flatMap((group) => {
          const rows = group.map(({ item: child }) => (
            <V2LifecycleRow
              key={child.id}
              environmentId={ctx.activeThreadEnvironmentId}
              item={child}
              runs={ctx.runs}
              onOpenThread={ctx.onOpenThread}
            />
          ));
          const { item: first, overflow } = group[0];
          return overflow ? (
            <WorkLogGroupContent key={first.id} disclosure={overflow} continues>
              {rows}
            </WorkLogGroupContent>
          ) : (
            rows
          );
        })}
        {disclosure ? (
          <button
            type="button"
            aria-expanded={disclosure.expanded}
            onClick={() => ctx.onToggleWorkGroup(disclosure.groupId, row.id, row.id)}
            className="ms-7 flex min-h-6 cursor-pointer select-none items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {disclosure.expanded ? gt`Show less` : gt`Show ${{ count: disclosure.count }} more`}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
                disclosure.expanded && "rotate-180",
              )}
            />
          </button>
        ) : null}
      </>
    );
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "handoff_request") {
    return (
      <HandoffRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "link_request") {
    return (
      <LinkRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  return (
    <V2LifecycleRow
      environmentId={ctx.activeThreadEnvironmentId}
      item={item}
      stoppedBy={row.stoppedBy}
      runs={ctx.runs}
      onOpenThread={ctx.onOpenThread}
      onRetryWorkspacePreparation={
        retryRunId === null ? undefined : () => ctx.onRetryWorkspacePreparation?.(retryRunId)
      }
    />
  );
}
