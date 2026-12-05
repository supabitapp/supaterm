import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { createInboxReturnTracker } from "@supaterm/client-runtime/state/thread-inbox";
import { createContext, type ReactNode, use, useSyncExternalStore } from "react";

import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietSidebarThreadShells } from "../../state/entities";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { groupHomeThreads, type HomeThreadGroups } from "./homeThreads.logic";

// Home keeps its own tracker: sharing the sidebar's would let either list drop the other's grace.
const homeInboxReturns = createInboxReturnTracker();

function observeHomeThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly nowMs: number;
  // Unread: a grace that expires must regroup, so the tracker's version is an input.
  readonly inboxReturnsVersion: number;
}): HomeThreadGroups {
  return groupHomeThreads({
    threads: input.threads,
    delegatedUnderParent: input.delegatedUnderParent,
    now: new Date(input.nowMs).toISOString(),
    isWorking: homeInboxReturns.observe(input.threads).isWorking,
  });
}

const HomeThreadGroupsContext = createContext<HomeThreadGroups | null>(null);

export function HomeThreadGroupsProvider({ children }: { readonly children: ReactNode }) {
  const threads = useQuietSidebarThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const nowMinuteMs = useNowMinuteMs();
  const snoozeWakeAt = useSnoozeWakeClock(threads);
  const inboxReturnsVersion = useSyncExternalStore(
    homeInboxReturns.subscribe,
    homeInboxReturns.getSnapshot,
  );
  const groups = observeHomeThreads({
    threads,
    delegatedUnderParent,
    nowMs: Math.max(nowMinuteMs, snoozeWakeAt),
    inboxReturnsVersion,
  });
  return <HomeThreadGroupsContext value={groups}>{children}</HomeThreadGroupsContext>;
}

export function useHomeThreadGroups(): HomeThreadGroups {
  const groups = use(HomeThreadGroupsContext);
  if (groups === null) throw new Error("Home widgets render inside HomeThreadGroupsProvider.");
  return groups;
}
