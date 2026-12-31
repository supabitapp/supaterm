import { foldSearchText } from "@supaterm/shared/path";
import { useAtomValue } from "@effect/atom-react";
import {
  localDayStartMs,
  type InboxGrouping,
} from "@supaterm/client-runtime/state/thread-grouping";
import { withoutOfflineEnvironmentThreads } from "@supaterm/client-runtime/state/presentation";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import type { OlderDoneScope } from "@supaterm/client-runtime/state/threads";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SidebarThreadGrouping } from "@supaterm/contracts/settings";
import type { SnoozePresetSetting } from "@supaterm/contracts/settings";
import { useLocale, useMessages } from "gt-react-native";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { searchThreadShellsAtom, steadyNavigationThreadShellsAtom } from "../../state/threads";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useOlderDoneShelf, useOlderDoneShelfGrowth } from "../../state/olderDoneShelf";
import { offlineEnvironmentIdsAtom } from "../../state/presentation";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  buildThreadListItems,
  buildThreadListRowItems,
  resolveThreadListSnoozePresetsByEnvironment,
  threadListInboxReturns,
  threadListLayoutTime,
  threadListMinute,
  type ThreadListMessageMatches,
} from "./threadList";

/**
 * Screens' select handlers read the content-only key set; a fresh one per list rebuild gave
 * every row a new handler whenever any thread shell changed. Keyed by a string, the set keeps
 * its identity until its keys change.
 */
function useKeySet(newlineSeparatedKeys: string): ReadonlySet<string> {
  return useMemo(
    () => new Set(newlineSeparatedKeys.length === 0 ? [] : newlineSeparatedKeys.split("\n")),
    [newlineSeparatedKeys],
  );
}

export function useThreadListSnoozePresets(
  settings: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
) {
  const resolve = useMessages();
  const locale = useLocale();
  const minute = threadListMinute(now);
  const presetsByEnvironment = useMemo(
    () => resolveThreadListSnoozePresetsByEnvironment(settings, minute, resolve, locale),
    [settings, minute, resolve, locale],
  );
  return { locale, minute, presetsByEnvironment };
}

type LayoutInput = Parameters<typeof buildThreadListItems>[0];

const NO_PENDING_TASKS: ReadonlyArray<PendingNewTask> = [];
const NO_LISTED_DONE: ReadonlyArray<EnvironmentThreadShell> = [];
const NO_HIDDEN_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();

/**
 * The React Compiler drops unread dependencies, so pass the expired-grace version through
 * this call to keep inbox updates tied to its subscription.
 */
function observeInbox(
  threads: Parameters<typeof threadListInboxReturns.observe>[0],
  _expiredGraceVersion: number,
) {
  return threadListInboxReturns.observe(threads);
}

/**
 * Home's and the iPad sidebar's thread list, so both keep the same partition. Shelf callbacks
 * prevent compiler caching across the whole derivation, so each stage keeps its own memo
 * boundary to preserve the list's identity during unrelated navigation renders.
 */
export function useThreadList(input: {
  readonly grouping: SidebarThreadGrouping;
  readonly groupingProjects: InboxGrouping["projects"];
  readonly groupingEnvironmentLabels: InboxGrouping["environmentLabels"];
  readonly threads: LayoutInput["threads"];
  readonly hideOfflineEnvironments: boolean;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: NonNullable<LayoutInput["projectRefs"]> | null;
  readonly searchQuery: string;
  /** Threads that match the search by content, keyed like `threadSearchMatchKey`. */
  readonly searchMatches: ThreadListMessageMatches;
  readonly newestFirst?: boolean;
  readonly projectTitleByKey?: LayoutInput["projectTitleByKey"];
  readonly environmentLabelById?: LayoutInput["environmentLabelById"];
  readonly pendingOrder: LayoutInput["pendingOrder"];
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly loadedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly doneLimit: number;
  readonly now: string;
  readonly shelfPreferencesLoaded: boolean;
  readonly pinnedShelfExpanded: boolean;
  readonly activeShelfExpanded: boolean;
  readonly workingShelfExpanded: boolean;
  readonly snoozedShelfExpanded: boolean;
  readonly collapsedGroups: readonly string[];
  readonly toggledGroupKeys?: ReadonlySet<string>;
  readonly doneShelfExpanded: boolean;
  readonly selectedThreadKey: string | null;
}) {
  // Rows hold resolved text, so two builds of an unchanged row compare equal; a language switch rebuilds them.
  const messages = useMessages();
  const { threads } = input;
  const layoutTime = useMemo(
    () => threadListLayoutTime({ threads, now: input.now, searchQuery: input.searchQuery }),
    [threads, input.now, input.searchQuery],
  );
  // A thread can stop working when the threads change, or when its exit grace expires.
  const inboxVersion = useSyncExternalStore(
    threadListInboxReturns.subscribe,
    threadListInboxReturns.getSnapshot,
  );
  const inbox = useMemo(() => observeInbox(threads, inboxVersion), [threads, inboxVersion]);
  const offlineEnvironmentIds = useAtomValue(offlineEnvironmentIdsAtom);
  const hiddenEnvironmentIds = input.hideOfflineEnvironments
    ? offlineEnvironmentIds
    : NO_HIDDEN_ENVIRONMENTS;
  const listedThreads = useMemo(
    () => withoutOfflineEnvironmentThreads(threads, hiddenEnvironmentIds, input.selectedThreadKey),
    [threads, hiddenEnvironmentIds, input.selectedThreadKey],
  );
  // Older done threads load in pages; the shelf lists them only as far as they are loaded.
  const scopes = useMemo(
    () =>
      olderDoneScopes(
        {
          environmentId: input.environmentId,
          projectRefs: input.projectRefs,
          loadedEnvironmentIds: input.loadedEnvironmentIds,
        },
        hiddenEnvironmentIds,
      ),
    [input.environmentId, input.projectRefs, input.loadedEnvironmentIds, hiddenEnvironmentIds],
  );
  const olderDoneShelf = useOlderDoneShelf({
    scopes,
    expanded: input.doneShelfExpanded,
    // A search lists only matches, so the shelf would page forever; loaded pages stay.
    visibleCount: input.searchQuery.trim().length === 0 ? input.doneLimit : 0,
  });
  const { isListed, unloadedCount } = olderDoneShelf;
  const pendingTasks = useMemo(() => {
    const scopedProjectKeys =
      input.projectRefs === null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    const searchQuery = foldSearchText(input.searchQuery.trim());
    return input.pendingTasks.filter(
      (pendingTask) =>
        (input.environmentId === null || pendingTask.environmentId === input.environmentId) &&
        (scopedProjectKeys === null ||
          scopedProjectKeys.has(
            scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
          )) &&
        (searchQuery.length === 0 || foldSearchText(pendingTask.title).includes(searchQuery)),
    );
  }, [input.projectRefs, input.searchQuery, input.pendingTasks, input.environmentId]);
  // Typing in a draft changes the tasks, so the layout only follows them where it places them:
  // in groups, outside a search.
  const groupedPendingTasks =
    input.grouping !== "none" && input.searchQuery.trim().length === 0
      ? pendingTasks
      : NO_PENDING_TASKS;
  const todayStartMs = localDayStartMs(Date.parse(input.now));
  // Done threads remain live shells; archived threads stay hidden.
  const buildLayout = useCallback(
    (
      rows: LayoutInput["threads"],
      selectedThreadKey: string | null,
      now: string,
      placement: typeof inbox,
    ) =>
      buildThreadListItems({
        grouping:
          input.grouping === "none"
            ? null
            : {
                by: input.grouping,
                projects: input.groupingProjects,
                environmentLabels: input.groupingEnvironmentLabels,
                todayStartMs,
              },
        pendingTasks: groupedPendingTasks,
        pendingOrder: input.pendingOrder,
        threads: rows,
        environmentId: input.environmentId,
        projectRefs: input.projectRefs,
        searchQuery: input.searchQuery,
        messageMatches: input.searchMatches,
        newestFirst: input.newestFirst ?? false,
        ...(input.projectTitleByKey === undefined
          ? {}
          : { projectTitleByKey: input.projectTitleByKey }),
        ...(input.environmentLabelById === undefined
          ? {}
          : { environmentLabelById: input.environmentLabelById }),
        queuedThreadKeys: input.queuedThreadKeys,
        doneLimit: input.doneLimit,
        isListedDone: isListed,
        unloadedDoneCount: unloadedCount(
          rows.filter(
            (thread) =>
              thread.archivedAt === null &&
              scopes.some(
                (scope) =>
                  scope.environmentId === thread.environmentId &&
                  (scope.projectIds === null || scope.projectIds.includes(thread.projectId)),
              ),
          ),
        ),
        now,
        pinnedShelfExpanded: input.pinnedShelfExpanded,
        activeShelfExpanded: input.activeShelfExpanded,
        workingShelfExpanded: input.workingShelfExpanded,
        snoozedShelfExpanded: input.snoozedShelfExpanded,
        collapsedGroups: input.collapsedGroups,
        toggledGroupKeys: input.toggledGroupKeys,
        inboxReturnAt: placement.returnedAt,
        isWorking: placement.isWorking,
        doneShelfExpanded: input.doneShelfExpanded,
        selectedThreadKey,
      }),
    [
      input.grouping,
      input.groupingProjects,
      input.groupingEnvironmentLabels,
      todayStartMs,
      groupedPendingTasks,
      input.pendingOrder,
      input.environmentId,
      input.projectRefs,
      input.searchQuery,
      input.searchMatches,
      input.newestFirst,
      input.projectTitleByKey,
      input.environmentLabelById,
      input.queuedThreadKeys,
      input.doneLimit,
      isListed,
      unloadedCount,
      scopes,
      input.pinnedShelfExpanded,
      input.activeShelfExpanded,
      input.workingShelfExpanded,
      input.snoozedShelfExpanded,
      input.collapsedGroups,
      input.toggledGroupKeys,
      input.doneShelfExpanded,
    ],
  );
  const layout = useMemo(
    () => buildLayout(listedThreads, input.selectedThreadKey, layoutTime, inbox),
    [buildLayout, listedThreads, input.selectedThreadKey, layoutTime, inbox],
  );
  const readNavigationRows = (key: string) => {
    const rows = appAtomRegistry.get(
      input.searchQuery.trim() ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
    );
    if (rows === threads && input.selectedThreadKey === key) return layout.items;
    return buildLayout(
      withoutOfflineEnvironmentThreads(rows, hiddenEnvironmentIds, key),
      key,
      new Date().toISOString(),
      threadListInboxReturns.observe(rows),
    ).items;
  };
  const olderDoneFailed = useOlderDoneShelfGrowth(
    olderDoneShelf,
    layout.kind === "shelves" ? layout.listedDoneThreads : NO_LISTED_DONE,
  );
  const contentOnlyThreadKeys = useKeySet([...layout.contentOnlyThreadKeys].sort().join("\n"));
  const olderDoneState = olderDoneShelf.loading
    ? ("loading" as const)
    : olderDoneFailed
      ? ("failed" as const)
      : undefined;
  const items = useMemo(
    () =>
      buildThreadListRowItems({
        ...layout,
        pendingTasks,
        pinnedShelfExpanded: input.pinnedShelfExpanded,
        activeShelfExpanded: input.activeShelfExpanded,
        workingShelfExpanded: input.workingShelfExpanded,
        snoozedShelfExpanded: input.snoozedShelfExpanded,
        doneShelfExpanded: input.doneShelfExpanded,
        snoozeLabelNow: threadListMinute(input.now),
        queuedThreadKeys: input.queuedThreadKeys,
        shelfPreferencesLoading: !input.shelfPreferencesLoaded,
        ...(olderDoneState === undefined ? {} : { olderDoneState }),
        resolve: messages,
      }),
    [
      layout,
      pendingTasks,
      input.pinnedShelfExpanded,
      input.activeShelfExpanded,
      input.workingShelfExpanded,
      input.snoozedShelfExpanded,
      input.doneShelfExpanded,
      input.now,
      input.queuedThreadKeys,
      input.shelfPreferencesLoaded,
      olderDoneState,
      messages,
    ],
  );
  return {
    layout,
    items,
    readNavigationRows,
    contentOnlyThreadKeys,
    olderDoneShelf,
    olderDoneFailed,
  };
}

/** The list's scope per environment: its projects there, or every project. */
function olderDoneScopes(
  input: {
    readonly environmentId: EnvironmentId | null;
    readonly projectRefs: LayoutInput["projectRefs"];
    readonly loadedEnvironmentIds: ReadonlySet<EnvironmentId>;
  },
  hiddenEnvironmentIds: ReadonlySet<EnvironmentId>,
): ReadonlyArray<OlderDoneScope> {
  const environmentIds = (
    input.environmentId === null ? [...input.loadedEnvironmentIds] : [input.environmentId]
  ).filter((environmentId) => !hiddenEnvironmentIds.has(environmentId));
  return environmentIds.flatMap((environmentId): ReadonlyArray<OlderDoneScope> => {
    if (input.projectRefs == null) return [{ environmentId, projectIds: null }];
    const projectIds = input.projectRefs.flatMap((ref) =>
      ref.environmentId === environmentId ? [ref.projectId] : [],
    );
    return projectIds.length === 0 ? [] : [{ environmentId, projectIds }];
  });
}
