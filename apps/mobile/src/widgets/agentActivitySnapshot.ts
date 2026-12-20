import type { EnvironmentId } from "@supaterm/contracts";
import {
  type ActivityStatus,
  activityCounts,
  compareActivity,
} from "@supaterm/shared/mobileActivity";
import {
  type AgentActivitySource,
  shownRows,
  visibleActivityRows,
} from "../features/push/liveActivityPreview";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import type { WidgetTheme } from "./widgetTheme";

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
