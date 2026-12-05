import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { createInboxReturnTracker } from "@supaterm/client-runtime/state/thread-inbox";
import type { EnvironmentId } from "@supaterm/contracts";
import { createContext, type ReactNode, use, useState, useSyncExternalStore } from "react";

import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useDelegatedUnderParent, useQuietSidebarThreadShells } from "../../state/entities";
import { useOfflineEnvironmentIds } from "../../state/environments";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { groupHomeThreads, type HomeThreadGroups } from "./homeThreads.logic";

type InboxReturnTracker = ReturnType<typeof createInboxReturnTracker>;

const NO_HIDDEN_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();

function observeHomeThreads(input: {
  readonly inboxReturns: InboxReturnTracker;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly hiddenEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly nowMs: number;
  // Unread: a grace that expires must regroup, so the tracker's version is an input.
  readonly inboxReturnsVersion: number;
}): HomeThreadGroups {
  return groupHomeThreads({
    threads: input.threads,
    delegatedUnderParent: input.delegatedUnderParent,
    hiddenEnvironmentIds: input.hiddenEnvironmentIds,
    now: new Date(input.nowMs).toISOString(),
    isWorking: input.inboxReturns.observe(input.threads).isWorking,
  });
}

const HomeThreadGroupsContext = createContext<HomeThreadGroups>({
  needsYou: [],
  working: [],
  finished: [],
  pullRequests: [],
});

export function HomeThreadGroupsProvider({ children }: { readonly children: ReactNode }) {
  const threads = useQuietSidebarThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const hideOfflineEnvironments = useClientSettings(
    (settings) => settings.sidebarHideOfflineEnvironments,
  );
  const offlineEnvironmentIds = useOfflineEnvironmentIds();
  const nowMinuteMs = useNowMinuteMs();
  const snoozeWakeAt = useSnoozeWakeClock(threads);
  // One tracker per visit: it only sees threads while Home is open, so a kept one would grant
  // the Working exit grace to a run that ended while Home was closed.
  const [inboxReturns] = useState(createInboxReturnTracker);
  const inboxReturnsVersion = useSyncExternalStore(
    inboxReturns.subscribe,
    inboxReturns.getSnapshot,
  );
  const groups = observeHomeThreads({
    inboxReturns,
    threads,
    delegatedUnderParent,
    hiddenEnvironmentIds: hideOfflineEnvironments ? offlineEnvironmentIds : NO_HIDDEN_ENVIRONMENTS,
    nowMs: Math.max(nowMinuteMs, snoozeWakeAt),
    inboxReturnsVersion,
  });
  return <HomeThreadGroupsContext value={groups}>{children}</HomeThreadGroupsContext>;
}

export function useHomeThreadGroups(): HomeThreadGroups {
  return use(HomeThreadGroupsContext);
}
