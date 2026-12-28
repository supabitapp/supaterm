import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ShellSnapshot } from "@supaterm/contracts/orchestrationV2";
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
import { activeAgents, needAttention, statusLabel } from "../lib/agentCountCopy";
import type { WidgetTheme } from "./widgetTheme";

const shownRows = 5;

export interface AgentActivityRow {
  id: string;
  thread: string;
  project: string;
  status: Extract<ActivityStatus, "approval" | "user_input" | "failed">;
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
}

export type AgentActivityEntry = Omit<AgentActivitySnapshot, "headlines"> & AgentActivityHeadline;

export interface AgentActivitySource {
  environmentId: EnvironmentId;
  snapshot: Pick<OrchestrationV2ShellSnapshot, "threads" | "projects"> | null;
}

function widgetActivity(snapshot: NonNullable<AgentActivitySource["snapshot"]>, now: number) {
  const byId = new Map(snapshot.threads.map((thread) => [thread.id, thread]));
  const titles = new Map(
    snapshot.projects
      .filter((project) => !project.archivedAt)
      .map((project) => [project.id, project.title]),
  );
  let working = 0;
  const rows = activityRows(snapshot.threads, (id) => byId.get(id), now).flatMap((row) => {
    const project = titles.get(row.thread.projectId);
    if (row.dismissed || project === undefined || row.status === "completed") return [];
    if (row.status === "working" || row.status === "starting") {
      working++;
      return [];
    }
    if (isActivityResult(row.status) && now - row.at >= activityResultRetentionMs) return [];
    return [{ thread: row.thread, project, status: row.status, at: row.at }];
  });
  return { working, rows };
}

export function liveActivityPreview(snapshot: AgentActivitySource["snapshot"], now: number) {
  if (!snapshot) return null;
  const { working, rows } = widgetActivity(snapshot, now);
  const { waiting, failed } = activityCounts(rows);
  if (!working && !waiting) return null;
  const shown = rows.slice(0, shownRows);
  const at = Math.floor(Math.max(0, ...shown.map((row) => row.at)) / 1000);
  return JSON.stringify({
    working,
    waiting,
    failed,
    at,
    rows: shown.map(({ thread, project, status, at: time }) =>
      compactActivityRow(
        { threadId: thread.id, thread: thread.title, project, status, at: time },
        at,
      ),
    ),
  });
}

export const resultExpiry = (row: AgentActivityRow) =>
  isActivityResult(row.status) ? row.at + activityResultRetentionMs : Infinity;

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
  let working = 0;
  for (const { environmentId, snapshot } of sources) {
    if (!snapshot) continue;
    live = true;
    const activity = widgetActivity(snapshot, now);
    working += activity.working;
    for (const { thread, project, status, at } of activity.rows) {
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
  const active = working ? resolve(activeAgents(working)) : "";
  return {
    state: !live ? "unavailable" : rows.length || working ? "active" : "idle",
    headlines: live
      ? starts.map((from) => {
          const attention = rows.filter((row) => resultExpiry(row) > from).length;
          return {
            from,
            title: !attention && active ? active : resolve(needAttention(attention)),
            detail: attention ? active : "",
          };
        })
      : [
          {
            from: 0,
            title: resolve(msg("Agent activity")),
            detail: resolve(msg`Open ${{ app: "Supaterm" }} to refresh`),
          },
        ],
    url: input.home,
    rows: rows.filter((row) => isActivityResult(row.status) || others.includes(row)),
  };
}

export function agentActivityTimeline(
  { headlines, ...snapshot }: Omit<AgentActivitySnapshot, "checkedAt">,
  now: number,
) {
  const dates = [...new Set([now, ...headlines.map(({ from }) => from)])]
    .filter((date) => date >= now)
    .sort((a, b) => a - b);
  return dates.map((date) => {
    const { title = "", detail = "" } = headlines.findLast(({ from }) => from <= date) ?? {};
    const rows = snapshot.rows.filter((row) => resultExpiry(row) > date).slice(0, shownRows);
    return { date: new Date(date), props: { ...snapshot, title, detail, rows } };
  });
}
