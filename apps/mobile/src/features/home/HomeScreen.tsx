import {
  createListedThreadGroupsCache,
  createThreadGroupDestinationsCache,
} from "@supaterm/client-runtime/state/thread-groups";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SidebarThreadGrouping } from "@supaterm/contracts/settings";
import { useWorkspaceThreadList } from "../threads/useWorkspaceThreadList";
import { useThreadListSnoozePresets } from "../threads/useThreadList";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RecentSearchList } from "./RecentSearchList";
import { useActiveNewTask } from "../../state/active-new-task";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import type { LegendListRef, LegendListState } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated from "react-native-reanimated";
import { useThreadListMotion } from "../threads/use-thread-list-motion";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import { pickableProjectGroups } from "@supaterm/client-runtime/state/project-grouping";
import { threadSearchMatchKey } from "@supaterm/client-runtime/state/thread-search";
import type { ThreadSelectionState } from "@supaterm/client-runtime/state/thread-selection";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { useAtomValue } from "@effect/atom-react";
import { use, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import {
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ScrollViewProps,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";
import { launchIsSettled, whenLaunchSettled } from "../../lib/launchSettled";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../native/v5-workspace-context";
import {
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { requestThreadMessageJump } from "@supaterm/client-runtime/thread-message-jump";
import { useThreadListSearchMatches } from "../threads/useThreadListSearchMatches";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { ThreadJumpHintBadge } from "../keyboard/ThreadJumpHintBadge";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { usePendingThreadOrder } from "../../state/thread-order";
import { threadListEnvironmentsAtom, threadListSnoozePresetsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { showMoreOlderDone } from "../../state/olderDoneShelf";
import { useThreadRowLayout, useThreadSwipes } from "../threads/thread-row-layout";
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
} from "../threads/thread-list-items";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import {
  threadGroupHeadingPermissions,
  threadListRowsAreEqual,
  THREAD_LIST_DONE_INITIAL_COUNT,
  THREAD_LIST_DONE_PAGE_COUNT,
  type ThreadListRowItem,
} from "../threads/threadList";
import { useThreadListScrollAnchor } from "../threads/thread-list-scroll-anchor";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";
import {
  homeProjectDisplayLookups,
  findHomeProjectScope,
  homeProjectIconFallbacksByKey,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "./homeThreadList";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";
import { useFabScroll } from "./FabScrollContext";
import { settleLaunchSplashHomeRows, useLaunchSplashHold } from "./home-launch-splash";
import { perfProbe } from "../development/perf-probe-hooks";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { resolveHomeEmptyState } from "./workspace-empty-state";
import { useGT, useMessages } from "gt-react-native";
import type { OpenThread } from "./HostPressurePill";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import {
  useThreadListSelection,
  type BulkThreadListHandlers,
} from "../threads/ThreadListSelectionBar";

interface HomeScreenProps {
  /** Whether this list is the one on screen; see `useHomeRouteVisible`. */
  readonly visible: boolean;
  readonly selection: ThreadSelectionState;
  readonly onSelectionChange: (
    next: ThreadSelectionState | ((current: ThreadSelectionState) => ThreadSelectionState),
  ) => void;
  readonly bulkActions: BulkThreadListHandlers;
  readonly onOpenThread: OpenThread;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** Of `projects`, for the selected environment and grouping. */
  readonly projectScopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly catalogState: WorkspaceState;
  readonly environments: ReadonlyArray<
    HomeListFilterMenuEnvironment & Pick<WorkspaceEnvironment, "connectionState">
  >;
  readonly searchActive?: boolean;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly projectSortOrder: HomeProjectSortOrder;
  readonly threadGrouping: SidebarThreadGrouping;
  readonly hideOfflineEnvironments: boolean;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onAddConnection: () => void;
  readonly onOpenSettings: () => void;
  readonly onStartNewTask: () => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  /** Resolves true iff marking done was dispatched and succeeded. */
  readonly onMarkThreadDone: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (
    thread: EnvironmentThreadShell,
    snoozedUntil: string,
  ) => Promise<boolean>;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onReopenThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSetThreadAutoMarkDone: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
  readonly onNewThreadInGroup: (group: ThreadGroup, projectRef: ScopedProjectRef) => void;
}

// Compact rows and headings are 44dp or a little taller; Detailed rows run to ~66dp. The estimate
// seeds the recycler's initial container count, so staying at or below the average row height
// pools short lists past their item count and avoids the dev-only "no unused container available"
// warning on every section expand.
const ESTIMATED_THREAD_LIST_ROW_HEIGHT = 44;
// Rows away from the viewport skip their swipe actions (see
// swipe-row-activation), so render further ahead: a fast fling then reaches
// rows that are already built instead of rows still being rebuilt.
const THREAD_LIST_DRAW_DISTANCE = 1_000;
// At launch the rows ahead would hold back the first frame, and then the first touches: they come
// after it, about six at a time.
const LAUNCH_DRAW_DISTANCE_STEP = 250;
const LAUNCH_DRAW_DISTANCE_STEP_MS = 100;

function useLaunchDrawDistance(): number {
  const [distance, setDistance] = useState(() =>
    launchIsSettled() ? THREAD_LIST_DRAW_DISTANCE : 0,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- grows the list's buffer on a timer once the native splash, outside React, is gone
  useEffect(() => {
    if (distance >= THREAD_LIST_DRAW_DISTANCE) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    void whenLaunchSettled().then(() => {
      if (!active) return;
      timer = setTimeout(
        () => setDistance((current) => current + LAUNCH_DRAW_DISTANCE_STEP),
        distance === 0 ? 0 : LAUNCH_DRAW_DISTANCE_STEP_MS,
      );
    });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [distance]);
  return distance;
}

interface ListScrollTarget {
  readonly index: number;
  readonly viewOffset: number;
}

const ANDROID_LIST_TOP_SPACER_HEIGHT = 16;

/** The row at the top of the list and how far it sits from the viewport's top edge. */
function createListScrollAnchor() {
  let anchor: { readonly key: string; readonly viewOffset: number } | null = null;
  return {
    record: (state: LegendListState | undefined) => {
      const row = state?.data[state.start] as { readonly key: string } | undefined;
      if (!state || !row) return;
      // Row positions exclude the list header (the spacer below); the scroll offset includes it.
      const top = state.positionAtIndex(state.start) + ANDROID_LIST_TOP_SPACER_HEIGHT;
      anchor = { key: row.key, viewOffset: top - state.scroll };
    },
    resolve: (rows: ReadonlyArray<{ readonly key: string }>): ListScrollTarget | undefined => {
      if (!anchor) return undefined;
      const key = anchor.key;
      const index = rows.findIndex((row) => row.key === key);
      return index < 0 ? undefined : { index, viewOffset: anchor.viewOffset };
    },
  };
}

function HomeTopContentSpacer() {
  return <View style={{ height: ANDROID_LIST_TOP_SPACER_HEIGHT }} />;
}

function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  if (Platform.OS !== "ios") return <ScrollView {...props} />;

  return (
    <ScrollViewMarker style={{ flex: 1 }}>
      <ScrollView
        {...props}
        className={cn(props.className, sidebarSurface ? "bg-drawer" : "bg-screen")}
      />
    </ScrollViewMarker>
  );
}

function renderHomeScrollView(props: ScrollViewProps) {
  return <HomeScrollView {...props} />;
}

export function HomeScreen(props: HomeScreenProps) {
  const rowLayout = useThreadRowLayout();
  const threadSwipes = useThreadSwipes();
  const gt = useGT();
  const messages = useMessages();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabControls();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const [scrollAnchor] = useState(createListScrollAnchor);
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  const listPane = sidebarSurface ? "sidebar" : "screen";
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const fullSwipeWidth = primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined;
  const queuedThreadKeys = useQueuedThreadKeys();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const homeScrollGesture = useNativeGesture();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const { fabClearance } = useAndroidControlSizing();
  const screenMetrics = useNativeLayoutMetrics();
  const contentSideInsets = usesNativeWorkspaceColumns
    ? (columnMetrics ?? screenMetrics)?.safeArea
    : undefined;
  // Android lists that span a wide window (foldables in portrait) keep the
  // reading width, so rows stay clear of the edges and the camera cutout.
  const { width: windowWidth } = useWindowDimensions();
  const androidListGutter =
    Platform.OS === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const iosBottomClearance = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );
  const searchEnvironmentIds =
    props.selectedEnvironmentId === null
      ? props.environments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : props.environments.some(
            (environment) =>
              environment.environmentId === props.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [props.selectedEnvironmentId]
        : [];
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

  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
  };
  const openThreadPullRequests = useOpenThreadPullRequests();
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    openSwipeableRef.current?.close();
    openThreadPullRequests(thread, pr);
  };
  const onFabScroll = useFabScroll();
  const listRef = useRef<LegendListRef>(null);
  const drawDistance = useLaunchDrawDistance();
  const searchMode = threadsTab?.searchMode;
  const restoredOffset = threadsTab?.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const swipeRowActivation = createSwipeRowActivation();
  const activateVisibleRows = (rows: ReadonlyArray<ThreadListRowItem>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
  };
  // Status-bar, accessibility and programmatic scrolls never arm the scroll
  // gate, so every scroll also activates the visible rows once it settles.
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the row activation timer on unmount
  useEffect(() => () => clearTimeout(activationTimerRef.current), []);
  const hasSearchQuery = props.searchQuery.trim().length > 0;
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    // A shrinking result list clamps the offset; keep the pre-search position for the list's remount.
    if (!hasSearchQuery) {
      workspace?.recordScrollOffset(
        "threads",
        Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
      );
      if (Platform.OS === "android") scrollAnchor.record(listRef.current?.getState());
    }
    clearTimeout(activationTimerRef.current);
    activationTimerRef.current = setTimeout(
      () => activateVisibleRows(listRef.current?.getState().data ?? []),
      200,
    );
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });

  const { projects, projectScopes } = props;
  const projectIconFallbacksByKey = useMemo(
    () => homeProjectIconFallbacksByKey(projectScopes),
    [projectScopes],
  );
  const projectByKey = useMemo(
    () =>
      new Map(
        projects.map((project) => [scopedProjectKey(project.environmentId, project.id), project]),
      ),
    [projects],
  );

  const projectScopeKey = props.selectedProjectKey;
  // An archived project's filter reads as all projects, matching the filter menu.
  const scopedProjectGroup = findHomeProjectScope(
    pickableProjectGroups(projectScopes),
    projectScopeKey,
  );
  const projectDisplay = useMemo(
    () => homeProjectDisplayLookups(projects, projectScopes),
    [projects, projectScopes],
  );
  const projectDisplayNameByKey = projectDisplay.names;
  const environmentLabelsById = useSavedEnvironmentLabels();
  const {
    sort: searchSort,
    search: threadSearch,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    environmentLabelById: searchEnvironmentLabelById,
  } = useThreadListSearchMatches({
    searchActive: props.visible && props.searchActive === true,
    threads: props.threads,
    projects: props.projects,
    projectDisplayNameByKey,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: scopedProjectGroup?.projectRefs ?? null,
    query: tabActivity?.active === false ? "" : props.searchQuery,
    selectedThreadKey,
  });
  // Done threads stay in the live shell stream (done is not archived), so the partition works
  // directly off live shells with no snapshot merging or optimistic holds.
  const handleMarkThreadDone = props.onMarkThreadDone;
  const {
    onSnoozeThread,
    onUnsnoozeThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoMarkDone,
    onRegenerateThreadTitle,
    onRenameThread,
  } = props;
  const handleSnoozeThread = (thread: EnvironmentThreadShell, snoozedUntil: string) => {
    void onSnoozeThread(thread, snoozedUntil);
  };
  const handleUnsnoozeThread = (thread: EnvironmentThreadShell) => {
    void onUnsnoozeThread(thread);
  };
  const handlePinThread = (thread: EnvironmentThreadShell) => {
    void onPinThread(thread);
  };
  const handleUnpinThread = (thread: EnvironmentThreadShell) => {
    void onUnpinThread(thread);
  };
  const handleSetThreadAutoMarkDone = (thread: EnvironmentThreadShell, enabled: boolean) => {
    void onSetThreadAutoMarkDone(thread, enabled);
  };
  const handleRegenerateThreadTitle = (thread: EnvironmentThreadShell) => {
    void onRegenerateThreadTitle(thread);
  };
  const handleRenameThread = (thread: EnvironmentThreadShell) => onRenameThread(thread);
  const handleDeleteThread = props.onDeleteThread;
  const handleReopenThread = props.onReopenThread;
  const [noticeClearance, setNoticeClearance] = useState(0);
  // The done tail renders in pages; expansion resets when the filter
  // context changes so environment/search flips never inherit a deep page.
  const [doneVisibleCount, setDoneVisibleCount] = useState(THREAD_LIST_DONE_INITIAL_COUNT);
  const doneResetKey = `${props.selectedEnvironmentId ?? "all"}:${projectScopeKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastDoneResetKey, setLastDoneResetKey] = useState(doneResetKey);
  if (lastDoneResetKey !== doneResetKey) {
    setLastDoneResetKey(doneResetKey);
    setDoneVisibleCount(THREAD_LIST_DONE_INITIAL_COUNT);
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
  const listedThreadGroups = readListedThreadGroups(props.threads);
  const now = useThreadListNow(props.threads);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const { providersByEnvironmentId, machineByEnvironmentId, loadedEnvironmentIds } =
    listEnvironments;
  const snoozePresetsByEnvironmentId = useAtomValue(threadListSnoozePresetsAtom);
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const [readGroupDestinations] = useState(createThreadGroupDestinationsCache);
  const groupDestinationsOf = readGroupDestinations({
    threads: props.threads,
    projectLabel: (projectRef) => {
      const key = scopedProjectKey(projectRef.environmentId, projectRef.projectId);
      const project = projectByKey.get(key);
      return project &&
        project.archivedAt == null &&
        props.environments.some(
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
    layout: threadListLayout,
    items: threadListItems,
    contentOnlyThreadKeys,
    olderDoneShelf,
    olderDoneFailed,
  } = useWorkspaceThreadList({
    grouping: props.threadGrouping,
    groupingProjects: projectScopes.map((scope) => ({
      key: scope.key,
      label: scope.title,
      memberProjectRefs: scope.projectRefs,
    })),
    groupingEnvironmentLabels: environmentLabelsById,
    threads: props.threads,
    hideOfflineEnvironments: props.hideOfflineEnvironments,
    pendingTasks: props.pendingTasks,
    environmentId: props.selectedEnvironmentId,
    projectRefs: scopedProjectGroup === null ? null : scopedProjectGroup.projectRefs,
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
  // Called as `props.onSelectThread(...)`, the compiler would cache this handler on the whole
  // props object, which is new on every render of Home's parent.
  const { onSelectThread } = props;
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const selectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    onSelectThread(thread);
  };
  const visibleThreads = threadListItems.flatMap((item) =>
    item.type === "list-thread" ? [item.item.thread] : [],
  );
  const { selectionMode, selectedThreadKeys, startSelection, toggleSelection, selectionBar } =
    useThreadListSelection({
      selection: props.selection,
      onSelectionChange: props.onSelectionChange,
      visibleThreads,
      active: props.visible,
      now,
      listEnvironments,
      rowPermissionsByEnvironmentId,
      resolvedSnoozePresets,
      queuedThreadKeys,
      actions: props.bulkActions,
      onBeforeEnterSelection: () => openSwipeableRef.current?.close(),
    });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    threadListItems,
    props.visible &&
      !hasSearchQuery &&
      (searchMode === undefined || searchMode === "resting") &&
      pendingOrder === null &&
      activeNewTask === null &&
      shelfPreferencesLoaded,
    props.selectedEnvironmentId,
    scopedProjectGroup?.key ?? null,
    () => listRef.current?.getState(),
  );
  const jumpHintByKey = useThreadJumpShortcuts(
    threadListItems,
    props.visible && tabActivity?.active !== false,
    selectThread,
    props.onSelectPendingTask,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reads the list's visible range after commit to enable swipe gestures on those rows
  useEffect(() => {
    if (swipeEnabled) activateVisibleRows(threadListItems);
  }, [activateVisibleRows, swipeEnabled, threadListItems]);

  const listMotion = useThreadListMotion({
    items: threadListItems,
    doneLimit: doneVisibleCount,
    scope: doneResetKey,
    searching: hasSearchQuery,
    scrolling: !swipeEnabled,
    ready: shelfPreferencesLoaded && props.catalogState.phase.type !== "loading-catalog",
  });
  const prepareListMotion = listMotion.prepare;
  const renderItemContent = ({ item }: { readonly item: ThreadListRowItem }) => {
    if (item.type === "list-pending") {
      const pendingScopeKey = scopedProjectKey(
        item.pendingTask.environmentId,
        item.pendingTask.projectId,
      );
      return (
        <ThreadListPendingRow
          pane={listPane}
          pendingTask={item.pendingTask}
          rowLayout={rowLayout}
          selected={
            activeNewTask?.pendingKey === item.pendingTask.key ||
            (item.pendingTask.kind === "pending" &&
              scopedThreadKey(item.pendingTask.environmentId, item.pendingTask.message.threadId) ===
                selectedThreadKey)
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
          showProjectIcon={item.showProjectIcon}
          onSelectPendingTask={props.onSelectPendingTask}
          onDeletePendingTask={props.onDeletePendingTask}
          onSwipeableClose={handleSwipeableClose}
          onSwipeableWillOpen={handleSwipeableWillOpen}
          activationKey={item.key}
        />
      );
    }
    if (item.type === "list-divider") return <ThreadListDivider pane={listPane} />;
    if (item.type === "list-group") {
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
          actions={props.bulkActions}
          newThreadDestinations={groupDestinationsOf(item.heading.group.id)}
          onNewThreadInGroup={props.onNewThreadInGroup}
          onToggle={toggleThreadGroup}
          pane={listPane}
        />
      );
    }
    if (item.type === "list-group-header") {
      return (
        <ThreadListGroupHeader
          pane={listPane}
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
        />
      );
    }
    if (item.type === "list-active-header") {
      return (
        <ThreadListActiveShelfHeader
          pane={listPane}
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleActiveShelf}
        />
      );
    }
    if (item.type === "list-show-more") {
      return (
        <ThreadListShowMoreRow
          pane={listPane}
          hiddenCount={item.hiddenCount}
          {...(item.state === undefined ? {} : { state: item.state })}
          onPress={() => showMoreOlderDone(olderDoneShelf, olderDoneFailed, showMoreDone)}
        />
      );
    }
    if (item.type === "list-pinned-shelf") {
      return (
        <ThreadListPinnedShelfHeader
          pane={listPane}
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={togglePinnedShelf}
        />
      );
    }
    if (item.type === "list-working-shelf") {
      return (
        <ThreadListWorkingShelfHeader
          pane={listPane}
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleWorkingShelf}
        />
      );
    }
    if (item.type === "list-snoozed-shelf") {
      return (
        <ThreadListSnoozedShelfHeader
          pane={listPane}
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={toggleSnoozedShelf}
        />
      );
    }
    if (item.type === "list-done-shelf") {
      return (
        <ThreadListDoneShelfHeader
          pane={listPane}
          count={item.count}
          disabled={item.disabled}
          expanded={item.expanded}
          onToggle={() => {
            prepareListMotion();
            toggleDoneShelf();
          }}
        />
      );
    }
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
    const rowPermissions =
      rowPermissionsByEnvironmentId.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
    return (
      <ThreadListRow
        threadSwipes={threadSwipes}
        rowLayout={rowLayout}
        pane={listPane}
        selected={threadKey === selectedThreadKey}
        selectionMode={selectionMode}
        multiSelected={selectedThreadKeys.has(threadKey)}
        onStartMultiSelect={startSelection}
        onToggleMultiSelect={toggleSelection}
        fullSwipeWidth={fullSwipeWidth}
        canOperateThread={rowPermissions.canOperateThread}
        triageOnly={rowPermissions.triageOnly}
        canShareWithGuest={rowPermissions.canShareWithGuest}
        canMoveThreads={rowPermissions.canMoveThreads}
        onNewThreadOnBranch={props.onNewThreadOnBranch}
        thread={thread}
        variant={item.item.variant}
        grouped={item.item.grouped}
        groupEnd={item.item.groupEnd}
        groupActive={item.item.groupActive}
        canGroupThreads={rowPermissions.canGroupThreads}
        captainsEnabled={rowPermissions.captainsEnabled}
        threadGroups={listedThreadGroups}
        hasQueuedMessages={item.hasQueuedMessages}
        snoozed={item.item.snoozed}
        pinned={item.item.pinned}
        wokeAt={item.item.wokeAt}
        snoozePresetMinute={snoozePresetMinute}
        resolvedSnoozePresets={resolvedSnoozePresets.get(thread.environmentId)}
        snoozeWakeLabelText={item.snoozeWakeLabelText}
        timeLabel={item.timeLabel}
        showProjectIcon={item.showProjectIcon}
        project={projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null}
        projectDisplayName={
          projectDisplayNameByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ??
          null
        }
        projectIconFallbacks={projectIconFallbacksByKey.get(
          scopedProjectKey(thread.environmentId, thread.projectId),
        )}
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
        isSearching={hasSearchQuery}
        onSelectThread={selectThread}
        onOpenThreadPullRequests={handleOpenThreadPullRequests}
        onDeleteThread={handleDeleteThread}
        onArchiveThread={props.onArchiveThread}
        onRenameThread={handleRenameThread}
        onRegenerateThreadTitle={handleRegenerateThreadTitle}
        titleRegenerationSupported={loadedEnvironmentIds.has(thread.environmentId)}
        markDoneSupported={snoozePresetsByEnvironmentId.has(thread.environmentId)}
        onMarkThreadDone={handleMarkThreadDone}
        snoozeSupported={snoozePresetsByEnvironmentId.has(thread.environmentId)}
        snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
        pinningSupported={loadedEnvironmentIds.has(thread.environmentId)}
        autoMarkDoneOptOutSupported={loadedEnvironmentIds.has(thread.environmentId)}
        arrangeSupported={loadedEnvironmentIds.has(thread.environmentId)}
        onSnoozeThread={handleSnoozeThread}
        onUnsnoozeThread={handleUnsnoozeThread}
        onReopenThread={handleReopenThread}
        onPinThread={handlePinThread}
        onUnpinThread={handleUnpinThread}
        onSetThreadAutoMarkDone={handleSetThreadAutoMarkDone}
        onSwipeableClose={handleSwipeableClose}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        simultaneousSwipeGesture={homeScrollGesture}
        activationKey={item.key}
      />
    );
  };
  const keyExtractor = (item: ThreadListRowItem) => item.key;
  const renderItem = (itemProps: Parameters<typeof renderItemContent>[0]) => {
    const jumpHint = jumpHintByKey?.get(itemProps.item.key);
    return (
      <Animated.View
        key={itemProps.item.key}
        collapsable={false}
        entering={listMotion.entering}
        exiting={listMotion.exiting}
      >
        {renderItemContent(itemProps)}
        {jumpHint ? <ThreadJumpHintBadge label={jumpHint} /> : null}
      </Animated.View>
    );
  };

  // FlatList/LegendList treat a changed extraData identity as "re-render every
  // visible row", so an inline object literal would invalidate all rows on
  // every HomeScreen render. The snooze minute stays in the rows for the same
  // reason, and time labels are precomputed per item.
  const extraData = {
    jumpHintByKey,
    listedThreadGroups,
    listPane,
    snoozeMenuLocale,
    activeNewTask,
    projectByKey,
    projectIconFallbacksByKey,
    projectScopes,
    projectDisplay,
    providersByEnvironmentId,
    machineByEnvironmentId,
    loadedEnvironmentIds,
    snoozePresetsByEnvironmentId,
    rowPermissionsByEnvironmentId,
    environmentLabelsById,
    searchQuery: props.searchQuery,
    selectedThreadKey,
    selectionMode,
    selectedThreadKeys,
    threadSearchMatchByKey,
    rowLayout,
    threadSwipes,
  };

  // The signal must ignore the search/environment filters: an active query
  // that matches nothing needs the in-list "No results" state, not the
  // full-page "No threads yet". Done threads are unarchived live shells,
  // so the archived-at check already covers the done shelf.
  const hasAnyThreads =
    props.threads.some((thread) => thread.archivedAt === null) ||
    props.pendingTasks.length > 0 ||
    (threadListLayout.kind === "shelves" && threadListLayout.doneCount > 0);
  const listMounted = hasAnyThreads && (Platform.OS !== "android" || threadListItems.length > 0);
  // Android unmounts the list for an empty search. A remount measures rows afresh, so a pixel
  // offset drifts; anchor on the row that was at the top when returning to the unfiltered list.
  const [lastListMounted, setLastListMounted] = useState(listMounted);
  const [remountScrollIndex, setRemountScrollIndex] = useState<ListScrollTarget | undefined>();
  if (lastListMounted !== listMounted) {
    setLastListMounted(listMounted);
    setRemountScrollIndex(
      listMounted && Platform.OS === "android" && !hasSearchQuery
        ? scrollAnchor.resolve(threadListItems)
        : undefined,
    );
  }
  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut = props.visible && hasAnyThreads && threadListItems.length > 0;
  useLaunchSplashHold(hasRowsToLayOut);
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (environmentLabelsById.get(props.selectedEnvironmentId) ?? gt`this environment`);
  const emptyState = resolveHomeEmptyState(
    {
      phase: props.catalogState.phase,
      catalogPending: props.catalogState.catalogPending,
      projectCount: props.projects.length,
    },
    messages,
  );
  const bottomNotice = (
    <ThreadUndoNotice
      visible={props.visible}
      onOpenThread={props.onOpenThread}
      onClearanceChange={setNoticeClearance}
      selectionBar={selectionBar}
    />
  );

  const listPaddingBottom = Math.max(
    noticeClearance,
    Platform.OS === "ios"
      ? iosBottomClearance
      : (workspace?.bottomClearance ??
          Math.max(insets.bottom, 16) + (Platform.OS === "android" ? fabClearance : 88)),
  );
  const recentSearchesOverlay = (
    <RecentSearchList
      active={Boolean(props.searchActive)}
      hasQuery={hasSearchQuery}
      onSelect={props.onSearchQueryChange}
      surface={sidebarSurface ? "drawer" : "screen"}
      contentInsetAdjustmentBehavior="never"
      contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
      contentContainerStyle={{
        paddingTop: 8,
        paddingBottom: listPaddingBottom,
        paddingLeft: contentSideInsets?.left ?? 0,
        paddingRight: contentSideInsets?.right ?? 0,
      }}
    />
  );

  if (!hasAnyThreads) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface={sidebarSurface ? "drawer" : "screen"}>
          <View className="flex-1">
            <View
              className={cn(
                "flex-1 items-center justify-center px-8",
                Platform.OS !== "android" && contentBackground,
              )}
              style={{
                paddingBottom:
                  Platform.OS === "ios" ? iosBottomClearance : Math.max(insets.bottom, 24),
                paddingTop: emptyTopInset,
                paddingLeft: 32 + (contentSideInsets?.left ?? 0),
                paddingRight: 32 + (contentSideInsets?.right ?? 0),
              }}
            >
              <View className="w-full max-w-[430px]">
                <EmptyState
                  title={emptyState.title}
                  detail={emptyState.detail}
                  actionLabel={emptyState.showsAddEnvironment ? gt`Add environment` : undefined}
                  onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
                  action={
                    Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                      <FloatingActionButton
                        label={gt`Add environment`}
                        icon="plus"
                        variant="extended"
                        tone="primary"
                        onPress={props.onAddConnection}
                      />
                    ) : undefined
                  }
                  variant="plain"
                />
                {emptyState.loading ? (
                  <View className="mt-4 items-center">
                    <AppActivityIndicator colorClassName="accent-icon-muted" />
                  </View>
                ) : null}
              </View>
            </View>
            {recentSearchesOverlay}
          </View>
        </ScreenContent>
        {bottomNotice}
      </View>
    );
  }

  const listEmpty =
    hasSearchQuery && threadSearch.isPending ? (
      <EmptyState
        title={gt`Searching thread messages…`}
        detail={gt`Looking for "${{ query: props.searchQuery }}" in messages.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery && threadSearch.failed ? (
      <EmptyState
        title={gt`Search failed`}
        detail={gt`Couldn't search messages for "${{ query: props.searchQuery }}". Change the search to try again.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery ? (
      <EmptyState
        title={gt`No results`}
        detail={gt`No threads matching "${{ query: props.searchQuery }}".`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : scopedProjectGroup !== null ? (
      <EmptyState
        title={gt`No threads in ${{ name: scopedProjectGroup.title }}`}
        detail={gt`Choose another project or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : selectedEnvironmentLabel ? (
      <EmptyState
        title={gt`No threads in ${{ name: selectedEnvironmentLabel }}`}
        detail={gt`Choose another environment or create a new task.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : (
      <EmptyState
        title={gt`No threads yet`}
        detail={gt`Create a task to start a new coding session.`}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    );

  if (Platform.OS === "android" && threadListItems.length === 0) {
    return (
      <View className={containerClassName}>
        <ScreenContent surface="screen">
          <View className="flex-1">
            <View
              className="flex-1 items-center justify-center px-4"
              style={{ paddingBottom: insets.bottom }}
            >
              {listEmpty}
            </View>
            {recentSearchesOverlay}
          </View>
        </ScreenContent>
        {bottomNotice}
      </View>
    );
  }

  return (
    <View className={containerClassName}>
      <ScreenContent surface="screen">
        <View
          ref={bindContainer}
          className={cn("flex-1", Platform.OS !== "android" && contentBackground)}
        >
          <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
            <GestureDetector gesture={homeScrollGesture}>
              <AnimatedLegendList
                ref={listRef}
                onLoad={() => {
                  perfProbe?.startup("home-rows");
                  settleLaunchSplashHomeRows();
                  // After the render that hides the splash, which settling the rows queued. A touch
                  // does not reach a gesture enabled after it began, so this cannot wait for one.
                  queueMicrotask(() => activateVisibleRows(threadListItems));
                }}
                onTouchStart={(event) => {
                  threadSearch.holdOrder?.();
                  trackListTouches(event, true);
                }}
                onTouchEnd={(event) => trackListTouches(event, false)}
                onTouchCancel={(event) => trackListTouches(event, false)}
                renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                data={threadListItems}
                renderItem={renderItem}
                keyExtractor={keyExtractor}
                getItemType={(item) => item.type}
                itemsAreEqual={threadListRowsAreEqual}
                estimatedItemSize={ESTIMATED_THREAD_LIST_ROW_HEIGHT}
                drawDistance={drawDistance}
                // The list reads a new distance at the next scroll or data change; do it now.
                dataVersion={drawDistance}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                recycleItems
                itemLayoutAnimation={listMotion.layout}
                extraData={extraData}
                ListHeaderComponent={Platform.OS === "ios" ? undefined : <HomeTopContentSpacer />}
                ListEmptyComponent={
                  <View className={sidebarSurface ? "px-3" : "px-5"}>{listEmpty}</View>
                }
                style={{ flex: 1 }}
                automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                contentInsetAdjustmentBehavior="never"
                contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                initialScrollIndex={remountScrollIndex}
                initialScrollOffset={
                  remountScrollIndex === undefined && initialScrollOffset > 0
                    ? initialScrollOffset - contentTopInset
                    : undefined
                }
                showsVerticalScrollIndicator={false}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                scrollEventThrottle={16}
                contentContainerStyle={{
                  paddingLeft:
                    (contentSideInsets?.left ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingRight:
                    (contentSideInsets?.right ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                  paddingBottom: listPaddingBottom,
                }}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          {recentSearchesOverlay}
        </View>
      </ScreenContent>
      {bottomNotice}
    </View>
  );
}
