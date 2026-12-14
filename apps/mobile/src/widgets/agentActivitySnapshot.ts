import type { EnvironmentId, OrchestrationV2ShellSnapshot } from "@supaterm/contracts";
import {
  type ActivityStatus,
  activityRows,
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
    const byId = new Map(snapshot.threads.map((thread) => [thread.id, thread]));
    const archived = new Set(
      snapshot.projects.flatMap((project) => (project.archivedAt ? [project.id] : [])),
    );
    const titles = new Map(snapshot.projects.map((project) => [project.id, project.title]));
    for (const row of activityRows(snapshot.threads, (id) => byId.get(id), now)) {
      if (row.dismissed || archived.has(row.thread.projectId) || !titles.has(row.thread.projectId))
        continue;
      if (isActivityResult(row.status) && now - row.at > activityResultRetentionMs) continue;
      rows.push({
        id: `${environmentId}/${row.thread.id}`,
        thread: row.thread.title,
        project: titles.get(row.thread.projectId) ?? "",
        status: row.status,
        label: statusLabel(row.status, resolve),
        url: input.threadUrl(environmentId, row.thread.id),
        at: row.at,
      });
    }
  }
  rows.sort(compareActivity);
  const working = rows.filter((row) => row.status === "working" || row.status === "starting");
  const waiting = rows.filter((row) => row.status === "approval" || row.status === "user_input");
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
        : waiting.length
          ? attention(waiting.length)
          : working.length
            ? count(working.length)
            : state === "idle"
              ? resolve(msg("No active agents"))
              : (rows[0]?.label ?? ""),
    detail:
      state === "unavailable"
        ? resolve(msg`Open ${{ app: "Supaterm" }} to refresh`)
        : waiting.length && working.length
          ? count(working.length)
          : "",
    url: input.home,
    rows: rows.slice(0, shownRows),
    working: working.length,
    waiting: waiting.length,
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
