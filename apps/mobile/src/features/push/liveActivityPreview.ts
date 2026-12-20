import type { EnvironmentId, OrchestrationV2ShellSnapshot } from "@supaterm/contracts";
import {
  activityCounts,
  activityRows,
  compactActivityRow,
  isActivityResult,
} from "@supaterm/shared/mobileActivity";
import { activityResultRetentionMs } from "@supaterm/shared/mobilePush";

export const shownRows = 5;

export interface AgentActivitySource {
  environmentId: EnvironmentId;
  snapshot: Pick<OrchestrationV2ShellSnapshot, "threads" | "projects"> | null;
}

export function visibleActivityRows(
  snapshot: NonNullable<AgentActivitySource["snapshot"]>,
  now: number,
) {
  const byId = new Map(snapshot.threads.map((thread) => [thread.id, thread]));
  const titles = new Map(
    snapshot.projects
      .filter((project) => !project.archivedAt)
      .map((project) => [project.id, project.title]),
  );
  return activityRows(snapshot.threads, (id) => byId.get(id), now).flatMap((row) => {
    const project = titles.get(row.thread.projectId);
    if (row.dismissed || project === undefined) return [];
    if (isActivityResult(row.status) && now - row.at > activityResultRetentionMs) return [];
    return [{ thread: row.thread, project, status: row.status, at: row.at }];
  });
}

export function liveActivityPreview(snapshot: AgentActivitySource["snapshot"], now: number) {
  if (!snapshot) return null;
  const rows = visibleActivityRows(snapshot, now);
  const counts = activityCounts(rows);
  if (!counts.working && !counts.waiting) return null;
  const shown = rows.slice(0, shownRows);
  const at = Math.floor(Math.max(...shown.map((row) => row.at)) / 1000);
  return JSON.stringify({
    ...counts,
    at,
    rows: shown.map(({ thread, project, status, at: time }) =>
      compactActivityRow(
        { threadId: thread.id, thread: thread.title, project, status, at: time },
        at,
      ),
    ),
  });
}
