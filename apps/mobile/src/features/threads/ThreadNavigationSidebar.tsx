import { useLinkedEnvironments } from "../../state/peerLinks";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  createListedThreadGroupsCache,
  createThreadGroupDestinationsCache,
} from "@supaterm/client-runtime/state/thread-groups";
import { useActiveNewTask } from "../../state/active-new-task";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useWorkspaceThreadList } from "./useWorkspaceThreadList";
import { useThreadListSnoozePresets } from "./useThreadList";
import { useSidebarRowThreadKey } from "./useSidebarRowThreadKey";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { pickableProjectGroups } from "@supaterm/client-runtime/state/project-grouping";
import {
  useAppearancePreferences,
  useAndroidFloatingTabs,
} from "../settings/appearance/AppearancePreferencesProvider";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import { threadSearchMatchKey } from "@supaterm/client-runtime/state/thread-search";
import {
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@supaterm/client-runtime/state/thread-selection";
import type { OpenThread } from "../home/HostPressurePill";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated from "react-native-reanimated";
import { useThreadListMotion } from "./use-thread-list-motion";
import { useAtomValue } from "@effect/atom-react";
import { use, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Platform, StyleSheet, View } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { FLOATING_TABS } from "../layout/workspace/floating-workspace-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useThreadListShelfPreferences } from "./use-thread-list-shelf-preferences";
import { useThreadListNow } from "./use-thread-list-now";
import { usePendingThreadOrder } from "../../state/thread-order";
import { threadListEnvironmentsAtom, threadListSnoozePresetsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import {
  useLaunchingThreads,
  usePendingNewTasks,
  type PendingNewTask,
} from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useWorkspaceState } from "../../state/workspace";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import { useThreadListSearchMatches } from "./useThreadListSearchMatches";
import { useHomeListOptions } from "../home/home-list-options";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  buildHomeListFilterMenuItems,
  homeListFilterEnvironments,
} from "../home/home-list-filter-menu";
import { settleLaunchSplashHomeRows, useLaunchSplashHold } from "../home/home-launch-splash";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { WorkspaceSidebarColumn } from "../layout/workspace/WorkspaceSidebarColumn";
import {
  buildHomeProjectScopes,
  findHomeProjectScope,
  homeProjectDisplayLookups,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "../home/homeThreadList";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import { useThreadListActions } from "../home/useThreadListActions";
import { useFabScroll } from "../home/FabScrollContext";
import { useThreadRowLayout, useThreadRows, useThreadSwipes } from "./thread-row-layout";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import {
  ThreadListPendingRow,
  ThreadListRow,
  ThreadListDoneShelfHeader,
  ThreadListSnoozedShelfHeader,
  ThreadListShowMoreRow,
  ThreadListPinnedShelfHeader,
  ThreadListActiveShelfHeader,
  ThreadListGroupHeader,
  ThreadListDivider,
  ThreadListThreadGroupHeader,
  ThreadListWorkingShelfHeader,
} from "./thread-list-items";
import { useThreadRowProviderInstanceResolver } from "./thread-provider-instance";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { ThreadPrDemandProvider } from "../../state/thread-pr-demand";
import { showMoreOlderDone } from "../../state/olderDoneShelf";
import {
  threadGroupHeadingPermissions,
  threadListRowsAreEqual,
  THREAD_LIST_DONE_INITIAL_COUNT,
  THREAD_LIST_DONE_PAGE_COUNT,
  type ThreadListRowItem,
} from "./threadList";
import { ThreadJumpHintBadge } from "../keyboard/ThreadJumpHintBadge";
import { useThreadListScrollAnchor } from "./thread-list-scroll-anchor";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { RecentSearchList } from "../home/RecentSearchList";
import { useRememberThreadSearch } from "../home/useThreadSearchHistory";
import { useGT, useMessages } from "gt-react-native";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useThreadListSelection } from "./ThreadListSelectionBar";

/** The sidebar list: flat v2 rows with queued tasks spliced in, plus a
    done "Show more" pager row. */
type SidebarListItem = ThreadListRowItem;

interface ThreadNavigationSidebarProps {
  readonly width: number;
  readonly visible: boolean;
  readonly selectedThreadKey: string | null;
  readonly onOpenSettings: () => void;
  readonly onOpenEnvironmentSettings: () => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
  readonly onNewThreadInGroup: (group: ThreadGroup, projectRef: ScopedProjectRef) => void;
  readonly onOpenPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThread: OpenThread;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onRequestVisibility: () => void;
  readonly searchQuery: string;
}

export function ThreadNavigationSidebar(props: ThreadNavigationSidebarProps) {
  return (
    <ThreadPrDemandProvider visible={props.visible}>
      <WorkspaceSidebarColumn width={props.width}>
        <ThreadNavigationSidebarPane {...props} />
      </WorkspaceSidebarColumn>
    </ThreadPrDemandProvider>
  );
}

function ThreadNavigationSidebarPane(props: ThreadNavigationSidebarProps) {
  const rememberSearch = useRememberThreadSearch();
  const [searchActive, setSearchActive] = useState(false);
  const rowLayout = useThreadRowLayout();
  const { rows: threadRows, setRows: setThreadRows } = useThreadRows();
  const threadSwipes = useThreadSwipes();
  const messages = useMessages();
  const resolveMessage = useMessages();
  const gt = useGT();
  const workspace = useWorkspaceTabs();
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const drawerColor = materialTheme["--color-drawer"];

  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  const projects = useProjects();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const searching = props.searchQuery.trim().length > 0;
  // The workspace keeps a hidden sidebar mounted. Search results read live rows, so the held
  // list is off screen and catches up meanwhile.
  useThreadListOnScreen(tabActive && props.visible && !searching);
  const threads = useAtomValueWhileVisible(
    searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
    tabActive,
  );
  const selectedThreadKey = useSidebarRowThreadKey(props.selectedThreadKey);
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const environmentLabelsById = useSavedEnvironmentLabels();
  const listRef = useRef<LegendListRef>(null);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const sidebarScrollGesture = useNativeGesture();
  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    markThreadDone,
    snoozeThread,
    unsnoozeThread,
    reopenThread,
    pinThread,
    unpinThread,
    setThreadAutoMarkDone,
    renameThread,
    regenerateThreadTitle,
  } = threadListActions;
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const pendingTasks = usePendingNewTasks();
  const launchingThreads = useLaunchingThreads(threads);
  const activeNewTask = useActiveNewTask();
  const queuedThreadKeys = useQueuedThreadKeys();
  const selectDetail = useSelectWorkspaceDetail();
  const { confirmDeletePendingTask } = usePendingTaskListActions((params) =>
    selectDetail({ name: "Thread", params }),
  );
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const environments = homeListFilterEnvironments(
    workspaceEnvironments,
    listEnvironments.machineByEnvironmentId,
  );
  const draftEnvironment =
    workspaceEnvironments.find(({ environmentId }) =>
      props.selectedThreadKey?.startsWith(`${environmentId}:`),
    )?.environmentId ?? null;
  const linkedEnvironments = useLinkedEnvironments(draftEnvironment);
  const availableEnvironmentIds = new Set(
    environments.map((environment) => environment.environmentId),
  );
  const {
    options,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    resetScope,
    setThreadGrouping,
    setHideOfflineEnvironments,
  } = useHomeListOptions(availableEnvironmentIds);
  const searchEnvironmentIds =
    options.selectedEnvironmentId === null
      ? workspaceEnvironments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : workspaceEnvironments.some(
            (environment) =>
              environment.environmentId === options.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [options.selectedEnvironmentId]
        : [];
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: options.selectedEnvironmentId,
          projectGroupingMode: options.projectGroupingMode,
        },
        messages,
      ),
    [projects, options.selectedEnvironmentId, options.projectGroupingMode, messages],
  );
  const projectFilterOptions = pickableProjectGroups(
    sortHomeProjectScopes({
      scopes: projectScopes,
      threads,
      pendingTasks: [],
      projectSortOrder: "updated_at",
    }),
  ).map((scope) => ({
    key: scope.key,
    label: scope.title,
    offline: scope.offline,
  }));
  const projectIconFallbacksByKey = useMemo(
    () => homeProjectIconFallbacksByKey(projectScopes),
    [projectScopes],
  );
  const projectDisplay = useMemo(
    () => homeProjectDisplayLookups(projects, projectScopes),
    [projects, projectScopes],
  );
  const projectDisplayNameByKey = projectDisplay.names;
  const selectedProjectScope = resolveHomeProjectFilterScope(projectScopes, projects, options);
  // This map reaches LegendList's extraData, which re-renders every row whenever it changes
  // identity; the hook keeps it stable.
  const {
    sort: searchSort,
    search: threadSearch,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    environmentLabelById: searchEnvironmentLabelById,
  } = useThreadListSearchMatches({
    searchActive: props.visible && searchActive,
    threads,
    projects,
    projectDisplayNameByKey,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: selectedProjectScope?.projectRefs ?? null,
    query: props.searchQuery,
    selectedThreadKey,
  });
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const projectByKey = useMemo(() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  }, [projects]);

  const [noticeClearance, setNoticeClearance] = useState(0);
  // Thread List v2 (beta) support — same model as the compact Home list
  // (HomeScreen.tsx): flat creation-order card block + done recency tail.
  // The done tail renders in pages; expansion resets when the filter
  // context changes so environment/search flips never inherit a deep page.
  const [doneVisibleCount, setDoneVisibleCount] = useState(THREAD_LIST_DONE_INITIAL_COUNT);
  const listActive = tabActive && props.visible;
  const doneResetKey = `${options.selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastDoneResetKey, setLastDoneResetKey] = useState(doneResetKey);
  const resetSelection = lastDoneResetKey !== doneResetKey;
  if (resetSelection) {
    setLastDoneResetKey(doneResetKey);
    setDoneVisibleCount(THREAD_LIST_DONE_INITIAL_COUNT);
  }
  const effectiveSelection =
    (resetSelection || !listActive) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) {
    setSelection(effectiveSelection);
  }
  const showMoreDone = () => setDoneVisibleCount((count) => count + THREAD_LIST_DONE_PAGE_COUNT);
  const {
    loaded: shelfPreferencesLoaded,
    doneShelfExpanded,
    pinnedShelfExpanded,
    activeShelfExpanded,
    workingShelfExpanded,
    snoozedShelfExpanded,
    collapsedGroups,
    toggledGroupKeys,
    toggleThreadGroup,
    toggleDoneShelf,
    toggleSnoozedShelf,
    togglePinnedShelf,
    toggleActiveShelf,
    toggleWorkingShelf,
    toggleGroup,
  } = useThreadListShelfPreferences();
  const [readListedThreadGroups] = useState(createListedThreadGroupsCache);
  const listedThreadGroups = readListedThreadGroups(launchingThreads);
  const now = useThreadListNow(threads);
  const { providersByEnvironmentId, machineByEnvironmentId, loadedEnvironmentIds } =
    listEnvironments;
  const snoozePresetsByEnvironmentId = useAtomValue(threadListSnoozePresetsAtom);
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const [readGroupDestinations] = useState(createThreadGroupDestinationsCache);
  const groupDestinationsOf = readGroupDestinations({
    threads: threads,
    projectLabel: (projectRef) => {
      const key = scopedProjectKey(projectRef.environmentId, projectRef.projectId);
      const project = projectByKey.get(key);
      return project &&
        project.archivedAt == null &&
        environments.some(
          (environment) =>
            environment.environmentId === projectRef.environmentId &&
            environment.connectionState === "connected",
        ) &&
        rowPermissionsByEnvironmentId.get(projectRef.environmentId)?.canGroupThreads === true
        ? (projectDisplayNameByKey.get(key) ?? project.title)
        : null;
    },
    environmentLabel: (environmentId) => environmentLabelsById.get(environmentId) ?? null,
  });
  const {
    locale: snoozeMenuLocale,
    minute: snoozePresetMinute,
    presetsByEnvironment: resolvedSnoozePresets,
  } = useThreadListSnoozePresets(snoozePresetsByEnvironmentId, now);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const pendingOrder = usePendingThreadOrder();
  const {
    items: listItems,
    contentOnlyThreadKeys,
    olderDoneShelf,
    olderDoneFailed,
  } = useWorkspaceThreadList({
    grouping: options.threadGrouping,
    groupingProjects: projectScopes.map((scope) => ({
      key: scope.key,
      label: scope.title,
      memberProjectRefs: scope.projectRefs,
    })),
    groupingEnvironmentLabels: environmentLabelsById,
    threads: launchingThreads,
    hideOfflineEnvironments: options.hideOfflineEnvironments,
    pendingTasks,
    environmentId: options.selectedEnvironmentId,
    projectRefs: selectedProjectScope === null ? null : selectedProjectScope.projectRefs,
    searchQuery: props.searchQuery,
    newestFirst: searchSort.newestFirst,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    ...(searchEnvironmentLabelById === undefined
      ? {}
      : { environmentLabelById: searchEnvironmentLabelById }),
    pendingOrder,
    queuedThreadKeys,
    loadedEnvironmentIds,
    doneLimit: doneVisibleCount,
    now,
    shelfPreferencesLoaded,
    pinnedShelfExpanded,
    activeShelfExpanded,
    workingShelfExpanded,
    snoozedShelfExpanded,
    collapsedGroups,
    toggledGroupKeys,
    doneShelfExpanded,
    selectedThreadKey,
  });
  const visibleThreads = listItems.flatMap((item) =>
    item.type === "list-thread" ? [item.item.thread] : [],
  );
  const { selectionMode, selectedThreadKeys, startSelection, toggleSelection, selectionBar } =
    useThreadListSelection({
      selection: effectiveSelection,
      onSelectionChange: setSelection,
      visibleThreads,
      active: listActive,
      now,
      listEnvironments,
      rowPermissionsByEnvironmentId,
      resolvedSnoozePresets,
      queuedThreadKeys,
      actions: threadListActions,
      onBeforeEnterSelection: () => openSwipeableRef.current?.close(),
    });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    listItems,
    listActive &&
      !searching &&
      pendingOrder === null &&
      activeNewTask === null &&
      shelfPreferencesLoaded,
    options.selectedEnvironmentId,
    selectedProjectKey,
    () => listRef.current?.getState(),
  );

  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };
  const { onSelectThread, onOpenThreadPullRequests, searchQuery } = props;
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const handleSelectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    rememberSearch(searchQuery);
    onSelectThread(thread);
    openSwipeableRef.current?.close();
  };
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    onOpenThreadPullRequests(thread, pr);
    openSwipeableRef.current?.close();
  };
  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
  };
  const onFabScroll = useFabScroll();
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    workspace?.recordScrollOffset(
      "threads",
      Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });
  const jumpHintByKey = useThreadJumpShortcuts(
    listItems,
    listActive,
    handleSelectThread,
    props.onOpenPendingTask,
  );
  // Project shells and search maps feed row props, so they bust the recycler's memoization or a
  // row keeps its first blank favicon and title. The minute stays out: time labels live on
  // the items and the snooze minute in the rows, so a tick re-renders only rows whose text moved.
  const listExtraData = {
    jumpHintByKey,
    snoozeMenuLocale,
    activeNewTask,
    selectedThreadKey: selectedThreadKey ?? "",
    selectionMode,
    selectedThreadKeys,
    projectByKey,
    projectIconFallbacksByKey,
    projectScopes,
    projectDisplay,
    environmentLabelsById,
    providersByEnvironmentId,
    machineByEnvironmentId,
    loadedEnvironmentIds,
    snoozePresetsByEnvironmentId,
    rowPermissionsByEnvironmentId,
    threadSearchMatchByKey,
    rowLayout,
    threadSwipes,
    listedThreadGroups,
  };
  const listMotion = useThreadListMotion({
    items: listItems,
    doneLimit: doneVisibleCount,
    scope: doneResetKey,
    searching: props.searchQuery.trim().length > 0,
    scrolling: !swipeEnabled,
    ready: shelfPreferencesLoaded,
  });
  const prepareListMotion = listMotion.prepare;
  const renderListItemContent = ({ item }: { readonly item: SidebarListItem }) => {
    switch (item.type) {
      case "list-pending": {
        const pendingScopeKey = scopedProjectKey(
          item.pendingTask.environmentId,
          item.pendingTask.projectId,
        );
        return (
          <ThreadListPendingRow
            pendingTask={item.pendingTask}
            rowLayout={rowLayout}
            selected={
              activeNewTask?.pendingKey === item.pendingTask.key ||
              (item.pendingTask.kind === "pending" &&
                scopedThreadKey(
                  item.pendingTask.environmentId,
                  item.pendingTask.message.threadId,
                ) === selectedThreadKey)
            }
            project={projectByKey.get(pendingScopeKey) ?? null}
            projectDisplayName={projectDisplayNameByKey.get(pendingScopeKey) ?? null}
            projectIconFallbacks={projectIconFallbacksByKey.get(pendingScopeKey)}
            environmentLabel={
              environmentLabelsById.size > 1
                ? (environmentLabelsById.get(item.pendingTask.environmentId) ?? null)
                : null
            }
            environmentMachine={machineByEnvironmentId.get(item.pendingTask.environmentId)}
            pane="sidebar"
            showProjectIcon={item.showProjectIcon}
            onSelectPendingTask={props.onOpenPendingTask}
            onDeletePendingTask={confirmDeletePendingTask}
            onSwipeableClose={handleSwipeableClose}
            onSwipeableWillOpen={handleSwipeableWillOpen}
            fullSwipeWidth={props.width - 20}
            simultaneousSwipeGesture={sidebarScrollGesture}
          />
        );
      }
      case "list-thread": {
        const thread = item.item.thread;
        const threadKey = scopedThreadKey(thread.environmentId, thread.id);
        const searchMatchKey = threadSearchMatchKey({
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
        // Only rows listed for their messages show one and open at it.
        const searchMatch = contentOnlyThreadKeys.has(searchMatchKey)
          ? threadSearchMatchByKey.get(searchMatchKey)
          : undefined;
        const scopeKey = scopedProjectKey(thread.environmentId, thread.projectId);
        const rowPermissions =
          rowPermissionsByEnvironmentId.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
        return (
          <ThreadListRow
            messageDraftKey={
              thread.environmentId === draftEnvironment ||
              linkedEnvironments.has(thread.environmentId)
                ? props.selectedThreadKey
                : null
            }
            threadSwipes={threadSwipes}
            rowLayout={rowLayout}
            selectionMode={selectionMode}
            multiSelected={selectedThreadKeys.has(threadKey)}
            onStartMultiSelect={startSelection}
            onToggleMultiSelect={toggleSelection}
            onNewThreadOnBranch={props.onNewThreadOnBranch}
            thread={thread}
            variant={item.item.variant}
            grouped={item.item.grouped}
            groupEnd={item.item.groupEnd}
            groupActive={item.item.groupActive}
            canGroupThreads={rowPermissions.canGroupThreads}
            threadGroups={listedThreadGroups}
            hasQueuedMessages={item.hasQueuedMessages}
            snoozed={item.item.snoozed}
            pinned={item.item.pinned}
            wokeAt={item.item.wokeAt}
            snoozePresetMinute={snoozePresetMinute}
            resolvedSnoozePresets={resolvedSnoozePresets.get(thread.environmentId)}
            snoozeWakeLabelText={item.snoozeWakeLabelText}
            timeLabel={item.timeLabel}
            project={projectByKey.get(scopeKey) ?? null}
            projectDisplayName={projectDisplayNameByKey.get(scopeKey) ?? null}
            projectIconFallbacks={projectIconFallbacksByKey.get(scopeKey)}
            showProjectIcon={item.showProjectIcon}
            providerInstance={resolveProviderInstance(thread)}
            providers={providersByEnvironmentId.get(thread.environmentId)}
            environmentLabel={
              environmentLabelsById.size > 1
                ? (environmentLabelsById.get(thread.environmentId) ?? null)
                : null
            }
            environmentMachine={machineByEnvironmentId.get(thread.environmentId)}
            searchMatch={searchMatch}
            // Only rows that show the query get it, so a new one does not render the others.
            searchQuery={searchMatch ? threadSearch.query : ""}
            isSearching={searching}
            pane="sidebar"
            selected={
              !activeNewTask &&
              scopedThreadKey(thread.environmentId, thread.id) === selectedThreadKey
            }
            fullSwipeWidth={props.width - 20}
            onSelectThread={handleSelectThread}
            onOpenThreadPullRequests={handleOpenThreadPullRequests}
            onDeleteThread={confirmDeleteThread}
            onArchiveThread={archiveThread}
            onRenameThread={renameThread}
            onRegenerateThreadTitle={regenerateThreadTitle}
            titleRegenerationSupported={loadedEnvironmentIds.has(thread.environmentId)}
            canOperateThread={rowPermissions.canOperateThread}
            triageOnly={rowPermissions.triageOnly}
            canShareWithGuest={rowPermissions.canShareWithGuest}
            canMoveThreads={rowPermissions.canMoveThreads}
            captainsEnabled={rowPermissions.captainsEnabled}
            markDoneSupported={snoozePresetsByEnvironmentId.has(thread.environmentId)}
            onMarkThreadDone={markThreadDone}
            snoozeSupported={snoozePresetsByEnvironmentId.has(thread.environmentId)}
            snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
            pinningSupported={loadedEnvironmentIds.has(thread.environmentId)}
            autoMarkDoneOptOutSupported={loadedEnvironmentIds.has(thread.environmentId)}
            arrangeSupported={loadedEnvironmentIds.has(thread.environmentId)}
            onSnoozeThread={snoozeThread}
            onUnsnoozeThread={unsnoozeThread}
            onReopenThread={reopenThread}
            onPinThread={pinThread}
            onUnpinThread={unpinThread}
            onSetThreadAutoMarkDone={setThreadAutoMarkDone}
            onSwipeableClose={handleSwipeableClose}
            onSwipeableWillOpen={handleSwipeableWillOpen}
            simultaneousSwipeGesture={sidebarScrollGesture}
          />
        );
      }
      case "list-divider":
        return <ThreadListDivider pane="sidebar" />;
      case "list-group":
        return (
          <ThreadListThreadGroupHeader
            heading={item.heading}
            rowLayout={rowLayout}
            projectByKey={projectByKey}
            projectIconFallbacksByKey={projectIconFallbacksByKey}
            projectDisplay={projectDisplay}
            sharedWakeLabelText={item.sharedWakeLabelText}
            {...threadGroupHeadingPermissions({
              heading: item.heading,
              permissions: rowPermissionsByEnvironmentId,
              loadedEnvironmentIds,
            })}
            snoozePresets={
              item.snoozePresetMinute === undefined
                ? undefined
                : resolvedSnoozePresets.get(item.heading.environmentIds[0]!)
            }
            snoozePresetSettings={snoozePresetsByEnvironmentId.get(item.heading.environmentIds[0]!)}
            actions={threadListActions}
            newThreadDestinations={groupDestinationsOf(item.heading.group.id)}
            onNewThreadInGroup={props.onNewThreadInGroup}
            onToggle={toggleThreadGroup}
            pane="sidebar"
          />
        );
      case "list-group-header":
        return (
          <ThreadListGroupHeader
            groupKey={item.groupKey}
            label={item.label}
            project={findHomeProjectScope(projectScopes, item.projectKey)?.representative ?? null}
            machine={
              item.environmentId === null
                ? null
                : (machineByEnvironmentId.get(item.environmentId) ?? "server")
            }
            count={item.count}
            attention={item.attention}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleGroup}
            pane="sidebar"
          />
        );
      case "list-active-header":
        return (
          <ThreadListActiveShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleActiveShelf}
            pane="sidebar"
          />
        );
      case "list-pinned-shelf":
        return (
          <ThreadListPinnedShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={togglePinnedShelf}
            pane="sidebar"
          />
        );
      case "list-working-shelf":
        return (
          <ThreadListWorkingShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleWorkingShelf}
            pane="sidebar"
          />
        );
      case "list-snoozed-shelf":
        return (
          <ThreadListSnoozedShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleSnoozedShelf}
            pane="sidebar"
          />
        );
      case "list-done-shelf":
        return (
          <ThreadListDoneShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={() => {
              prepareListMotion();
              toggleDoneShelf();
            }}
            pane="sidebar"
          />
        );
      case "list-show-more":
        return (
          <ThreadListShowMoreRow
            pane="sidebar"
            hiddenCount={item.hiddenCount}
            {...(item.state === undefined ? {} : { state: item.state })}
            onPress={() => showMoreOlderDone(olderDoneShelf, olderDoneFailed, showMoreDone)}
          />
        );
    }
  };
  const renderListItem = (itemProps: Parameters<typeof renderListItemContent>[0]) => {
    const jumpHint = jumpHintByKey?.get(itemProps.item.key);
    return (
      <Animated.View
        key={itemProps.item.key}
        collapsable={false}
        entering={listMotion.entering}
        exiting={listMotion.exiting}
      >
        {renderListItemContent(itemProps)}
        {jumpHint ? <ThreadJumpHintBadge label={jumpHint} /> : null}
      </Animated.View>
    );
  };
  const header = (
    <WorkspaceListHeader
      accessibilityLabel={gt`${{ appName: "Supaterm" }}, Threads`}
      onOpenEnvironments={props.onOpenEnvironmentSettings}
      onOpenSettings={props.onOpenSettings}
      search={{
        value: props.searchQuery,
        onChangeText: props.onSearchQueryChange,
        onActiveChange: setSearchActive,
        placeholder: gt({ context: "search field placeholder" })`Search`,
        accessibilityLabel: gt`Search threads`,
      }}
      filter={{
        customized: options.selectedEnvironmentId !== null || selectedProjectKey !== null,
        items: buildHomeListFilterMenuItems(
          {
            searchSort,
            grouping: options.threadGrouping,
            onGroupingChange: setThreadGrouping,
            rows: threadRows,
            onRowsChange: setThreadRows,
            environments,
            projects: projectFilterOptions,
            selectedEnvironmentId: options.selectedEnvironmentId,
            selectedProjectKey,
            onEnvironmentChange: setSelectedEnvironmentId,
            onProjectChange: setSelectedProjectKey,
            onResetScope: resetScope,
            hideOfflineEnvironments: options.hideOfflineEnvironments,
            onHideOfflineEnvironmentsChange: setHideOfflineEnvironments,
            ...(visibleThreads.length > 0 && !selectionMode
              ? { onSelectThreads: () => startSelection() }
              : {}),
          },
          resolveMessage,
        ),
      }}
      sidebar={{
        width: props.width,
        visible: props.visible,
        onRequestVisibility: props.onRequestVisibility,
      }}
    />
  );
  const showAddEnvironment =
    catalogState.phase.type === "no-environments" || catalogState.phase.type === "unavailable";
  const listEmpty = (
    <View>
      <Text
        className={
          Platform.OS === "android"
            ? "px-4 py-4 text-center text-sm text-drawer-foreground-muted"
            : "px-2 py-4 text-sm text-drawer-foreground-muted"
        }
      >
        {catalogState.phase.type === "loading-catalog"
          ? gt`Loading threads…`
          : showAddEnvironment
            ? gt`No environments connected`
            : props.searchQuery.trim().length > 0
              ? threadSearch.isPending
                ? gt`Searching thread messages…`
                : threadSearch.failed
                  ? gt`Couldn't search thread messages`
                  : gt`No matching threads`
              : selectedProjectScope !== null
                ? gt`No threads in ${{ project: selectedProjectScope.title }}`
                : gt`No threads yet`}
      </Text>
      {showAddEnvironment ? (
        <View className={Platform.OS === "android" ? "self-center" : "px-2"}>
          <Button
            tone="primary"
            size="compact"
            icon="plus"
            label={gt`Connect an environment`}
            onPress={props.onOpenEnvironmentSettings}
          />
        </View>
      ) : null}
    </View>
  );

  const listPaddingBottom =
    Platform.OS === "ios"
      ? Math.max(noticeClearance, Math.max(insets.bottom, 16) + 16)
      : Math.max(
          // The list ends this inset above the bottom the notice measures from.
          noticeClearance - insets.bottom,
          floatingTabsEnabled
            ? FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
            : Math.max(insets.bottom, 16) + fabClearance - insets.bottom,
        );
  useLaunchSplashHold(props.visible && listItems.length > 0, "sidebar");
  const recentSearchesOverlay = (
    <RecentSearchList
      active={searchActive}
      hasQuery={searching}
      onSelect={props.onSearchQueryChange}
      surface="drawer"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerStyle={{
        paddingTop: 6,
        paddingBottom: listPaddingBottom,
      }}
    />
  );

  if (Platform.OS === "ios") {
    return (
      <>
        {header}
        <View ref={bindContainer} className="flex-1">
          <SwipeableScrollGateProvider enabled={swipeEnabled}>
            <GestureDetector gesture={sidebarScrollGesture}>
              <AnimatedLegendList
                ref={listRef}
                onLoad={settleLaunchSplashHomeRows}
                onTouchStart={threadSearch.holdOrder}
                renderScrollComponent={NativeScrollView}
                itemLayoutAnimation={listMotion.layout}
                initialScrollOffset={
                  initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
                }
                data={listItems}
                drawDistance={500}
                estimatedItemSize={44}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                extraData={listExtraData}
                getItemType={(item) => item.type}
                itemsAreEqual={threadListRowsAreEqual}
                keyExtractor={(item) => item.key}
                renderItem={renderListItem}
                automaticallyAdjustsScrollIndicatorInsets
                // The column lays the list under its bar, glass or solid; UIKit insets it past both.
                contentInsetAdjustmentBehavior="automatic"
                contentContainerStyle={[
                  styles.threadListContent,
                  {
                    paddingBottom: listPaddingBottom,
                    paddingTop: 6,
                  },
                ]}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          {recentSearchesOverlay}
          <ThreadUndoNotice
            visible={props.visible}
            onOpenThread={props.onOpenThread}
            onClearanceChange={setNoticeClearance}
            selectionBar={selectionBar}
          />
        </View>
      </>
    );
  }

  // Android: the bar floats below the list.
  return (
    <View testID="thread-navigation-sidebar" className="flex-1 bg-header">
      <View
        ref={bindContainer}
        className="flex-1"
        style={{
          marginHorizontal: 4,
          paddingBottom: insets.bottom,
          backgroundColor: drawerColor,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          overflow: "hidden",
        }}
      >
        {listItems.length === 0 ? (
          <View className="flex-1 items-center justify-center">{listEmpty}</View>
        ) : (
          <SwipeableScrollGateProvider enabled={swipeEnabled}>
            <GestureDetector gesture={sidebarScrollGesture}>
              {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- The Android sidebar has no native header to register with. */}
              <AnimatedLegendList
                ref={listRef}
                onLoad={settleLaunchSplashHomeRows}
                onTouchStart={threadSearch.holdOrder}
                itemLayoutAnimation={listMotion.layout}
                initialScrollOffset={initialScrollOffset > 0 ? initialScrollOffset : undefined}
                data={listItems}
                drawDistance={500}
                estimatedItemSize={44}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                extraData={listExtraData}
                getItemType={(item) => item.type}
                itemsAreEqual={threadListRowsAreEqual}
                keyExtractor={(item) => item.key}
                renderItem={renderListItem}
                contentContainerStyle={{
                  paddingBottom: listPaddingBottom,
                  paddingTop: 6,
                }}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
        )}
        {recentSearchesOverlay}
      </View>
      {header}
      <ThreadUndoNotice
        visible={props.visible}
        onOpenThread={props.onOpenThread}
        onClearanceChange={setNoticeClearance}
        selectionBar={selectionBar}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  threadList: {
    flex: 1,
  },
  threadListContent: {
    paddingHorizontal: 8,
  },
});
