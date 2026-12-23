import type { EnvironmentId, OrchestrationV2ShellSnapshot } from "@supaterm/contracts";
import {
  type ActivityStatus,
  activityCounts,
  activityRows,
  compactActivityRow,
  compareActivity,
  isActivityResult,
} from "@supaterm/shared/mobileActivity";
import { activityResultRetentionMs } from "@supaterm/shared/mobilePush";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import { activeAgents, agentsReady, needAttention } from "../lib/agentCountCopy";
import type { WidgetTheme } from "./widgetTheme";

const shownRows = 5;
export const agentActivityStaleMs = 10 * 60_000;

export interface AgentActivityRow {
  id: string;
  thread: string;
  project: string;
  status: ActivityStatus;
  label: string;
  url: string;
  at: number;
}

interface AgentActivityHeadline {
  title: string;
  detail: string;
}

export interface AgentActivitySnapshot {
  theme?: WidgetTheme;
  state: "active" | "idle" | "unavailable";
  /** Oldest first. The last one that has started applies, so counts drop as results expire. */
  headlines: Array<AgentActivityHeadline & { from: number }>;
  url: string;
  /** Every recent result, then enough other rows to fill the widget once those expire. */
  rows: AgentActivityRow[];
  checkedAt: number;
  stale: string;
}

export type AgentActivityEntry = Omit<AgentActivitySnapshot, "headlines" | "rows"> &
  AgentActivityHeadline & {
    rows: Array<Omit<AgentActivityRow, "status"> & { status: ActivityStatus | "stale" }>;
  };

export interface AgentActivitySource {
  environmentId: EnvironmentId;
  snapshot: Pick<OrchestrationV2ShellSnapshot, "threads" | "projects"> | null;
}

function visibleActivityRows(snapshot: NonNullable<AgentActivitySource["snapshot"]>, now: number) {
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

function statusLabel(status: ActivityStatus, resolve: MessageResolver) {
  switch (status) {
    case "approval":
      return resolve(msg("Approval"));
    case "user_input":
      return resolve(msg("Input"));
    case "completed":
      return resolve(msg({ context: "thread status, turn finished" })`Ready`);
    case "failed":
      return resolve(msg("Failed"));
    case "starting":
      return resolve(msg({ context: "thread status, the agent has not begun yet" })`Starting`);
    case "working":
      return resolve(msg("Working"));
  }
}

export const resultExpiry = (row: AgentActivityRow) =>
  isActivityResult(row.status) ? row.at + activityResultRetentionMs : Infinity;

function headline(rows: AgentActivityRow[], resolve: MessageResolver): AgentActivityHeadline {
  const { waiting, failed, completed, working } = activityCounts(rows);
  const attention = waiting + failed;
  const [title = resolve(msg("No active agents")), detail = ""] = [
    ...(attention ? [resolve(needAttention(attention))] : []),
    ...(completed ? [resolve(agentsReady(completed))] : []),
    ...(working ? [resolve(activeAgents(working))] : []),
  ];
  return { title, detail };
}

export function buildAgentActivitySnapshot(input: {
  sources: ReadonlyArray<AgentActivitySource>;
  now: number;
  home: string;
  threadUrl: (environmentId: EnvironmentId, threadId: string) => string;
  resolve: MessageResolver;
}): Omit<AgentActivitySnapshot, "checkedAt"> {
  const { sources, now, resolve } = input;
  const rows: AgentActivityRow[] = [];
  let live = false;
  for (const { environmentId, snapshot } of sources) {
    if (!snapshot) continue;
    live = true;
    for (const { thread, project, status, at } of visibleActivityRows(snapshot, now)) {
      rows.push({
        id: `${environmentId}/${thread.id}`,
        thread: thread.title,
        project,
        status,
        label: statusLabel(status, resolve),
        url: input.threadUrl(environmentId, thread.id),
        at,
      });
    }
  }
  rows.sort(compareActivity);
  const others = rows.filter((row) => !isActivityResult(row.status)).slice(0, shownRows);
  const expiries = rows.flatMap((row) => (isActivityResult(row.status) ? [resultExpiry(row)] : []));
  const starts = [0, ...new Set(expiries)].sort((a, b) => a - b);
  return {
    state: !live ? "unavailable" : rows.length ? "active" : "idle",
    headlines: live
      ? starts.map((from) => ({
          from,
          ...headline(
            rows.filter((row) => resultExpiry(row) > from),
            resolve,
          ),
        }))
      : [
          {
            from: 0,
            title: resolve(msg("Agent activity")),
            detail: resolve(msg`Open ${{ app: "Supaterm" }} to refresh`),
          },
        ],
    url: input.home,
    rows: rows.filter((row) => isActivityResult(row.status) || others.includes(row)),
    stale: resolve(msg("Out of date")),
  };
}

/** Working rows read as out of date once the phone stops hearing from its hosts. */
export function agentActivityTimeline(
  { headlines, ...snapshot }: Omit<AgentActivitySnapshot, "checkedAt">,
  now: number,
) {
  const staleAt = now + agentActivityStaleMs;
  const dates = [...new Set([now, staleAt, ...headlines.map(({ from }) => from)])]
    .filter((date) => date >= now)
    .sort((a, b) => a - b);
  return dates.map((date) => {
    const { title = "", detail = "" } = headlines.findLast(({ from }) => from <= date) ?? {};
    const rows = snapshot.rows
      .filter((row) => resultExpiry(row) > date)
      .slice(0, shownRows)
      .map((row) =>
        date >= staleAt && (row.status === "working" || row.status === "starting")
          ? { ...row, status: "stale" as const, label: snapshot.stale }
          : row,
      );
    return { date: new Date(date), props: { ...snapshot, title, detail, rows } };
  });
}
