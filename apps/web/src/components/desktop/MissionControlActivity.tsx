import { useAtomValue } from "@effect/atom-react";
import { deadlineStore } from "@supaterm/client-runtime/clock";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { placePinnedGroups } from "@supaterm/client-runtime/state/thread-groups";
import {
  hasUnseenCompletion,
  resolveThreadRowShownStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { MissionControlActivity as Activity } from "@supaterm/contracts/ipc";
import { activityCounts, activityRows, threadActivity } from "@supaterm/shared/mobileActivity";
import { monitorHoldsWakeCompletion } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import { msg, plural, useMessages } from "gt-react";
import { useEffect } from "react";

import { environmentProjects } from "../../state/projects";
import {
  allEnvironmentProjectSnapshotsReadyAtom,
  environmentSnapshotAtom,
  liveShellEnvironmentIdsAtom,
} from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { resolveSidebarThreadSection } from "../Sidebar.logic";

const activeUnread = Atom.make((get) => {
  const environments = get(liveShellEnvironmentIdsAtom);
  const now = new Date().toISOString();
  let nextWake = Infinity;
  const pinned: EnvironmentThreadShell[] = [];
  const unread: EnvironmentThreadShell[] = [];
  for (const thread of get(environmentThreadShells.navigationThreadShellsAtom)) {
    if (!environments.has(thread.environmentId)) continue;
    const section = resolveSidebarThreadSection(thread, now);
    if (section === "snoozed" && thread.snoozedUntil) {
      nextWake = Math.min(nextWake, Date.parse(thread.snoozedUntil));
      continue;
    }
    if (section === "pinned" && thread.group) pinned.push(thread);
    if (
      section !== "active" ||
      resolveThreadRowShownStatus(thread) !== "ready" ||
      !hasUnseenCompletion(thread) ||
      monitorHoldsWakeCompletion(thread.source)
    )
      continue;
    const projects = get(environmentProjects.environmentProjectIndexAtom(thread.environmentId));
    const project = projects.get(thread.projectId);
    if (project && !project.archivedAt) unread.push(thread);
  }
  if (Number.isFinite(nextWake)) {
    get.addFinalizer(deadlineStore(nextWake).subscribe(() => get.refreshSelf()));
  }
  placePinnedGroups(pinned, unread);
  return unread.length;
});

const idle = { working: 0, waiting: 0, hasApproval: false };

const environmentActivity = Atom.family((id: EnvironmentId) => {
  const source = Atom.withEquality(
    environmentSnapshotAtom(id),
    (a, b) => a?.threads === b?.threads && a?.projects === b?.projects,
  );
  return Atom.make((get) => {
    const snapshot = get(source);
    if (!snapshot) return idle;
    const now = Date.now();
    let nextWake = Infinity;
    const live = snapshot.threads.filter((thread) => {
      const state = threadActivity(thread);
      return state !== null && state.kind !== "result";
    });
    if (!live.length) return idle;
    const threads = new Map(
      snapshot.threads.map((thread) => {
        if (thread.snoozedUntil) {
          const wake = DateTime.toEpochMillis(thread.snoozedUntil);
          if (wake > now) nextWake = Math.min(nextWake, wake);
        }
        return [thread.id, thread] as const;
      }),
    );
    if (Number.isFinite(nextWake)) {
      get.addFinalizer(deadlineStore(nextWake).subscribe(() => get.refreshSelf()));
    }
    const projects = new Set(snapshot.projects.filter((p) => !p.archivedAt).map((p) => p.id));
    const rows = activityRows(live, (id) => threads.get(id), now).filter(({ thread }) =>
      projects.has(thread.projectId),
    );
    const { working, waiting } = activityCounts(rows);
    const hasApproval = rows.some(({ waits }) => waits.some((wait) => wait.status === "approval"));
    return { working, waiting, hasApproval };
  });
});

const activity = Atom.withEquality(
  Atom.make((get) => {
    let working = 0;
    let waiting = 0;
    let hasApproval = false;
    const environments = get(liveShellEnvironmentIdsAtom);
    if (!environments.size) return null;
    for (const id of environments) {
      const counts = get(environmentActivity(id));
      working += counts.working;
      waiting += counts.waiting;
      hasApproval ||= counts.hasApproval;
    }
    const secondaryCount = waiting || get(activeUnread);
    if (!working && !secondaryCount && !get(allEnvironmentProjectSnapshotsReadyAtom)) return null;
    const secondaryKind: Activity["secondaryKind"] = hasApproval
      ? "approval"
      : waiting
        ? "input"
        : "unread";
    return { working, secondaryCount, secondaryKind };
  }),
  (a, b) =>
    a?.working === b?.working &&
    a?.secondaryCount === b?.secondaryCount &&
    a?.secondaryKind === b?.secondaryKind,
);

export function MissionControlActivity() {
  const counts = useAtomValue(activity);
  const m = useMessages();
  const workingLabel = counts?.working ? m(msg("Working")) : m(msg("All idle"));
  const secondaryLabel =
    counts?.secondaryKind === "unread"
      ? m(msg("Unread"))
      : m(
          msg`${plural({ count: counts?.secondaryCount ?? 0 }, { one: "Needs you", other: "Need you" })}`,
        );
  const publish = window.desktopBridge?.setMissionControlActivity;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes live counts to the native Mission Control thumbnail
  useEffect(() => {
    void publish?.(counts && { ...counts, workingLabel, secondaryLabel }).catch(() => undefined);
  }, [publish, counts, workingLabel, secondaryLabel]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the thumbnail when the authenticated shell unmounts
  useEffect(
    () => () => {
      void publish?.(null).catch(() => undefined);
    },
    [publish],
  );
  return null;
}
