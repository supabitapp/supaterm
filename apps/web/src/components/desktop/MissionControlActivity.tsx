import { useAtomValue } from "@effect/atom-react";
import { deadlineStore } from "@supaterm/client-runtime/clock";
import type { EnvironmentId } from "@supaterm/contracts";
import { activityCounts, activityRows, threadActivity } from "@supaterm/shared/mobileActivity";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { msg, useMessages } from "gt-react";
import { useEffect } from "react";

import { environmentSnapshotAtom, liveShellEnvironmentIdsAtom } from "../../state/shell";

const environmentActivity = Atom.family((id: EnvironmentId) => {
  const source = Atom.withEquality(
    environmentSnapshotAtom(id),
    (a, b) => a?.threads === b?.threads && a?.projects === b?.projects,
  );
  return Atom.make((get) => {
    const snapshot = get(source);
    if (!snapshot) return { working: 0, waiting: 0 };
    const now = Date.now();
    let nextWake = Infinity;
    const live = snapshot.threads.filter((thread) => {
      if (thread.archivedAt || thread.deletedAt) return false;
      const state = threadActivity(thread);
      return state !== null && state.kind !== "result";
    });
    if (!live.length) return { working: 0, waiting: 0 };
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
    const rows = activityRows(live, (id) => threads.get(id), now);
    return activityCounts(rows.filter(({ thread }) => projects.has(thread.projectId)));
  });
});

const activity = Atom.withEquality(
  Atom.make((get) => {
    let working = 0;
    let waiting = 0;
    for (const id of get(liveShellEnvironmentIdsAtom)) {
      const counts = get(environmentActivity(id));
      working += counts.working;
      waiting += counts.waiting;
    }
    return { working, waiting };
  }),
  (a, b) => a.working === b.working && a.waiting === b.waiting,
);

export function MissionControlActivity() {
  const { working, waiting } = useAtomValue(activity);
  const m = useMessages();
  const workingLabel = m(msg("Working"));
  const waitingLabel = m(msg("Needs attention"));
  const publish = window.desktopBridge?.setMissionControlActivity;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes live counts to the native Mission Control thumbnail
  useEffect(() => {
    void publish?.({ working, waiting, workingLabel, waitingLabel }).catch(() => undefined);
  }, [publish, working, waiting, workingLabel, waitingLabel]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the thumbnail when the authenticated shell unmounts
  useEffect(
    () => () => {
      void publish?.(null).catch(() => undefined);
    },
    [publish],
  );
  return null;
}
