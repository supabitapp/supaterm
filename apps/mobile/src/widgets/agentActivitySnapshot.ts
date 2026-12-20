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
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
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

export interface AgentActivitySnapshot {
  theme?: WidgetTheme;
  state: "active" | "idle" | "unavailable";
  title: string;
  detail: string;
  url: string;
  rows: AgentActivityRow[];
  working: number;
  waiting: number;
  checkedAt: number;
  stale: string;
}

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
      return resolve(msg("Done"));
    case "failed":
      return resolve(msg("Failed"));
    case "starting":
      return resolve(msg("Connecting"));
    case "working":
      return resolve(msg("Working"));
  }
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
  const { working, waiting } = activityCounts(rows);
  const count = (value: number) =>
    resolve(
      msg`${plural({ count: value }, { one: part`${{ count: value }} active agent`, other: part`${{ count: value }} active agents` })}`,
    );
  const attention = (value: number) =>
    resolve(
      msg`${plural({ count: value }, { one: part`${{ count: value }} needs attention`, other: part`${{ count: value }} need attention` })}`,
    );
  const state = !live ? "unavailable" : rows.length ? "active" : "idle";
  return {
    state,
    title:
      state === "unavailable"
        ? resolve(msg("Agent activity"))
        : waiting
          ? attention(waiting)
          : working
            ? count(working)
            : state === "idle"
              ? resolve(msg("No active agents"))
              : (rows[0]?.label ?? ""),
    detail:
      state === "unavailable"
        ? resolve(msg`Open ${{ app: "Supaterm" }} to refresh`)
        : waiting && working
          ? count(working)
          : "",
    url: input.home,
    rows: rows.slice(0, shownRows),
    working,
    waiting,
    stale: resolve(msg("Out of date")),
  };
}

/** Working rows read as out of date once the phone stops hearing from its hosts. */
export function agentActivityTimeline(
  snapshot: Omit<AgentActivitySnapshot, "checkedAt">,
  now: number,
) {
  const staleAt = now + agentActivityStaleMs;
  const expiries = snapshot.rows.flatMap((row) =>
    isActivityResult(row.status) ? [row.at + activityResultRetentionMs] : [],
  );
  const dates = [...new Set([now, staleAt, ...expiries])]
    .filter((date) => date >= now)
    .sort((a, b) => a - b);
  return dates.map((date) => ({
    date: new Date(date),
    props: {
      ...snapshot,
      rows: snapshot.rows.flatMap((row) =>
        isActivityResult(row.status)
          ? row.at + activityResultRetentionMs > date
            ? [row]
            : []
          : [
              date >= staleAt && (row.status === "working" || row.status === "starting")
                ? { ...row, label: snapshot.stale }
                : row,
            ],
      ),
    },
  }));
}
