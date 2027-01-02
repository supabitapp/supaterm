import { messageDestination } from "./chat/referenceDrag";
import { providersByEnvironmentIgnoringCheckedAtAtom } from "../state/server";
import { minuteTick } from "@supaterm/client-runtime/clock";
import { isEditableFocused } from "../lib/editableFocus";
import { isScopedSelectAllEvent } from "../lib/selectAll";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { attachSidebarTree } from "../lib/sidebarTree";
import {
  SidebarDragBoundary,
  SidebarSectionHeader,
  SidebarSectionPlaceholder,
  SIDEBAR_DRAG_LABEL_HEIGHT,
} from "./sidebar/SidebarListMarkers";
import {
  buildSidebarInboxItems,
  buildSidebarListItems,
  previewDraggedInbox,
  threadShellKey,
  sidebarListLayoutKey,
  type SidebarThreadGroupLayout,
  type SidebarListedDraft,
} from "./Sidebar.list";
import {
  toggleCollapsedThreadGroup,
  localDayStartMs,
  type InboxGrouping,
} from "@supaterm/client-runtime/state/thread-grouping";
import { SidebarPendingThreadRow } from "./SidebarPendingThreadRow";
import { publishThreadJumpTargets, sidebarPickerSource } from "./sidebar/threadJumpTargets";
import { useThreadOutbox } from "../state/threadOutbox";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { type EnvironmentId, ProjectId, type ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ContextMenuSource } from "@supaterm/contracts/ipc";
import {
  type KeybindingCommand,
  THREAD_JUMP_KEYBINDING_COMMANDS,
} from "@supaterm/contracts/keybindings";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag as moveThreadContextDragGhost,
} from "./chat/threadContextDrag";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import { requestCustomSnooze } from "./customSnoozeDialogStore";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import {
  DndContext,
  useSensor,
  useSensors,
  type AutoScrollOptions,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { canSnooze, threadWokeAt } from "@supaterm/client-runtime/state/thread-snooze";
import {
  availableSelectedKeys,
  planThreadAdvance,
} from "@supaterm/client-runtime/state/thread-selection";
import {
  asLaunchingThread,
  captainsFirst,
  createInboxReturnTracker,
  inboxActiveOrder,
  isThreadWorking,
} from "@supaterm/client-runtime/state/thread-inbox";
import {
  adjacentGroupMembers,
  pinnedThreadsByGroup,
  placePinnedGroups,
  placeWorkingThreads,
  threadGroupPinTargets,
  threadGroupDestinations,
  threadGroupProjectIcons,
} from "@supaterm/client-runtime/state/thread-groups";
import {
  activeSortKeys,
  createMemoizedDoneThreadSorter,
  sortDoneThreads,
  sortSnoozedThreads,
} from "@supaterm/client-runtime/state/thread-sort";
import {
  threadRuntimeBlocksDone,
  threadRuntimeCanArchive,
  type EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/models";
import {
  hasUnseenCompletion,
  threadsAttention,
} from "@supaterm/client-runtime/state/thread-row-status";
import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@supaterm/client-runtime/environment";
import { PlusIcon } from "@supaterm/icons";
import { withoutOfflineEnvironmentThreads } from "@supaterm/client-runtime/state/presentation";
import {
  resolveListedAncestorThreadRef,
  type OlderDoneScope,
} from "@supaterm/client-runtime/state/threads";
import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { type AnyRouter, type HistoryState, useMatches, useRouter } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { isElectron } from "../env";
import {
  shortcutLabelForCommand,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../keybindings";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { isMacPlatform } from "~/lib/utils";
import { readLocalApi } from "../localApi";
import { useSidebarPendingFileDropStore } from "../sidebarPendingFileDropStore";
import { SidebarFolderDrop } from "./sidebar/SidebarFolderDrop";
import {
  getProjectOrderKey,
  pickableProjectGroups,
  projectDisplayLookups,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import {
  filterSidebarProjectScopeKeysByEnvironment,
  isInSidebarScope,
  projectGroupsInEnvironment,
  projectGroupsSpanEnvironments,
  resolveSidebarScope,
  getSidebarProjectSettingsKey,
  type SidebarProjectSnapshot,
  type SidebarScope,
} from "../sidebarProjectGrouping";
import { useUiStateStore } from "../uiStateStore";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../threadSelectionStore";
import {
  canTurnThreadIntoProject,
  useMarkThreadVisited,
  useThreadActions,
} from "../hooks/useThreadActions";
import {
  captainMenuState,
  captainOfMenu,
  groupThreadsFor,
  linkedCaptainOf,
} from "@supaterm/client-runtime/state/captain";
import {
  captainRefOf,
  readCaptainClaims,
  readCaptains,
  readCaptainsFor,
  threadRefsOf,
  useMoveToCaptain,
} from "../hooks/useMoveToCaptain";
import { useSetThreadCaptain } from "../hooks/useSetThreadCaptain";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { startNewThread, useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useOrderWhileOpen } from "../hooks/useOrderWhileOpen";
import { newThreadOnBranch } from "../hooks/useThreadActionMenu";
import { useProjectPin } from "../hooks/useProjectGroupUpdate";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { type CommandInvocation, registerCommands } from "../shortcuts/dispatcher";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { registerAdvanceToNextThread } from "../advanceToNextThread";
import { registerMarkDoneAndAdvance, registerSnoozeAndAdvance } from "../markDoneAndAdvance";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { usePickerShortcuts } from "../hooks/usePickerShortcuts";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useMediaQuery } from "../hooks/useMediaQuery";
import {
  useClientHostEnvironmentId,
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  useEnvironmentMachines,
  useOfflineEnvironmentIds,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useKnownEnvironments } from "../state/shell";
import {
  readEnvironmentCaptainsEnabled,
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  useAllEnvironmentProjectSnapshotsReady,
  useProjects,
  useScratchWorkspaceRoots,
  useServerConfigEnvironmentIds,
  useDelegatedUnderParent,
  useQuietSidebarThreadShells,
  useThreadRefs,
} from "../state/entities";
import { useSidebarThreadNavigation } from "../hooks/useSidebarThreadNavigation";
import { usePagePanelRef } from "../state/pagePanel";
import { environmentPresentations } from "../state/presentation";
import { deriveProviderEntriesByEnvironment } from "../providerInstances";
import { primaryServerKeybindingsAtom } from "../state/server";
import { environmentProjects, projectIconFallbacksByKeyAtom } from "../state/projects";
import {
  beginTriage,
  environmentThreadShells,
  isLatestPendingTriage,
  threadEnvironment,
} from "../state/threads";
import { useOlderDoneShelf, useOlderDoneShelfGrowth } from "../state/olderDoneShelf";
import { threadTriagePermitted, useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "../state/session";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { canShareWithGuestAtom } from "./chat/guestShareAvailability";
import { openGuestShareDialog } from "./chat/guestShareDialogState";
import { threadCanStartHandoff } from "@supaterm/client-runtime/state/peerLinks";
import { canMoveThreadWorkspace, openThreadWorkspaceDialog } from "../state/threadWorkspace";
import { openThreadHandoffDialog, readCanMoveThreads } from "../state/threadHandoff";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import type { SidebarThreadSummary } from "../types";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import { cn } from "~/lib/utils";
import {
  buildDraftActionMenuItems,
  buildCaptainMoveItems,
  buildGroupMenuItems,
  buildSidebarThreadMenuItems,
  canMarkLatestRunUnread,
  joinMenuGroups,
  isThreadTriageAction,
  threadActionRequiresOperate,
} from "./threadActionMenu.logic";
import { closeThreadPopout, isThreadPoppedOut, threadPopoutsSupported } from "../threadPopoutStore";
import { popOutThread } from "../threadPopoutActions";
import {
  orderSidebarRows,
  applySidebarThreadDrop,
  filterSidebarV2VisibleThreads,
  buildBulkTitleRegenerationContextMenuItem,
  buildBulkUnpinContextMenuItem,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
  orderItemsByPreferredIds,
  planSidebarGroupMove,
  planSidebarThreadDrop,
  resolveAdjacentThreadId,
  resolveSidebarSweepKeys,
  resolveSidebarDropTarget,
  savedOrderWithThreadGroups,
  resolveSidebarDropVerb,
  resolveSidebarReorderableThreadKeys,
  resolveSidebarThreadSection,
  type SidebarSweepAction,
  shouldNavigateAfterThreadPark,
  isSidebarGroupId,
  sidebarListItemId,
  sidebarThreadKeyAtY,
  sortInboxThreadsByReturn,
  sortPinnedThreadsForSidebar,
  sortWorkingThreadsBySend,
  useSnoozeWakeClock,
  threadShortcutContext,
  useThreadJumpHintsVisible,
  type SidebarSection,
} from "./Sidebar.logic";
import {
  createSidebarCollisionDetection,
  createSidebarGroupCollisionDetection,
  createSidebarSortingStrategy,
  isOverMoveTarget,
  restingBox,
  restrictBelowSidebarLabel,
  sidebarProjectGroupBlocks,
  restrictCarriedRowsToScrollContent,
} from "./Sidebar.drag";
import { SidebarPointerSensor } from "./Sidebar.pointer";
import { createSidebarListMotion } from "./Sidebar.motion";
import { createSidebarShiftGuard } from "./Sidebar.shiftGuard";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "./Sidebar.snooze";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  resolveSidebarRouteReveal,
  type SidebarRouteReveal,
  useActiveRowReveal,
} from "./sidebar/routeReveal";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { titleRegenerationToast } from "./threadTitleRegenerationToast";
import { copyThreadReference } from "../lib/copyThreadReference";
import { onNavigationBlocked } from "../lib/navigationBlockers";
import { threadChipCopyTarget } from "@supaterm/client-runtime/thread-reference";
import { SidebarContent, SidebarGroup, useSidebarMobile } from "./ui/sidebar";
import {
  joinableGroups,
  openThreadGroupDialog,
  ungrouped,
  useSetThreadGroups,
} from "./ThreadGroupDialog";
import {
  SidebarThreadGroup,
  useThreadGroupOutlines,
  type ThreadGroupOutline,
} from "./sidebar/SidebarThreadGroup";
import { SidebarChromeFooter, SidebarChromeHeader } from "./sidebar/SidebarChrome";
import { isSidebarUtilityPage } from "./sidebar/mainAppLocation";
import { SidebarNewThreadButton, SidebarScopeFilter } from "./sidebar/SidebarHeaderActions";
import { SidebarProjectFilterSubmenu } from "./sidebar/SidebarProjectFilterSubmenu";
import { SidebarThreadListMenu } from "./sidebar/SidebarThreadListMenu";
import { SidebarGroupHeader } from "./sidebar/SidebarGroupHeader";
import { deleteSelectedThreadEntries } from "../lib/threadBatchDelete";
import { DraftId, useComposerDraftStore, usePromotingDraftThreadKeys } from "../composerDraftStore";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useChatPaneStore } from "../chatPanes/store";
import { useShallow } from "zustand/react/shallow";
import { openThreadBeside } from "../chatPanes/actions";
import { threadDeleteConfirmation } from "../lib/threadDeleteConfirmation";
import { COMPACT_THREAD_ROW_LAYOUT, resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { resolveSidebarThreadRows } from "./sidebar/sidebarThreadRows";
import { SortableThreadRow, type SidebarProviderEntry } from "./sidebar/SidebarThreadRow";
import {
  SidebarDraftRow,
  useDraftTerminalLabels,
  useSidebarDrafts,
} from "./sidebar/SidebarDraftRow";
import { msg, useGT, T, useMessages, plural, part, type M } from "gt-react";
import { restoreFocusOnThreadReenter } from "../lib/terminalFocus";

declare module "@tanstack/react-router" {
  interface HistoryState {
    sidebarFileDropId?: string;
  }
}

let nextFileDropNavigationId = 0;

function sameSidebarProviderEntries(
  left: ReadonlyMap<string, SidebarProviderEntry>,
  right: ReadonlyMap<string, SidebarProviderEntry>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [instanceId, entry] of right) {
    const other = left.get(instanceId);
    if (
      other === undefined ||
      other.driverKind !== entry.driverKind ||
      other.enabled !== entry.enabled ||
      other.displayName !== entry.displayName ||
      other.initials !== entry.initials ||
      other.accentColor !== entry.accentColor ||
      other.acpRegistryAgentId !== entry.acpRegistryAgentId ||
      other.acpRegistryIconUrl !== entry.acpRegistryIconUrl ||
      other.models !== entry.models
    ) {
      return false;
    }
  }
  return true;
}

// Threads on non-primary environments resolve their provider entry from their
// own environment's config: default instance ids are driver slugs, so a flat
// map would collide across environments.
export const sidebarProviderEntriesAtom = Atom.make((get) => {
  const providersByEnvironment = get(providersByEnvironmentIgnoringCheckedAtAtom);
  const derived = deriveProviderEntriesByEnvironment(
    [...get(environmentPresentations.serverConfigsAtom)].map(
      ([environmentId, config]) =>
        [environmentId, providersByEnvironment.get(environmentId) ?? [], config.settings] as const,
    ),
  );
  const previous = Option.getOrNull(
    get.self<ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>>(),
  );
  const next = new Map<string, ReadonlyMap<string, SidebarProviderEntry>>();
  let changed = previous === null || previous.size !== derived.size;
  for (const [environmentId, entries] of derived) {
    const prior = previous?.get(environmentId);
    if (prior !== undefined && sameSidebarProviderEntries(prior, entries)) {
      next.set(environmentId, prior);
    } else {
      next.set(environmentId, entries);
      changed = true;
    }
  }
  return !changed && previous !== null ? previous : next;
}).pipe(Atom.withLabel("sidebar-provider-entries"));

// Most sidebar renders, such as each environment's reconnect, leave a row's props unchanged.
const MemoSortableThreadRow = memo(SortableThreadRow);

// Rows call the strategy only while dragging, so between drags one fixed strategy keeps them still.
const IDLE_SORTING_STRATEGY = () => null;

const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();
// Collapsed shelves share one empty list so a route change alone does not
// give the sidebar list a new identity.
const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];
const NO_HIDDEN_ENVIRONMENTS: ReadonlySet<EnvironmentId> = new Set();

// Done-tail paging: recent history is the common lookup; the deep tail
// stays behind an explicit Show more.
const THREAD_TRAVERSAL_COMMANDS: ReadonlyArray<KeybindingCommand> = [
  "thread.previous",
  "thread.next",
];
const DONE_TAIL_INITIAL_COUNT = 10;
const DONE_TAIL_PAGE_COUNT = 25;
const PINNED_SHELF_EXPANDED_KEY = "supaterm:sidebar:pinned-expanded";
const ACTIVE_SHELF_EXPANDED_KEY = "supaterm:sidebar:active-expanded";
const DONE_SHELF_EXPANDED_KEY = "supaterm:sidebar:done-expanded";
const SNOOZED_SHELF_EXPANDED_KEY = "supaterm:sidebar:snoozed-expanded";
const WORKING_SHELF_EXPANDED_KEY = "supaterm:sidebar:working-expanded";
const COLLAPSED_THREAD_GROUPS_KEY = "supaterm:sidebar:collapsed-thread-groups";
const CollapsedThreadGroups = Schema.Array(Schema.String);

// When this client saw each thread leave the Working shelf.
// Module scope keeps the inbox order across routes that unmount the sidebar.
const inboxReturns = createInboxReturnTracker();
const sortDone = createMemoizedDoneThreadSorter<EnvironmentThreadShell>();

type SidebarOptimisticDrop = {
  readonly key: string;
  readonly sourceSection: SidebarSection;
  readonly section: "pinned" | "active";
  readonly occurredAt: string;
  readonly clearsSnooze: boolean;
  /** Full destination order for pinned and placed Active drops. */
  readonly order: readonly string[] | null;
  readonly keysAtDrop: ReadonlyMap<string, string | null>;
  readonly assignedKeys: ReadonlyMap<string, string>;
  /** Set when the drop moves the thread to another thread group (`to`), or out of its group. */
  readonly group?: { readonly from: string | null; readonly to: ThreadGroup | null };
};

/** Stays in the section its rename began in, so a run or a settle does not take the typed title. */
interface SidebarRenamingRow {
  readonly key: string;
  readonly section: SidebarSection;
}

interface SidebarThreadPartitionInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly scope: SidebarScope;
  /** Tasks linked environments run for a listed thread; they show under it. */
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly serverThreadKeys: ReadonlySet<string>;
  readonly serverConfigs: ReadonlySet<EnvironmentId>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly hiddenEnvironmentIds: ReadonlySet<EnvironmentId>;
  /** The open thread's row, set only while its environment is hidden. */
  readonly keptThreadKey: string | null;
  readonly snoozeWakeTickAt: number;
  readonly inboxReturnsVersion: number;
  readonly renamingRow: SidebarRenamingRow | null;
}

const EMPTY_ORDER_KEYS: ReadonlyMap<string, string | null> = new Map();
const EMPTY_REORDERABLE_KEYS: ReadonlySet<string> = new Set();

function deriveSidebarReorderKeys(input: {
  readonly enabled: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly activeThreads: readonly EnvironmentThreadShell[];
  readonly visibleThreads: readonly EnvironmentThreadShell[];
  readonly inboxReturnAt: (thread: EnvironmentThreadShell) => number | undefined;
  readonly draggableThreadKeys: ReadonlySet<string>;
  readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly operableEnvironments: ReadonlySet<EnvironmentId>;
}) {
  if (!input.enabled) {
    return {
      pinnedKeysById: EMPTY_ORDER_KEYS,
      activeKeysById: EMPTY_ORDER_KEYS,
      reorderableKeys: EMPTY_REORDERABLE_KEYS,
    };
  }
  const pinnedKeysById = new Map(
    input.threads.map((thread) => [threadShellKey(thread), thread.pinOrderKey ?? null] as const),
  );
  const activeKeysById = new Map<string, string | null>(
    input.threads.map((thread) => [threadShellKey(thread), thread.activeOrderKey ?? null] as const),
  );
  for (const [thread, key] of activeSortKeys(
    input.activeThreads,
    inboxActiveOrder(input.inboxReturnAt),
    input.visibleThreads,
  )) {
    activeKeysById.set(threadShellKey(thread), key);
  }
  const reorderableKeys = new Set<string>();
  for (const key of input.draggableThreadKeys) {
    const thread = input.threadByKey.get(key);
    if (thread && input.operableEnvironments.has(thread.environmentId)) {
      reorderableKeys.add(key);
    }
  }
  return { pinnedKeysById, activeKeysById, reorderableKeys };
}

function scrollSidebarToTop(content: HTMLElement | null) {
  content?.closest("[data-slot=scroll-area-viewport]")?.scrollTo({ top: 0 });
}

/** A selected thread can lose its row, as in a collapsed group. Bulk actions must leave it alone. */
function selectedListedThreadKeys(listedThreadKeys: readonly string[]): string[] {
  const { selectedThreadKeys } = useThreadSelectionStore.getState();
  return [...availableSelectedKeys(selectedThreadKeys, new Set(listedThreadKeys))];
}

const NO_DRAGGED_ORDER: readonly string[] = [];

function resolveDraggedDoneOrder(input: {
  readonly drag: { readonly activeKey: string; readonly occurredAt: string };
  readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly doneThreads: readonly EnvironmentThreadShell[];
}): readonly string[] {
  const { drag, threadByKey, doneThreads } = input;
  const thread = threadByKey.get(drag.activeKey);
  if (thread === undefined) return NO_DRAGGED_ORDER;
  return sortDoneThreads([
    ...doneThreads.filter((candidate) => threadShellKey(candidate) !== drag.activeKey),
    applySidebarThreadDrop(thread, "done", drag.occurredAt),
  ]).map(threadShellKey);
}

// A collapsed shelf still shows the open thread, so the route never hides
// its row, highlight, or wake and reopen affordances.
function routeThreadOnly(
  threads: readonly EnvironmentThreadShell[],
  routeThreadKey: string | null,
): readonly EnvironmentThreadShell[] {
  if (routeThreadKey === null) return EMPTY_THREADS;
  const routeThread = threads.find((thread) => threadShellKey(thread) === routeThreadKey);
  return routeThread === undefined ? EMPTY_THREADS : [routeThread];
}

// Everything Sidebar derives from thread shells. Computed inside one hook so
// each value reaches the component frozen and cached on its real inputs: in
// the component body, later hook calls made the compiler treat these maps as
// possibly mutated and recompute them, and every dnd-kit input with them.
function useSidebarThreads(input: {
  readonly scopeKey: string | null;
  readonly scope: SidebarScope;
  readonly serverConfigs: ReadonlySet<EnvironmentId>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly hiddenEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly keptThreadKey: string | null;
  readonly renamingRow: SidebarRenamingRow | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly routeRowThreadKey: string | null;
  readonly dragging: boolean;
  readonly grouping: InboxGrouping | null;
  readonly drafts: readonly SidebarListedDraft[];
  readonly departingThreadKey: string | null;
}) {
  const m = useMessages();
  const {
    scopeKey,
    scope,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    hiddenEnvironmentIds,
    keptThreadKey,
    renamingRow,
    threads,
    routeRowThreadKey,
    departingThreadKey,
  } = input;
  const shelfRouteThreadKey = routeRowThreadKey === departingThreadKey ? null : routeRowThreadKey;
  const serverThreadRefs = useThreadRefs();
  const delegatedUnderParent = useDelegatedUnderParent();
  const inboxReturnsVersion = useSyncExternalStore(
    inboxReturns.subscribe,
    inboxReturns.getSnapshot,
  );
  const snoozeWakeTickAt = useSnoozeWakeClock(threads);
  const [pinnedShelfExpanded, setPinnedShelfExpanded] = useLocalStorage(
    PINNED_SHELF_EXPANDED_KEY,
    true,
    Schema.Boolean,
  );
  const [activeShelfExpanded, setActiveShelfExpanded] = useLocalStorage(
    ACTIVE_SHELF_EXPANDED_KEY,
    true,
    Schema.Boolean,
  );
  const [doneShelfExpanded, setDoneShelfExpanded] = useLocalStorage(
    DONE_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [snoozedShelfExpanded, setSnoozedShelfExpanded] = useLocalStorage(
    SNOOZED_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [workingShelfExpanded, setWorkingShelfExpanded] = useLocalStorage(
    WORKING_SHELF_EXPANDED_KEY,
    false,
    Schema.Boolean,
  );
  const [collapsedThreadGroups, setCollapsedThreadGroups] = useLocalStorage(
    COLLAPSED_THREAD_GROUPS_KEY,
    [],
    CollapsedThreadGroups,
  );
  const collapsedThreadGroupKeys = new Set(collapsedThreadGroups);
  // The done tail renders in pages: history shouldn't dominate the sidebar,
  // and the common lookups are recent. Paging restarts whenever the scope
  // changes, so a scope flip never inherits a deep page state.
  const [doneTail, setDoneTail] = useState({
    scopeKey,
    count: DONE_TAIL_INITIAL_COUNT,
  });
  if (doneTail.scopeKey !== scopeKey) {
    setDoneTail({ scopeKey, count: DONE_TAIL_INITIAL_COUNT });
  }
  const doneVisibleCount =
    doneTail.scopeKey === scopeKey ? doneTail.count : DONE_TAIL_INITIAL_COUNT;

  const serverThreadKeys = new Set(serverThreadRefs.map(scopedThreadKey));
  const partition = partitionSidebarThreads({
    threads,
    scope,
    delegatedUnderParent,
    serverThreadKeys,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    hiddenEnvironmentIds,
    keptThreadKey,
    snoozeWakeTickAt,
    inboxReturnsVersion,
    renamingRow,
  });

  const { pinnedThreads, activeThreads, workingThreads, snoozedThreads, doneThreads } = partition;
  // Older done threads load in pages; the shelf lists them only as far as they are loaded.
  const olderDoneShelf = useOlderDoneShelf({
    scopes: olderDoneScopes(
      [...serverConfigs].filter((environmentId) => !hiddenEnvironmentIds.has(environmentId)),
      scope,
    ),
    expanded: doneShelfExpanded,
    visibleCount: doneVisibleCount,
  });
  const listedDoneThreads = doneThreads.filter(olderDoneShelf.isListed);
  const olderDoneFailed = useOlderDoneShelfGrowth(olderDoneShelf, listedDoneThreads);
  const doneCount = doneThreads.length + olderDoneShelf.unloadedCount(partition.visibleThreads);
  const visibleDoneThreads = (() => {
    const visible = listedDoneThreads.slice(0, doneVisibleCount);
    // The open thread must never hide under "Show more": navigating into a
    // deep done thread (search, deep link) pulls its row into the visible
    // tail so the highlight and the reopen affordance stay reachable.
    if (
      shelfRouteThreadKey !== null &&
      !visible.some((thread) => threadShellKey(thread) === shelfRouteThreadKey)
    ) {
      const routeThread = doneThreads.find(
        (thread) => threadShellKey(thread) === shelfRouteThreadKey,
      );
      if (routeThread !== undefined) visible.push(routeThread);
    }
    // A group's shown members list together under one heading, at its newest member's place.
    return adjacentGroupMembers(visible.length === doneThreads.length ? doneThreads : visible);
  })();
  const renderedDoneThreads = doneShelfExpanded
    ? visibleDoneThreads
    : routeThreadOnly(visibleDoneThreads, shelfRouteThreadKey);
  const visibleSnoozedThreads = snoozedShelfExpanded
    ? snoozedThreads
    : routeThreadOnly(snoozedThreads, shelfRouteThreadKey);
  // Sending a message folds the open thread into the Working shelf, and its
  // row must stay visible there.
  const visibleWorkingThreads = workingShelfExpanded
    ? workingThreads
    : routeThreadOnly(workingThreads, routeRowThreadKey);
  // Dragging exposes the full saved pin order without changing the preference.
  const pinnedShelfVisible = pinnedShelfExpanded || input.dragging;
  const visiblePinnedThreads = pinnedShelfVisible
    ? pinnedThreads
    : routeThreadOnly(pinnedThreads, routeRowThreadKey);
  // With a grouping, the groups fold instead of the section.
  const activeShelfVisible = activeShelfExpanded || input.dragging || input.grouping !== null;
  const visibleActiveThreads = activeShelfVisible
    ? activeThreads
    : routeThreadOnly(activeThreads, routeRowThreadKey);
  const sectionByThreadKey = new Map<string, SidebarSection>();
  for (const [list, section] of [
    [pinnedThreads, "pinned"],
    [activeThreads, "active"],
    [workingThreads, "working"],
    [snoozedThreads, "snoozed"],
    [doneThreads, "done"],
  ] as const) {
    for (const thread of list) sectionByThreadKey.set(threadShellKey(thread), section);
  }
  // Collapsed shelves show only the open thread, which lists without its group heading.
  const outlinedSections: SidebarSection[] = [
    ...(pinnedShelfVisible ? (["pinned"] as const) : []),
    ...(activeShelfVisible ? (["active"] as const) : []),
    ...(workingShelfExpanded ? (["working"] as const) : []),
    ...(snoozedShelfExpanded ? (["snoozed"] as const) : []),
    ...(doneShelfExpanded ? (["done"] as const) : []),
  ];
  const outlinedThreads = (section: SidebarSection, threads: readonly EnvironmentThreadShell[]) =>
    [section, outlinedSections.includes(section) ? threads : EMPTY_THREADS] as const;
  const threadGroupOutlines = useThreadGroupOutlines({
    sections: [
      outlinedThreads("pinned", visiblePinnedThreads),
      outlinedThreads("active", activeThreads),
      outlinedThreads("working", visibleWorkingThreads),
      outlinedThreads("snoozed", visibleSnoozedThreads),
      outlinedThreads("done", renderedDoneThreads),
    ],
    routeKey: routeRowThreadKey,
    doneThreads,
    loadedThreads: threads,
  });
  const threadGroupLayout: SidebarThreadGroupLayout = {
    sections: new Set(outlinedSections),
    collapsed: threadGroupOutlines.collapsed,
    routeThreadKey: routeRowThreadKey,
  };
  const inboxItems = buildSidebarInboxItems(
    {
      grouping: input.grouping,
      drafts: activeShelfVisible ? input.drafts : input.drafts.filter((draft) => draft.open),
      active: visibleActiveThreads,
      working: workingThreads,
      visibleWorking: visibleWorkingThreads,
      collapsedGroups: collapsedThreadGroupKeys,
      routeThreadKey: routeRowThreadKey,
      threadGroupLayout,
    },
    m,
  );
  const inboxThreadsByKey = new Map(
    [...activeThreads, ...workingThreads].map((thread) => [threadShellKey(thread), thread]),
  );
  const orderedThreads = [
    ...visiblePinnedThreads,
    ...inboxItems.flatMap((item) => {
      const thread = item.kind === "thread" ? inboxThreadsByKey.get(item.key) : undefined;
      return thread ? [thread] : [];
    }),
    ...visibleSnoozedThreads,
    ...renderedDoneThreads,
  ];
  const orderedThreadKeys = orderedThreads.map(threadShellKey);
  const { outlines } = threadGroupOutlines;
  return {
    inboxItems,
    threadGroupLayout,
    threadGroupOutlines,
    ...partition,
    threads,
    serverThreadKeys,
    doneVisibleCount,
    doneCount,
    olderDoneShelf,
    olderDoneFailed,
    hiddenDoneCount: Math.max(0, doneCount - visibleDoneThreads.length),
    showMoreDone: () =>
      setDoneTail((current) => ({
        scopeKey: current.scopeKey,
        count: current.count + DONE_TAIL_PAGE_COUNT,
      })),
    pinnedShelfVisible,
    togglePinnedShelf: () => setPinnedShelfExpanded((value) => !value),
    activeShelfVisible,
    toggleActiveShelf: () => setActiveShelfExpanded((value) => !value),
    doneShelfExpanded,
    toggleDoneShelf: () => setDoneShelfExpanded((value) => !value),
    snoozedShelfExpanded,
    toggleSnoozedShelf: () => setSnoozedShelfExpanded((value) => !value),
    workingShelfExpanded,
    toggleWorkingShelf: () => setWorkingShelfExpanded((value) => !value),
    collapsedThreadGroups,
    collapsedThreadGroupKeys,
    toggleThreadGroup: (key: string) =>
      setCollapsedThreadGroups((keys) => toggleCollapsedThreadGroup(keys, key)),
    visiblePinnedThreads,
    renderedDoneThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    // A collapsed group's rows are not listed. The open thread stays, so marking it done still
    // finds the thread after it.
    orderedThreadKeys:
      threadGroupLayout.collapsed.size === 0
        ? orderedThreadKeys
        : orderedThreadKeys.filter(
            (key) => key === routeRowThreadKey || !outlines.get(key)?.collapsed,
          ),
    threadByKey: new Map(orderedThreads.map((thread) => [threadShellKey(thread), thread] as const)),
    doneThreadKeys: new Set(doneThreads.map(threadShellKey)),
    snoozedThreadKeys: new Set(snoozedThreads.map(threadShellKey)),
    sectionByThreadKey,
    renamingRowVisible: renamingRow === null || orderedThreadKeys.includes(renamingRow.key),
    pinnedKeys: pinnedThreads.map(threadShellKey),
    activeKeys: activeThreads.map(threadShellKey),
  };
}

/** The sidebar's scope per environment: the scoped projects there, or every project. */
function olderDoneScopes(
  environmentIds: ReadonlyArray<EnvironmentId>,
  scope: SidebarScope,
): ReadonlyArray<OlderDoneScope> {
  const { memberKeys } = scope;
  const scopedEnvironmentIds =
    scope.environmentId === null
      ? environmentIds
      : environmentIds.filter((environmentId) => environmentId === scope.environmentId);
  if (memberKeys === null) {
    return scopedEnvironmentIds.map((environmentId) => ({ environmentId, projectIds: null }));
  }
  return scopedEnvironmentIds.flatMap((environmentId) => {
    const prefix = `${environmentId}:`;
    const projectIds = [...memberKeys].flatMap((key) =>
      key.startsWith(prefix) ? [ProjectId.make(key.slice(prefix.length))] : [],
    );
    return projectIds.length === 0 ? [] : [{ environmentId, projectIds }];
  });
}

function partitionSidebarThreads(input: SidebarThreadPartitionInput) {
  const { threads, scope, serverThreadKeys, serverConfigs, optimisticDrop } = input;
  // Snooze classification uses a real clock, not the quantized minute: wake
  // times are second-precise and a woken thread must not linger on the
  // shelf for the rest of the minute.
  const preciseNow = new Date(Math.max(Date.now(), input.snoozeWakeTickAt)).toISOString();
  const listed = filterSidebarV2VisibleThreads(threads, scope, input.delegatedUnderParent);
  const visible = withoutOfflineEnvironmentThreads(
    listed,
    input.hiddenEnvironmentIds,
    input.keptThreadKey,
  );
  const inboxObservation = inboxReturns.observe(threads);
  const pinned: EnvironmentThreadShell[] = [];
  const active: EnvironmentThreadShell[] = [];
  const working: EnvironmentThreadShell[] = [];
  // Only inbox threads fold into Working. Pins stay where the user put them, and snoozed or done
  // threads keep their shelves. A manual move skips the exit grace.
  const isWorking = (thread: EnvironmentThreadShell) =>
    optimisticDrop?.key === threadShellKey(thread)
      ? isThreadWorking(thread)
      : inboxObservation.isWorking(thread);
  const snoozed: EnvironmentThreadShell[] = [];
  const done: EnvironmentThreadShell[] = [];
  const { draggableThreadKeys } = resolveSidebarReorderableThreadKeys({
    threads: visible,
    serverThreadKeys,
    serverConfigs,
    connectedEnvironmentIds: input.connectedEnvironmentIds,
  });
  const held = input.renamingRow;
  let editing: EnvironmentThreadShell | undefined;
  for (const thread of visible) {
    const threadKey = threadShellKey(thread);
    if (threadKey === held?.key) {
      editing = thread;
    } else if (optimisticDrop?.key === threadKey) {
      const projected = applySidebarThreadDrop(
        thread,
        optimisticDrop.section,
        optimisticDrop.occurredAt,
        optimisticDrop.assignedKeys.get(threadKey),
      );
      const grouped = optimisticDrop.group
        ? { ...projected, group: optimisticDrop.group.to }
        : projected;
      (optimisticDrop.section === "pinned" ? pinned : active).push(
        optimisticDrop.clearsSnooze
          ? grouped
          : { ...grouped, snoozedAt: thread.snoozedAt, snoozedUntil: thread.snoozedUntil },
      );
    } else if (
      optimisticDrop?.section === "pinned" &&
      thread.pinnedAt == null &&
      optimisticDrop.assignedKeys.has(threadKey)
    ) {
      // A drop can pin a member of the thread's group. Hold it in Pinned until that lands.
      pinned.push({
        ...thread,
        pinnedAt: optimisticDrop.occurredAt,
        pinOrderKey: optimisticDrop.assignedKeys.get(threadKey)!,
      });
    } else {
      const section = resolveSidebarThreadSection(thread, preciseNow);
      (section === "snoozed"
        ? snoozed
        : section === "done"
          ? done
          : section === "pinned"
            ? pinned
            : active
      ).push(thread);
    }
  }
  placePinnedGroups(pinned, active);
  // A captain is always at work, and its row is where the user finds everything it runs.
  placeWorkingThreads(active, working, (thread) => !thread.captain && isWorking(thread));
  if (editing && held) {
    const sections = { pinned, active, working, snoozed, done };
    sections[held.section].push(editing);
  }
  const sortedPinned = sortPinnedThreadsForSidebar(pinned);
  const sortedActive = sortInboxThreadsByReturn(active, inboxObservation.returnedAt, visible);
  // A pending reorder can split a group, so its members are put back together.
  return {
    pinnedThreads: adjacentGroupMembers(
      optimisticDrop?.section !== "pinned" || optimisticDrop.order === null
        ? sortedPinned
        : orderItemsByPreferredIds({
            items: sortedPinned,
            preferredIds: optimisticDrop.order,
            getId: threadShellKey,
          }),
    ),
    draggableThreadKeys,
    threadsNeedingUser: active.filter((thread) =>
      thread.captain ? threadsAttention([thread]).length > 0 : !isWorking(thread),
    ).length,
    activeThreads: captainsFirst(
      adjacentGroupMembers(
        optimisticDrop?.section !== "active" || optimisticDrop.order === null
          ? sortedActive
          : orderItemsByPreferredIds({
              items: sortedActive,
              preferredIds: optimisticDrop.order,
              getId: threadShellKey,
            }),
        true,
      ),
      true,
    ),
    workingThreads: adjacentGroupMembers(sortWorkingThreadsBySend(working), true),
    snoozedThreads: adjacentGroupMembers(sortSnoozedThreads(snoozed), true),
    doneThreads: sortDone(done),
    visibleThreads: visible,
    hidesOfflineThreads: visible.length < listed.length,
    snoozeNow: preciseNow,
    inboxReturnAt: inboxObservation.returnedAt,
  };
}

function isOptimisticDropReleased(input: {
  readonly optimisticDrop: SidebarOptimisticDrop;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pinnedKeys: readonly string[];
  readonly activeKeys: readonly string[];
  readonly now: string;
}): boolean {
  const { optimisticDrop, threads, pinnedKeys, activeKeys, now } = input;
  const canonicalByKey = new Map(threads.map((thread) => [threadShellKey(thread), thread]));
  const thread = canonicalByKey.get(optimisticDrop.key);
  if (thread === undefined || thread.archivedAt !== null) return true;
  const canonicalSection = resolveSidebarThreadSection(thread, now);
  if (
    canonicalSection !== optimisticDrop.sourceSection &&
    canonicalSection !== optimisticDrop.section
  ) {
    return true;
  }
  // The group write goes last, so the drop holds its place until that write lands.
  // With thread groups off the shells list no group, so the write could never show here.
  if (
    optimisticDrop.group &&
    (thread.group?.id ?? null) === optimisticDrop.group.from &&
    readEnvironmentThreadGroupsEnabled(thread.environmentId)
  )
    return false;
  if (optimisticDrop.order === null) {
    return (
      canonicalSection === optimisticDrop.section &&
      thread.pinnedAt == null &&
      (!optimisticDrop.clearsSnooze || thread.snoozedUntil == null)
    );
  }
  if (canonicalSection !== optimisticDrop.section) return false;
  if (optimisticDrop.clearsSnooze && thread.snoozedUntil != null) return false;
  const destinationKeys = optimisticDrop.section === "pinned" ? pinnedKeys : activeKeys;
  const canonicalDestination = destinationKeys.flatMap((key) => {
    const canonical = canonicalByKey.get(key);
    return canonical === undefined ? [] : [canonical];
  });
  const keyByThread = new Map(
    canonicalDestination.map((thread) => [
      threadShellKey(thread),
      (optimisticDrop.section === "pinned" ? thread.pinOrderKey : thread.activeOrderKey) ?? null,
    ]),
  );
  const heldOrder = optimisticDrop.order;
  const heldKeys = new Set(heldOrder);
  const membershipChanged =
    destinationKeys.length !== heldOrder.length ||
    destinationKeys.some((key) => !heldKeys.has(key));
  const foreignKeyLanded = destinationKeys.some((threadKey) => {
    const currentKey = keyByThread.get(threadKey) ?? null;
    if (currentKey === (optimisticDrop.keysAtDrop.get(threadKey) ?? null)) return false;
    return currentKey !== optimisticDrop.assignedKeys.get(threadKey);
  });
  const allAssignmentsLanded = [...optimisticDrop.assignedKeys].every(
    ([threadKey, orderKey]) => keyByThread.get(threadKey) === orderKey,
  );
  return membershipChanged || foreignKeyLanded || allAssignmentsLanded;
}

// Sidebar() is large enough that the compiler cannot prove its local maps stay
// unmutated; built inside a hook they reach it frozen and cached.
function useSidebarLookups(excludedEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const gt = useGT();
  const projects = useProjects();
  const environments = useEnvironmentIdentities();
  const allServerConfigs = useServerConfigEnvironmentIds();
  const serverConfigs =
    excludedEnvironmentIds.size === 0
      ? allServerConfigs
      : new Set([...allServerConfigs].filter((id) => !excludedEnvironmentIds.has(id)));
  const scratchWorkspaceRoots = useScratchWorkspaceRoots();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const projectGroups = useSidebarProjectGroups(excludedEnvironmentIds);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectIconFallbacksByKey = useAtomValue(projectIconFallbacksByKeyAtom(groupingSettings));
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const projectDisplay = projectDisplayLookups(
    projects,
    projectGroups.map((group) => ({
      key: group.projectKey,
      label: group.displayName,
      memberProjectRefs: group.memberProjectRefs,
    })),
  );
  const projectGroupByScopeKey = new Map(
    projectGroups.map((project) => [project.projectKey, project] as const),
  );
  const projectScopeItems = [
    { value: "all", label: gt({ context: "project scope filter, every project" })`All` },
    ...pickableProjectGroups(projectGroups).map((project) => ({
      value: project.projectKey,
      label: project.displayName,
    })),
  ];
  const knownEnvironments = useKnownEnvironments();
  const environmentScopeItems = Array.from(knownEnvironments ?? [])
    .flatMap(([environmentId, enabled]) => (enabled ? [environmentId] : []))
    .map((environmentId) => ({
      environmentId,
      label: environmentLabelById.get(environmentId) ?? environmentId,
    }))
    .toSorted((left, right) => left.label.localeCompare(right.label));
  return {
    projects,
    serverConfigs,
    scratchWorkspaceRoots,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplay,
    projectGroupByScopeKey,
    projectIconFallbacksByKey,
    projectScopeItems,
    knownEnvironments,
    environmentScopeItems,
  };
}

function canOperateThreads(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
): boolean {
  return threads.every((thread) =>
    triage
      ? threadTriagePermitted(thread.environmentId)
      : readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
  );
}

function checkThreadOperations(
  threads: ReadonlyArray<Pick<SidebarThreadSummary, "environmentId">>,
  triage = false,
  m: M,
): boolean {
  if (canOperateThreads(threads, triage)) return true;
  toastManager.add({
    type: "error",
    title: m(msg("Thread action unavailable")),
    description: m(msg("This connection cannot change one or more selected threads.")),
  });
  return false;
}

const readTodayStartMs = () => localDayStartMs(Date.now());

const SIDEBAR_DRAG_DISTANCE = 6;

// dnd-kit's 20% edge zone at full speed runs the list away while the pointer rests near the bottom.
const SIDEBAR_AUTO_SCROLL: AutoScrollOptions = { threshold: { x: 0, y: 0.05 }, acceleration: 3 };

function toastThreadActionFailure(
  title: string,
  result: AtomCommandResult<unknown, unknown>,
  m: M,
) {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
  const error = squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

// Post-completion navigation validates against the CURRENT route, not the one
// captured when the command started: a user who navigated away while it was in
// flight must not be yanked back. Continuations read the router, not a render.
function readRouteThreadKey(router: AnyRouter): string | null {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  const ref = resolveActiveThreadRouteRef(target, draft);
  return ref === null ? null : scopedThreadKey(ref);
}

export default function Sidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const messages = useMessages();
  const gt = useGT();
  const excludedIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const excludedEnvironmentIds = new Set(excludedIds);
  const {
    projects,
    serverConfigs,
    scratchWorkspaceRoots,
    projectGroups,
    environmentLabelById,
    providerEntriesByEnvironment,
    projectByKey,
    projectDisplay,
    projectGroupByScopeKey,
    projectIconFallbacksByKey,
    projectScopeItems: lookupProjectScopeItems,
    knownEnvironments,
    environmentScopeItems,
  } = useSidebarLookups(excludedEnvironmentIds);
  const projectDisplayNameByKey = projectDisplay.names;
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const confirmThreadDelete = useClientSettings((s) => s.confirmThreadDelete);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const storedRowLayout = useClientSettings((s) => s.sidebarRowLayout);
  const detailedRows = useClientSettings(resolveSidebarThreadRows) === "detailed";
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const rowLayout = detailedRows
    ? resolveSidebarRowLayout(storedRowLayout)
    : COMPACT_THREAD_ROW_LAYOUT;
  const threadGrouping = useClientSettings((s) => s.sidebarThreadGrouping);
  const hideOfflineEnvironments = useClientSettings((s) => s.sidebarHideOfflineEnvironments);
  const offlineEnvironmentIds = useOfflineEnvironmentIds();
  const hiddenEnvironmentIds = hideOfflineEnvironments
    ? offlineEnvironmentIds
    : NO_HIDDEN_ENVIRONMENTS;
  const projectSortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const todayStartMs = useSyncExternalStore(minuteTick.subscribe, readTodayStartMs);
  const inboxGrouping: InboxGrouping | null =
    threadGrouping === "none"
      ? null
      : {
          by: threadGrouping,
          projects: projectGroups.map((group) => ({
            key: group.projectKey,
            label: group.displayName,
            memberProjectRefs: group.memberProjectRefs,
          })),
          environmentLabels: environmentLabelById,
          todayStartMs,
        };
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const {
    markThreadDone,
    reopenThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    confirmAndUnpinThread,
    requestThreadGroupUnpinConfirmation,
    requestThreadsUnpinConfirmation,
    setThreadAutoMarkDone,
    turnThreadIntoProject,
    reorderPinnedThread,
    reorderActiveThread,
    markThreadUnread,
    archiveThread,
    deleteThread,
  } = useThreadActions();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const regenerateThreadTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const setThreadGroup = useOrchestrationCommand(threadEnvironment.setGroup, {
    reportFailure: false,
  });
  const setThreadGroups = useSetThreadGroups();
  const setThreadCaptain = useSetThreadCaptain();
  const moveToCaptain = useMoveToCaptain();
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy path`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy branch`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy thread ID`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    },
  });
  const handleNewThread = useNewThreadHandler();
  const openAddProjectCommandPalette = () => {
    if (isMobile) setOpenMobile(false);
    openCommandPalette({ open: "add-project" });
  };
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const clientHostEnvironmentId = useClientHostEnvironmentId();
  const clearSelection = useThreadSelectionStore((s) => s.clearSelection);
  const toggleThreadSelection = useThreadSelectionStore((s) => s.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((s) => s.rangeSelectTo);
  const removeFromSelection = useThreadSelectionStore((s) => s.removeFromSelection);
  const acknowledgeWoke = useMarkThreadVisited();
  // A Settings or Usage modal keeps the thread behind it current.
  const routeTarget = useShownThreadRouteTarget().shownTarget;
  // Read matches, not location, so this agrees with the params routeTarget reads.
  const routeUtilityPathname = useMatches({
    select: (matches) =>
      matches.find((match) => isSidebarUtilityPage(match.pathname))?.pathname ?? null,
  });
  const routeDraftThread = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const routeDraftRedirect = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getPromotedDraftRedirect(routeTarget.draftId) : null,
  );
  const environmentMachineById = useEnvironmentMachines();
  const persistedProjectScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const setPersistedProjectScopeKeys = useUiStateStore((store) => store.setSidebarProjectScopeKeys);
  const persistedEnvironmentScopeId = useUiStateStore((store) => store.sidebarEnvironmentScopeId);
  const setPersistedEnvironmentScopeId = useUiStateStore(
    (store) => store.setSidebarEnvironmentScopeId,
  );
  const [threadListMenuOpen, setThreadListMenuOpen] = useState(false);
  const [projectFilterOpen, setProjectFilterOpen] = useState(false);
  // Closing a controlled menu from code skips onOpenChange, so the submenu's
  // flag, which arms the project shortcuts, has to close with it.
  const closeThreadListMenu = () => {
    setThreadListMenuOpen(false);
    setProjectFilterOpen(false);
  };
  const allProjectSnapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const allProjectConfigsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  const outboxEntries = useThreadOutbox();
  // Done threads are live shells, so opening one is plain navigation:
  // history stays readable without reopening, and sending a message or
  // starting a session reopens server-side.
  const navigateToThread = useSidebarThreadNavigation();
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  // The undo notice resizes the footer and shifts the bottom-pinned done
  // shelf. It mounts and expires apart from any reorder, so it needs its own pass.
  const undoNoticeShown = useThreadUndoNotice((state) => state.notice !== null);
  // Safari can send a click after Ctrl+click opens settings. Ignore that one
  // selection, then clear the guard when the menu opens again.
  const suppressNextScopeChangeRef = useRef(false);
  // Keep a dropped row at its destination while its server applies the
  // lifecycle command and any order-key writes. The next pickup waits for
  // this hold so a second drop cannot replace an unconfirmed placement.
  const [optimisticDrop, setOptimisticDrop] = useState<SidebarOptimisticDrop | null>(null);
  const [dragState, setDragState] = useState<{
    readonly activeKey: string;
    readonly activeSection: SidebarSection;
    readonly occurredAt: string;
    readonly activationY: number | null;
    readonly targetSection: SidebarSection | null;
    /** The thread group the dragged thread would join or stay in. */
    readonly targetGroup: string | null;
    readonly contextDrag: boolean;
  } | null>(null);
  const [projectDragging, setProjectDragging] = useState(false);
  const [actionSweep, setActionSweep] = useState<{
    action: SidebarSweepAction;
    keys: ReadonlySet<string>;
  } | null>(null);
  const [renamingThreadRef, setRenamingThreadRef] = useState<ScopedThreadRef | null>(null);
  const canOperateRenamingThread = useEnvironmentScope(
    renamingThreadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  // Losing operate access cancels the rename without committing the title, so
  // the editor does not return and take focus when access comes back.
  if (renamingThreadRef !== null && !canOperateRenamingThread) setRenamingThreadRef(null);
  const renamingThreadKey =
    renamingThreadRef !== null && canOperateRenamingThread
      ? scopedThreadKey(renamingThreadRef)
      : null;
  const [renamingSection, setRenamingSection] = useState<SidebarSection>("active");
  const [renamingTitle, setRenamingTitle] = useState("");
  const projectGroupsRef = useRef(projectGroups);
  const renamingOriginalTitleRef = useRef("");

  const threadListRef = useRef<HTMLUListElement | null>(null);
  const sidebarContentRef = useRef<HTMLDivElement | null>(null);
  const dragLabelOffsetRef = useRef(0);
  const dragCarriedRef = useRef<{ height: number; contentHeight: number } | null>(null);
  const listMotionRef = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
  const shiftGuardRef = useRef<ReturnType<typeof createSidebarShiftGuard> | null>(null);
  const dragSensorRef = useRef<SidebarPointerSensor | null>(null);
  const contextDragKeyRef = useRef<string | null>(null);
  const moveTargetRowRef = useRef<HTMLElement | null>(null);
  const dragScrollRef = useRef<{ readonly viewport: Element; readonly top: number } | null>(null);
  const routeThreadRef = resolveActiveThreadRouteRef(
    routeTarget,
    routeDraftThread,
    routeDraftRedirect,
  );
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const pagePanelRef = usePagePanelRef();
  const shortcutPanelRef = routeThreadRef ?? pagePanelRef;
  const paneThreadKeyList = useChatPaneStore(
    useShallow((state) =>
      (state.layout?.cells ?? []).flatMap((cell) =>
        cell.target.kind === "server" ? [scopedThreadKey(cell.target.threadRef)] : [],
      ),
    ),
  );
  const paneThreadKeys = new Set(paneThreadKeyList);
  // A selection made under one scope can hold threads the next scope hides.
  // The viewport outlives the scope and does not anchor, so a new list starts at the top.
  const setProjectScopeKeys = (keys: readonly string[]) => {
    clearSelection();
    setPersistedProjectScopeKeys(keys);
    scrollSidebarToTop(sidebarContentRef.current);
  };
  const changeEnvironmentFilter = (next: ReadonlySet<EnvironmentId>) => {
    const keys = filterSidebarProjectScopeKeysByEnvironment({
      groups: projectGroups,
      environmentIds: environmentScopeItems.map((item) => item.environmentId),
      keys: persistedProjectScopeKeys,
      settings: projectGroupingSettings,
      excludedEnvironmentIds: next,
    });
    clearSelection();
    useUiStateStore.setState({
      sidebarEnvironmentScopeId: null,
      sidebarExcludedEnvironmentIds: [...next],
      sidebarProjectScopeKeys: [...keys],
    });
    scrollSidebarToTop(sidebarContentRef.current);
  };
  // A scope whose project or environment is gone reads as all. The stored scope is left
  // alone, so it returns with its project or environment.
  const chosenScope = resolveSidebarScope({
    groups: projectGroups,
    keys: persistedProjectScopeKeys,
    environmentId: persistedEnvironmentScopeId,
    environments: knownEnvironments,
    settings: projectGroupingSettings,
    canClearMissingScope: allProjectSnapshotsReady && allProjectConfigsReady,
  });
  const allThreads = useQuietSidebarThreadShells();
  const threads =
    excludedEnvironmentIds.size === 0
      ? allThreads
      : allThreads.filter((thread) => !excludedEnvironmentIds.has(thread.environmentId));
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();
  const listedThreads =
    promotingDraftThreadKeys.length === 0
      ? threads
      : threads.map((thread) =>
          promotingDraftThreadKeys.includes(threadShellKey(thread))
            ? asLaunchingThread(thread)
            : thread,
        );
  const routeRowThreadKey =
    routeThreadRef === null
      ? null
      : scopedThreadKey(resolveListedAncestorThreadRef(routeThreadRef, threads));
  // Only a hidden environment's open row is kept, so other navigation leaves the partition memoized.
  const keptThreadKey =
    routeThreadRef !== null && hiddenEnvironmentIds.has(routeThreadRef.environmentId)
      ? routeRowThreadKey
      : null;
  // The open draft's first send names its thread in place; a finalized draft reached by
  // navigation resolves through its redirect instead, and still reveals.
  const routeKeyInPlace = routeDraftThread?.promotedTo != null;
  // An unsent draft or a utility page such as Pull Requests lists no row but is
  // still a route, so returning to the previous thread counts as a new route;
  // null is left for Settings' gap.
  const routeRevealKey =
    routeRowThreadKey ??
    (routeTarget?.kind === "draft"
      ? `draft:${routeTarget.draftId}`
      : routeUtilityPathname === null
        ? null
        : `page:${routeUtilityPathname}`);

  const delegatedUnderParent = useDelegatedUnderParent();
  // History, the palette and links can open a thread the scope hides or the list
  // scrolled away; a remount starts at the top, so each mount scrolls to the open
  // thread once. Render decides the widening, so the first frame of the new route
  // already lists the row; the active row's ref callback scrolls to it.
  const { hiddenThread } = resolveSidebarRouteReveal({
    reveal: routeReveal,
    routeKey: routeRevealKey,
    routeKeyInPlace,
    scope: chosenScope,
    delegatedUnderParent,
    // An unsent draft's key names no thread, so it never scans the list.
    findThread: (key) =>
      key === routeRowThreadKey
        ? threads.find((candidate) => threadShellKey(candidate) === key)
        : undefined,
  });
  const revealProject =
    hiddenThread &&
    pickableProjectGroups(projectGroups).find((group) =>
      group.memberProjectRefs.some(
        (ref) =>
          ref.environmentId === hiddenThread.environmentId &&
          ref.projectId === hiddenThread.projectId,
      ),
    );
  const revealedKeys =
    !hiddenThread || persistedProjectScopeKeys.length === 0
      ? persistedProjectScopeKeys
      : !revealProject
        ? []
        : persistedProjectScopeKeys.includes(revealProject.projectKey)
          ? persistedProjectScopeKeys
          : [...persistedProjectScopeKeys, revealProject.projectKey];
  const revealedEnvironment =
    hiddenThread && persistedEnvironmentScopeId !== hiddenThread.environmentId
      ? null
      : persistedEnvironmentScopeId;
  const sidebarScope = {
    ...(hiddenThread
      ? resolveSidebarScope({
          groups: projectGroups,
          keys: revealedKeys,
          environmentId: revealedEnvironment,
          environments: knownEnvironments,
          settings: projectGroupingSettings,
          canClearMissingScope: allProjectSnapshotsReady && allProjectConfigsReady,
        })
      : chosenScope),
    excludedEnvironmentIds,
  };
  const {
    keys: projectScopeKeys,
    groups: scopedProjectGroups,
    environmentId: scopedEnvironmentId,
  } = sidebarScope;
  // The widened scope outlives the reveal, so it is written back to the persisted
  // scope. Route changes arrive from history, links and the palette, and only this
  // component holds the project groups that decide a widening, so no single
  // navigation handler can make the write.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- persists the scope a route reveal widened; see above
  useEffect(() => {
    if (!hiddenThread) return;
    clearSelection();
    setPersistedProjectScopeKeys(revealedKeys);
    setPersistedEnvironmentScopeId(revealedEnvironment);
  }, [
    clearSelection,
    hiddenThread,
    revealedKeys,
    revealedEnvironment,
    setPersistedEnvironmentScopeId,
    setPersistedProjectScopeKeys,
  ]);
  const revealActiveRow = useActiveRowReveal(routeReveal, routeRevealKey, routeKeyInPlace);
  const scopeKey =
    scopedEnvironmentId === null && projectScopeKeys.length === 0 && excludedIds.length === 0
      ? null
      : JSON.stringify([scopedEnvironmentId, projectScopeKeys, excludedIds]);
  const menuExclusions =
    scopedEnvironmentId === null
      ? excludedEnvironmentIds
      : new Set(
          environmentScopeItems
            .filter((item) => item.environmentId !== scopedEnvironmentId)
            .map((item) => item.environmentId),
        );
  const selectedEnvironments = environmentScopeItems.filter(
    (item) => !menuExclusions.has(item.environmentId),
  );
  const scopedEnvironmentLabel =
    selectedEnvironments.length === environmentScopeItems.length
      ? null
      : selectedEnvironments.length === 0
        ? gt`No environments`
        : selectedEnvironments.map((item) => item.label).join(", ");
  const scopeLabel =
    [
      scopedProjectGroups.map((project) => project.displayName).join(", "),
      scopedEnvironmentLabel ?? "",
    ]
      .filter((label) => label !== "")
      .join(" · ") || null;
  const toggleProjectScopeKey = (key: string) =>
    setProjectScopeKeys(
      projectScopeKeys.includes(key)
        ? projectScopeKeys.filter((candidate) => candidate !== key)
        : [...projectScopeKeys, key],
    );
  const [departingThreadKey, setDepartingThreadKey] = useState<string | null>(null);
  if (departingThreadKey !== null && departingThreadKey !== routeThreadKey) {
    setDepartingThreadKey(null);
  }
  const departRouteThread = (threadKey: string) => setDepartingThreadKey(threadKey);
  const stayOnRouteThread = (threadKey: string) =>
    setDepartingThreadKey((current) => (current === threadKey ? null : current));
  const showProjectEnvironments = projectGroupsSpanEnvironments(projectGroups);
  const scratchMachineLabelFor = (
    thread: Pick<SidebarThreadSummary, "environmentId" | "projectId">,
  ) => {
    if (!showProjectEnvironments) return null;
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    if (!project || !isScratchProject(project, scratchWorkspaceRoots.get(thread.environmentId))) {
      return null;
    }
    return environmentLabelById.get(thread.environmentId) ?? null;
  };
  const environmentProjectKeys = new Set(
    projectGroupsInEnvironment(projectGroups, scopedEnvironmentId).map(
      (project) => project.projectKey,
    ),
  );
  // Pinning from a row keeps rows in place while the menu is open.
  const projectScopeItems = useOrderWhileOpen(
    lookupProjectScopeItems.filter(
      (item) => item.value === "all" || environmentProjectKeys.has(item.value),
    ),
    (item) => item.value,
    projectFilterOpen,
  );
  const projectScopeJumpLabels = usePickerShortcuts({
    picker: "project",
    open: projectFilterOpen,
    items: projectScopeItems.filter((item) => item.value !== "all"),
    fixedChoice: { item: projectScopeItems[0]!, command: "projectPicker.noProject" },
    keybindings,
    onSelect: (item) => {
      setProjectScopeKeys(item.value === "all" ? [] : [item.value]);
      closeThreadListMenu();
    },
  });
  const routeDraftIdForRows = routeTarget?.kind === "draft" ? routeTarget.draftId : null;
  const draftTerminalLabels = useDraftTerminalLabels();
  const sidebarDrafts = useSidebarDrafts(sidebarScope, routeDraftIdForRows, draftTerminalLabels);

  const openProjectSettings = useStableCallback(
    (projectGroup: SidebarProjectSnapshot, projectRef?: ScopedProjectRef) => {
      if (isMobile) {
        setOpenMobile(false);
      }
      void router.navigate({
        to: "/projects/$projectKey",
        params: {
          projectKey: getSidebarProjectSettingsKey(
            projectGroup,
            projectGroupingSettings,
            projects,
            projectRef,
          ),
        },
      });
    },
  );
  const { canPinProjectGroup, setProjectGroupPinned, toggleProjectGroupPin } = useProjectPin();
  const handleProjectSettings = useStableCallback(
    (event: ReactMouseEvent<HTMLElement>, projectGroup: SidebarProjectSnapshot) => {
      event.preventDefault();
      event.stopPropagation();
      suppressNextScopeChangeRef.current = true;
      closeThreadListMenu();
      openProjectSettings(projectGroup);
    },
  );

  const connectedEnvironmentIds = useConnectedEnvironmentIds().filter(
    (id) => !excludedEnvironmentIds.has(id),
  );
  const operableEnvironments = useEnvironmentsWithScope(
    connectedEnvironmentIds.map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const {
    serverThreadKeys,
    pinnedThreads,
    draggableThreadKeys,
    threadsNeedingUser,
    activeThreads,
    workingThreads,
    snoozedThreads,
    doneThreads,
    hidesOfflineThreads,
    visibleThreads,
    inboxReturnAt,
    snoozeNow,
    doneVisibleCount,
    doneCount,
    olderDoneShelf,
    olderDoneFailed,
    hiddenDoneCount,
    showMoreDone,
    pinnedShelfVisible,
    togglePinnedShelf,
    activeShelfVisible,
    toggleActiveShelf,
    doneShelfExpanded,
    toggleDoneShelf,
    snoozedShelfExpanded,
    toggleSnoozedShelf,
    workingShelfExpanded,
    toggleWorkingShelf,
    collapsedThreadGroups,
    collapsedThreadGroupKeys,
    toggleThreadGroup,
    visiblePinnedThreads,
    renderedDoneThreads,
    visibleSnoozedThreads,
    visibleWorkingThreads,
    inboxItems,
    threadGroupLayout,
    threadGroupOutlines: { outlines, groupOutlines, groupOutlinesByGroup, toggleGroup },
    orderedThreadKeys,
    threadByKey,
    doneThreadKeys,
    snoozedThreadKeys,
    sectionByThreadKey,
    renamingRowVisible,
    pinnedKeys,
    activeKeys,
  } = useSidebarThreads({
    grouping: inboxGrouping,
    drafts: sidebarDrafts.drafts,
    scopeKey,
    scope: sidebarScope,
    serverConfigs,
    connectedEnvironmentIds,
    optimisticDrop,
    hiddenEnvironmentIds,
    keptThreadKey,
    renamingRow:
      renamingThreadKey === null ? null : { key: renamingThreadKey, section: renamingSection },
    threads: listedThreads,
    routeRowThreadKey,
    departingThreadKey,
    // A Working row only drags out as chat context, so it never reveals the pin order.
    dragging: dragState !== null && dragState.activeSection !== "working",
  });
  // Sent creations already show through their optimistic shells; this row covers
  // failures, environments with no shell snapshot to overlay, and shells hidden offline.
  const listedShells = withoutOfflineEnvironmentThreads(
    threads,
    hiddenEnvironmentIds,
    keptThreadKey,
  );
  if (!renamingRowVisible) {
    setRenamingThreadRef(null);
  }
  const pendingThreads = outboxEntries.filter((entry) => {
    const creation = entry.payload.input.bootstrap?.createThread;
    return (
      creation &&
      !listedShells.some((thread) => threadShellKey(thread) === entry.scope) &&
      isInSidebarScope(sidebarScope, entry.payload.environmentId, creation.projectId)
    );
  });

  const pinnedByGroup = pinnedThreadsByGroup(threads);
  const groupPinTargets = (outline: ThreadGroupOutline) =>
    threadGroupPinTargets(
      { section: outline.section, groupId: outline.group.id },
      outline.members,
      pinnedByGroup,
    );
  const orderedThreadKeysRef = useRef(orderedThreadKeys);
  // Handlers read these through refs: depending on per-update Map/Set
  // identities would give every row a fresh callback prop on each shell
  // event and defeat row memoization during streaming.
  const threadByKeyRef = useRef(threadByKey);
  const doneThreadKeysRef = useRef(doneThreadKeys);
  const snoozedThreadKeysRef = useRef(snoozedThreadKeys);
  const sectionByThreadKeyRef = useRef(sectionByThreadKey);
  const groupOutlinesRef = useRef(groupOutlines);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed list data to refs read by stable row handlers
  useLayoutEffect(() => {
    projectGroupsRef.current = projectGroups;
    groupOutlinesRef.current = groupOutlines;
    orderedThreadKeysRef.current = orderedThreadKeys;
    threadByKeyRef.current = threadByKey;
    doneThreadKeysRef.current = doneThreadKeys;
    snoozedThreadKeysRef.current = snoozedThreadKeys;
    sectionByThreadKeyRef.current = sectionByThreadKey;
  });

  const pinShortcut = shortcutLabelForCommand(keybindings, "thread.pin");
  const doneShortcut = shortcutLabelForCommand(keybindings, "thread.mark-done");
  const sidebarHasThreadSections =
    pinnedThreads.length +
      activeThreads.length +
      workingThreads.length +
      snoozedThreads.length +
      doneCount >
    0;
  const sidebarListItemsFresh = buildSidebarListItems({
    hasThreads: sidebarHasThreadSections,
    pinned: visiblePinnedThreads,
    snoozed: visibleSnoozedThreads,
    snoozedCount: snoozedThreads.length,
    done: renderedDoneThreads,
    inboxItems,
    threadGroupLayout,
  });
  const orderedRows = orderSidebarRows(sidebarListItemsFresh);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- shares the jump shortcut targets with Codex Micro's agent keys
  useEffect(() => publishThreadJumpTargets(orderedRows));
  const orderedRowKeys = orderedRows.map((row) => row.key);
  const routeRowKey =
    orderedRows.find((row) => row.type === "draft" && row.draftId === routeDraftIdForRows)?.key ??
    routeRowThreadKey;
  const jumpLabelByKey = (() => {
    const mapping = new Map<string, string>();
    for (const [index, rowKey] of orderedRowKeys.entries()) {
      const jumpCommand = threadJumpCommandForIndex(index);
      if (!jumpCommand) break;
      const label = shortcutLabelForCommand(keybindings, jumpCommand);
      if (label) mapping.set(rowKey, label);
    }
    return mapping;
  })();

  const navigateToDraft = (draftId: DraftId, state?: HistoryState) => {
    clearSelection();
    if (isMobile) {
      setOpenMobile(false);
    }
    return router.navigate({
      to: "/draft/$draftId",
      params: { draftId },
      ...(state ? { state } : {}),
    });
  };

  const handleFileDrop = async (target: ScopedThreadRef | DraftId, files: File[]) => {
    const location =
      typeof target === "string"
        ? ({ to: "/draft/$draftId", params: { draftId: target } } as const)
        : ({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) } as const);
    if (router.buildLocation(location).pathname === router.state.location.pathname) {
      queuePendingFileDrop({ target, files });
      return;
    }

    // Hand files to the composer only once this drop's own history entry commits. Wait on that
    // entry, not navigate: TanStack leaves navigate pending when a blocker declines the push,
    // and settles it early when a later navigation starts.
    const navigationId = `sidebar-file-drop-${(nextFileDropNavigationId += 1)}`;
    const settled = Promise.withResolvers<void>();
    let queuedId: string | null = null;
    const unsubscribeCommit = router.history.subscribe(({ location }) => {
      if (location.state.sidebarFileDropId !== navigationId) return;
      if (queuedId === null) queuedId = queuePendingFileDrop({ target, files });
      settled.resolve();
    });
    const unsubscribeBlocked = onNavigationBlocked(router.history, (state) => {
      if (state.sidebarFileDropId === navigationId) settled.resolve();
    });
    const state = { sidebarFileDropId: navigationId };
    const navigation =
      typeof target === "string"
        ? navigateToDraft(target, state)
        : navigateToThread(target, state).then((navigated) => {
            if (!navigated) settled.resolve();
          });
    navigation.catch(() => {
      if (queuedId !== null) clearPendingFileDrop(queuedId);
      settled.resolve();
    });
    await settled.promise;
    unsubscribeCommit();
    unsubscribeBlocked();
  };

  // The ref write stops the compiler memoizing this, and every row receives it.
  const startThreadRename = useStableCallback((threadRef: ScopedThreadRef, title: string) => {
    if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
    setRenamingThreadRef(threadRef);
    setRenamingSection(sectionByThreadKeyRef.current.get(scopedThreadKey(threadRef)) ?? "active");
    setRenamingTitle(title);
    renamingOriginalTitleRef.current = title;
  });
  const cancelThreadRename = () => setRenamingThreadRef(null);
  const commitThreadRename = (threadRef: ScopedThreadRef, title: string) => {
    const originalTitle = renamingOriginalTitleRef.current;
    void (async () => {
      if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) return;
      const trimmed = title.trim();
      setRenamingThreadRef(null);
      if (trimmed.length === 0) {
        toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
        return;
      }
      if (trimmed === originalTitle) return;
      const result = await updateThreadMetadata({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, title: trimmed },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to rename thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };

  const readOpensPullRequestsInRightPanel = useStableCallback(() => routeThreadRef !== null);
  const handleThreadClick = useStableCallback(
    (event: ReactMouseEvent, threadRef: ScopedThreadRef) => {
      if (isSidebarNestedLinkClick(event.target)) return;
      if (readThreadShell(threadRef) === null) {
        event.preventDefault();
        void navigateToThread(threadRef);
        return;
      }
      const isMac = isMacPlatform(navigator.platform);
      const isModClick = isMac ? event.metaKey : event.ctrlKey;
      const threadKey = scopedThreadKey(threadRef);
      const selectableThreadKeys = orderedThreadKeysRef.current.filter((key) =>
        serverThreadKeys.has(key),
      );
      const openThreadKey =
        routeRowThreadKey !== null && selectableThreadKeys.includes(routeRowThreadKey)
          ? routeRowThreadKey
          : null;
      if (isModClick) {
        event.preventDefault();
        toggleThreadSelection(threadKey, openThreadKey);
        return;
      }
      if (event.shiftKey) {
        event.preventDefault();
        rangeSelectTo(threadKey, selectableThreadKeys, openThreadKey);
        return;
      }
      // macOS keeps counting quick clicks across rows, so only the open row's trailing click is a double-click.
      if (routeThreadKey === threadKey && isTrailingDoubleClick(event.detail)) return;
      navigateToThread(threadRef);
      if (routeThreadKey !== threadKey) return;
      const doc = event.currentTarget.ownerDocument;
      restoreFocusOnThreadReenter(threadRef, doc);
      if (renamingThreadKey === threadKey) return;
      // Focus left the row, so its own F2 rename cannot see the key; honour F2 as the next key.
      const disarm = () => {
        doc.removeEventListener("keydown", onNextKey, true);
        doc.removeEventListener("pointerdown", disarm, true);
      };
      const onNextKey = (keyEvent: KeyboardEvent) => {
        disarm();
        const thread = threadByKeyRef.current.get(threadKey);
        if (
          keyEvent.key !== "F2" ||
          keyEvent.defaultPrevented ||
          keyEvent.isComposing ||
          keyEvent.metaKey ||
          keyEvent.ctrlKey ||
          keyEvent.altKey ||
          keyEvent.shiftKey ||
          !thread
        ) {
          return;
        }
        // Focus may be back in a terminal, which must not also send F2 to its program.
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        startThreadRename(threadRef, thread.title);
      };
      doc.addEventListener("keydown", onNextKey, true);
      doc.addEventListener("pointerdown", disarm, true);
    },
  );

  // Parking the open thread moves to the next remaining card, or a fresh draft when it was the
  // last active one. Callers snapshot the plan BEFORE the command mutates the partition;
  // background parks never navigate (null plan).
  const planForwardNavigation = (
    threadKey: string,
    coParkingKeys?: ReadonlySet<string>,
    wrap = true,
  ): (() => void) | null => {
    if (readRouteThreadKey(router) !== threadKey) return null;
    const shell = threadByKeyRef.current.get(threadKey);
    const orderedKeys = orderedThreadKeysRef.current;
    const doneKeys = doneThreadKeysRef.current;
    const snoozedKeys = snoozedThreadKeysRef.current;
    const anchorKey = routeThreadKey === threadKey ? routeRowThreadKey : null;
    const nextThread = planThreadAdvance({
      rows: orderedKeys,
      currentIndex: orderedKeys.indexOf(anchorKey ?? threadKey),
      wrap,
      candidate: (key) =>
        doneKeys.has(key) || snoozedKeys.has(key) || coParkingKeys?.has(key)
          ? undefined
          : threadByKeyRef.current.get(key),
    });
    return () => {
      const nextRef = nextThread(readThreadShell, new Date().toISOString());
      if (nextRef) navigateToThread(nextRef);
      else if (shell) {
        void handleNewThread(
          readNewThreadProjectRef(scopeProjectRef(shell.environmentId, shell.projectId)),
        );
      } else void router.navigate({ to: "/" });
    };
  };

  const parkThread = async (
    threadRef: ScopedThreadRef,
    action:
      | { kind: "mark-done"; stopRunning?: boolean | undefined }
      | { kind: "snooze"; snoozedUntil: string },
    coParkingKeys?: ReadonlySet<string>,
  ) => {
    const threadKey = scopedThreadKey(threadRef);
    // A double click must not send the action twice, but one pressed again after an undo must go out.
    if (isLatestPendingTriage(threadRef, action.kind)) return null;
    const finishPress = beginTriage(threadRef, action.kind);
    const location = router.latestLocation;
    const navigate =
      location.pathname === router.state.location.pathname
        ? planForwardNavigation(threadKey, coParkingKeys)
        : null;
    if (navigate) departRouteThread(threadKey);
    let advanced = false;
    const advance = (thread: EnvironmentThreadShell | null) => {
      if (
        !navigate ||
        advanced ||
        router.latestLocation !== location ||
        !shouldNavigateAfterThreadPark({
          threadKey,
          currentThreadKey: readRouteThreadKey(router),
          action: action.kind,
          now: new Date().toISOString(),
          thread,
        })
      )
        return;
      advanced = true;
      navigate();
    };
    const unsubscribe = navigate
      ? appAtomRegistry.subscribe(environmentThreadShells.threadShellAtom(threadRef), advance)
      : null;
    const result = await (
      action.kind === "mark-done"
        ? markThreadDone(threadRef, action)
        : snoozeThread(threadRef, action.snoozedUntil)
    ).finally(() => {
      unsubscribe?.();
      finishPress();
    });
    if (navigate && !advanced) {
      if (result._tag === "Success") advance(readThreadShell(threadRef));
      if (!advanced) stayOnRouteThread(threadKey);
    }
    return result;
  };

  const attemptMarkDone = (
    threadRef: ScopedThreadRef,
    opts: { coMarkingDoneKeys?: ReadonlySet<string>; stopRunning?: boolean } = {},
  ) => {
    void parkThread(
      threadRef,
      { kind: "mark-done", stopRunning: opts.stopRunning },
      opts.coMarkingDoneKeys,
    ).then((result) => {
      if (result) toastThreadActionFailure(gt`Failed to mark thread as Done`, result, messages);
    });
  };
  const attemptMarkDoneStable = useStableCallback(attemptMarkDone);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers this sidebar's settle handler in the module-level markDoneAndAdvance registry
  useEffect(() => registerMarkDoneAndAdvance(attemptMarkDoneStable), [attemptMarkDoneStable]);
  // Send-and-next stops at the end of the list (new thread) instead of wrapping to the top.
  const planNextThreadStable = useStableCallback(
    (threadRef: ScopedThreadRef) =>
      planForwardNavigation(scopedThreadKey(threadRef), undefined, false) ?? (() => {}),
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers this sidebar's list order in the module-level advanceToNextThread registry
  useEffect(() => registerAdvanceToNextThread(planNextThreadStable), [planNextThreadStable]);
  // Navigation skips threads marked done in this batch, since they all leave together. Pinned and
  // snoozed rows ARE included: marking done clears the pin and the snooze, so they park too.
  const markThreadsDone = (threadKeys: readonly string[]) => {
    const coMarkingDoneKeys = new Set(threadKeys);
    for (const threadKey of threadKeys) {
      const thread = threadByKeyRef.current.get(threadKey);
      if (!thread || doneThreadKeysRef.current.has(threadKey)) continue;
      attemptMarkDone(scopeThreadRef(thread.environmentId, thread.id), { coMarkingDoneKeys });
    }
  };
  const attemptReopen = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await reopenThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to reopen thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnsnooze = (threadRef: ScopedThreadRef) => {
    void (async () => {
      const result = await unsnoozeThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to wake thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const restrictBelowPins: Modifier = (args) =>
    restrictBelowSidebarLabel(args, dragLabelOffsetRef.current);
  const restrictCarriedRows: Modifier = (args) =>
    restrictCarriedRowsToScrollContent(args, dragCarriedRef.current);
  // A new array re-renders DndContext and with it every sortable row.
  const dndModifiers = [
    restrictToVerticalAxis,
    restrictBelowPins,
    restrictToFirstScrollableAncestor,
    // Last: keeping the heading on screen must not push its members past the content end.
    restrictCarriedRows,
  ];
  const attachListMotionRef = (node: HTMLUListElement | null) => {
    threadListRef.current = node;
    listMotionRef.current?.dispose();
    listMotionRef.current = node === null ? null : createSidebarListMotion(node);
    listMotionRef.current?.update(false);
    shiftGuardRef.current?.dispose();
    shiftGuardRef.current = node === null ? null : createSidebarShiftGuard(node);
  };
  const prepareShelfMotion = () => listMotionRef.current?.prepare();
  const attachTreeRef = (node: HTMLUListElement) => {
    attachListMotionRef(node);
    const detachTree = attachSidebarTree(node);
    return () => {
      // A drag whose rows are gone can never drop.
      dragSensorRef.current?.cancel();
      detachTree?.();
      attachListMotionRef(null);
    };
  };

  // Working rows can supply chat context, but never preview sidebar movement.
  const isContextDrag = dragState?.contextDrag === true || dragState?.activeSection === "working";
  const dragTargetSection = isContextDrag ? null : (dragState?.targetSection ?? null);
  const showMoveTarget = (row: HTMLElement | null) => {
    if (moveTargetRowRef.current === row) return;
    moveTargetRowRef.current?.removeAttribute("data-thread-move-over");
    row?.setAttribute("data-thread-move-over", "");
    moveTargetRowRef.current = row;
  };
  const finishThreadDrag = (started: boolean) => {
    dragSensorRef.current = null;
    const draggedKey = contextDragKeyRef.current;
    const pickupScrollTop = dragScrollRef.current?.top;
    contextDragKeyRef.current = null;
    dragScrollRef.current = null;
    endThreadContextDrag();
    showMoveTarget(null);
    if (started) {
      const dragged =
        draggedKey === null
          ? null
          : threadListRef.current?.querySelector(`[data-sidebar-row="${CSS.escape(draggedKey)}"]`);
      listMotionRef.current?.release(dragged?.closest("li"), pickupScrollTop);
      setDragState(null);
      setProjectDragging(false);
    }
  };
  const attachDragSensor = (sensor: SidebarPointerSensor) => {
    dragSensorRef.current = sensor;
  };
  const cancelThreadDrag = () => {
    dragSensorRef.current?.cancel();
  };
  // A dragged heading carries the listed threads of its group. The callbacks below read refs
  // only: a render value here would stop the compiler from caching them.
  const groupDragThreads = (key: string) => groupOutlinesRef.current.get(key)?.members ?? [];
  const contextDragThreads = (): ReadonlyArray<ScopedThreadRef> => {
    const key = contextDragKeyRef.current;
    if (key === null) return [];
    const members = groupDragThreads(key);
    if (members.length > 0) {
      return members.map((member) => scopeThreadRef(member.environmentId, member.id));
    }
    const listed = orderedThreadKeysRef.current;
    // A search result can be a selected thread the list hides; it then drags alone.
    const dragsSelection =
      useThreadSelectionStore.getState().selectedThreadKeys.has(key) && listed.includes(key);
    const keys = dragsSelection ? selectedListedThreadKeys(listed) : [key];
    return keys.flatMap((candidate) => {
      if (!threadByKeyRef.current.has(candidate)) return [];
      const ref = parseScopedThreadKey(candidate);
      return ref ? [ref] : [];
    });
  };
  // The folder a lone thread would move to, opened in the menu's "Move to project" dialog.
  const resolveFolderMove = (point: { x: number; y: number }) => {
    if (threadGrouping !== "project") return null;
    const row = document
      .elementFromPoint(point.x, point.y)
      ?.closest<HTMLElement>("[data-project-folder]");
    if (!row) return null;
    const key = contextDragKeyRef.current;
    const thread = key === null ? undefined : threadByKeyRef.current.get(key);
    if (
      !thread ||
      contextDragThreads().length !== 1 ||
      !canMoveThreadWorkspace(thread) ||
      !threadRuntimeCanArchive(thread.runtime)
    ) {
      return null;
    }
    const group = projectGroupsRef.current.find(
      (group) => group.projectKey === row.dataset.projectFolder,
    );
    const members = group?.memberProjects.filter(
      (member) => member.environmentId === thread.environmentId,
    );
    if (!members || members.some((member) => member.id === thread.projectId)) return null;
    const project = members.find((member) => !member.archivedAt && !member.isScratch);
    return project ? { row, thread, projectId: project.id } : null;
  };
  // The captain the drag is over, for threads it can take over.
  const resolveCaptainMove = (point: { x: number; y: number }) => {
    const list = threadListRef.current;
    const dragKey = contextDragKeyRef.current;
    if (!list || dragKey === null) return null;
    const groupSection = groupOutlinesRef.current.get(dragKey)?.section;
    const dragged = contextDragThreads().flatMap((ref) => readThreadShell(ref) ?? []);
    const captains = groupSection === undefined ? readCaptainsFor(dragged) : readCaptains();
    if (captains.length === 0) return null;
    const viewport = list.closest('[data-slot="scroll-area-viewport"]')?.getBoundingClientRect();
    // A captain can be scrolled out of sight under the sidebar's own header or footer.
    if (viewport && (point.y < viewport.top || point.y > viewport.bottom)) return null;
    const lifted = new Set([dragKey, ...groupDragThreads(dragKey).map(threadShellKey)]);
    // Rows that never sort here leave the whole captain to drop on. A group sorts in its own
    // section only, and captains list above the groups in Active.
    const sorts =
      groupSection === undefined
        ? sectionByThreadKeyRef.current.get(dragKey) !== "working"
        : groupSection === "pinned" ||
          (groupSection === "active" && dragged.some((thread) => thread.captain));
    const restingRow = (key: string) => {
      const row = list.querySelector<HTMLElement>(`[data-sidebar-row="${CSS.escape(key)}"]`);
      const item = row?.closest("li");
      return row && item ? { row, box: restingBox(item, item.getBoundingClientRect()) } : null;
    };
    for (const captain of captains) {
      const key = threadShellKey(captain);
      const section = sectionByThreadKeyRef.current.get(key);
      if (lifted.has(key) || section === "done" || section === "snoozed") continue;
      const target = restingRow(key);
      if (target === null) continue;
      const from =
        sorts && (groupSection === undefined || groupSection === section)
          ? (restingRow(dragKey)?.box.top ?? null)
          : null;
      // The part in sight, so its far end can still be reached where the list scrolls.
      const top = Math.max(target.box.top, viewport?.top ?? -Infinity);
      const bottom = Math.min(
        target.box.top + target.box.height,
        viewport?.bottom ?? Number.POSITIVE_INFINITY,
      );
      if (isOverMoveTarget(point.y, { top, height: bottom - top }, from)) {
        const threads =
          groupSection === undefined
            ? dragged.filter((thread) => !thread.captain)
            : groupThreadsFor(dragged, captain, readCaptainClaims());
        return threads.length > 0 && canOperateThreads(threads)
          ? { captain, threads, row: target.row }
          : null;
      }
    }
    return null;
  };
  const pointerOutsideThreadList = (point: { x: number; y: number }) => {
    const bounds = threadListRef.current?.getBoundingClientRect();
    return bounds !== undefined && (point.x < bounds.left || point.x > bounds.right);
  };
  // The path out of the list often crosses dnd-kit's edge zone, which autoscrolls the sidebar.
  const restoreDragScroll = () => {
    const scroll = dragScrollRef.current;
    if (scroll && scroll.viewport.scrollTop !== scroll.top) scroll.viewport.scrollTop = scroll.top;
  };
  // Names the grabbed row, or the first of `moving` when that row itself stays.
  const contextDragTitle = (moving?: ReadonlyArray<EnvironmentThreadShell>) => {
    const dragKey = contextDragKeyRef.current ?? "";
    const threadRef = parseScopedThreadKey(dragKey);
    const grabbed =
      moving === undefined || moving.some((thread) => threadShellKey(thread) === dragKey)
        ? threadRef && readThreadShell(threadRef)
        : moving[0];
    return groupDragThreads(dragKey)[0]?.group?.name || grabbed?.title.trim() || gt`Thread`;
  };
  const moveThreadContextDrag = (point: { x: number; y: number }) => {
    if (contextDragKeyRef.current === null) return false;
    const outside = pointerOutsideThreadList(point);
    const captainMove = outside ? null : resolveCaptainMove(point);
    const folderMove = outside || captainMove !== null ? null : resolveFolderMove(point);
    // Over a folder or a captain that takes the thread, the lifted row goes home so it does not
    // cover it.
    const contextDrag = outside || captainMove !== null || folderMove !== null;
    setDragState((current) =>
      current === null || current.contextDrag === contextDrag
        ? current
        : { ...current, contextDrag },
    );
    showMoveTarget(captainMove?.row ?? folderMove?.row ?? null);
    if (!contextDrag) {
      endThreadContextDrag();
      return false;
    }
    if (outside) restoreDragScroll();
    const threads = captainMove ? threadRefsOf(captainMove.threads) : contextDragThreads();
    moveThreadContextDragGhost(
      point,
      {
        title: contextDragTitle(captainMove?.threads),
        count: threads.length,
        ...(captainMove ? { action: gt`Move to ${{ captain: captainMove.captain.title }}` } : {}),
      },
      { kind: "threads", threads },
    );
    return true;
  };
  const dropThreadContextDrag = (point: { x: number; y: number }) => {
    if (contextDragKeyRef.current === null) return false;
    if (!pointerOutsideThreadList(point)) {
      const captainMove = resolveCaptainMove(point);
      if (captainMove) {
        clearSelection();
        void moveToCaptain(threadRefsOf(captainMove.threads), {
          to: captainRefOf(captainMove.captain),
        });
        return true;
      }
      const folderMove = resolveFolderMove(point);
      if (!folderMove) return false;
      const { thread, projectId } = folderMove;
      openThreadWorkspaceDialog(
        scopeThreadRef(thread.environmentId, thread.id),
        "project",
        projectId,
      );
      return true;
    }
    restoreDragScroll();
    dropThreadContext(point, { kind: "threads", threads: contextDragThreads() });
    return true;
  };
  // useSensor memoizes on the options object; a fresh one each render rebuilds
  // the sensors, and with them DndContext and every sortable row.
  const pointerSensorOptions = {
    distance: SIDEBAR_DRAG_DISTANCE,
    onAttach: attachDragSensor,
    onFinish: finishThreadDrag,
    onMove: moveThreadContextDrag,
    onDrop: dropThreadContextDrag,
    commitReleasePosition: true,
  };
  const dndSensors = useSensors(useSensor(SidebarPointerSensor, pointerSensorOptions));
  const startActionSweep = useStableCallback(
    (threadRef: ScopedThreadRef, action: SidebarSweepAction, event: PointerEvent) => {
      const originKey = scopedThreadKey(threadRef);
      const originSection = sectionByThreadKeyRef.current.get(originKey);
      const canApply = (key: string) => {
        const thread = threadByKeyRef.current.get(key);
        return (
          thread !== undefined &&
          sectionByThreadKeyRef.current.get(key) === originSection &&
          serverConfigs.has(thread.environmentId)
        );
      };
      let targetKey: string | null = null;
      let sweptKeys: string[] = [];
      const sweepTo = (key: string | null) => {
        if (key === null || key === targetKey) return;
        targetKey = key;
        sweptKeys = resolveSidebarSweepKeys(orderedThreadKeysRef.current, originKey, key, canApply);
        setActionSweep({ action, keys: new Set(sweptKeys) });
      };
      dragSensorRef.current = new SidebarPointerSensor({
        active: originKey,
        event,
        options: {
          distance: SIDEBAR_DRAG_DISTANCE,
          onAttach: () => {},
          onFinish: () => {
            dragSensorRef.current = null;
            setActionSweep(null);
          },
          onMove: (point) => {
            if (!pointerOutsideThreadList(point)) return false;
            if (targetKey === null) return true;
            targetKey = null;
            sweptKeys = [];
            setActionSweep(null);
            return true;
          },
          onDrop: pointerOutsideThreadList,
        },
        onPending: () => {},
        onStart: () => sweepTo(originKey),
        onMove: ({ y }) =>
          sweepTo(threadListRef.current && sidebarThreadKeyAtY(threadListRef.current, y)),
        onEnd: () => {
          const keys = sweptKeys.filter(canApply);
          if (action === "mark-done") {
            markThreadsDone(keys);
            return;
          }
          for (const key of keys) {
            const ref = parseScopedThreadKey(key);
            if (ref === null) continue;
            if (action === "reopen") attemptReopen(ref);
            else attemptUnsnooze(ref);
          }
        },
        onCancel: () => {},
        onAbort: () => {},
      });
    },
  );
  // Release the hold during render once the server state catches up, so the
  // canonical order shows in the same frame instead of after an effect pass.
  if (
    optimisticDrop !== null &&
    isOptimisticDropReleased({ optimisticDrop, threads, pinnedKeys, activeKeys, now: snoozeNow })
  ) {
    setOptimisticDrop(null);
  }
  const attemptPin = (threadRef: ScopedThreadRef) => {
    void (async () => {
      // Fresh pins take the top of the arranged run: pinThread computes a
      // key before the smallest key across ALL pinned shells — including
      // snoozed pins hidden from this list, whose keys are still part of
      // the run — so the new pin can't land beneath a hidden head.
      const result = await pinThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to pin thread`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
    })();
  };
  const attemptUnpin = (
    threadRef: ScopedThreadRef,
    confirmation?: ReturnType<typeof requestThreadGroupUnpinConfirmation>,
  ) =>
    void confirmAndUnpinThread(threadRef, confirmation).then((result) =>
      toastThreadActionFailure(gt`Failed to unpin thread`, result, messages),
    );
  const attemptUnpinWithoutDialog = (threadRef: ScopedThreadRef) =>
    void unpinThread(threadRef).then((result) =>
      toastThreadActionFailure(gt`Failed to unpin thread`, result, messages),
    );
  const pinThreadGroup = useStableCallback((outlineId: string) => {
    const outline = groupOutlines.get(outlineId);
    if (!outline) return;
    const targets = groupPinTargets(outline);
    if (!checkThreadOperations(targets, undefined, messages)) return;
    const refs = targets.map((member) => scopeThreadRef(member.environmentId, member.id));
    if (outline.section === "pinned") {
      const confirmation = requestThreadGroupUnpinConfirmation(outline.group.name);
      for (const ref of refs) attemptUnpin(ref, confirmation);
    } else {
      // Each pin goes to the top of Pinned, so pin the last thread first.
      for (const ref of refs.toReversed()) attemptPin(ref);
    }
  });

  const handleGroupDragStart = () => {
    listMotionRef.current?.suspend();
    dragCarriedRef.current = null;
    const list = threadListRef.current;
    const firstGroup = list?.querySelector<HTMLElement>('[data-testid^="sidebar-group-project:"]');
    dragLabelOffsetRef.current =
      list && firstGroup
        ? firstGroup.getBoundingClientRect().top - list.getBoundingClientRect().top
        : 0;
    setProjectDragging(true);
  };
  const handleThreadDragStart = (event: DragStartEvent) => {
    const activeKey = String(event.active.id);
    contextDragKeyRef.current = activeKey;
    // A thread group moves within its section only, so its drag shows no section labels.
    const draggedGroup = groupOutlines.has(activeKey);
    const activeSection =
      sectionByThreadKey.get(activeKey) ?? groupOutlines.get(activeKey)?.section;
    if (activeSection === undefined) return;
    listMotionRef.current?.suspend();
    const list = threadListRef.current;
    const viewport = list?.closest('[data-slot="scroll-area-viewport"]');
    dragScrollRef.current = viewport ? { viewport, top: viewport.scrollTop } : null;
    // The lifted row stops under the label of the first section it can drop in.
    const header = list?.querySelector<HTMLElement>(
      draggedGroup && activeSection === "active"
        ? '[data-testid="sidebar-active-header"]'
        : '[data-testid="sidebar-pinned-header"]',
    );
    if (list && header) {
      const listRect = list.getBoundingClientRect();
      const scale = list.offsetWidth > 0 ? listRect.width / list.offsetWidth : 1;
      dragLabelOffsetRef.current =
        header.getBoundingClientRect().top -
        listRect.top +
        (draggedGroup
          ? 0
          : Math.max(header.getBoundingClientRect().height, SIDEBAR_DRAG_LABEL_HEIGHT * scale));
    } else {
      dragLabelOffsetRef.current = 0;
    }
    const heading = draggedGroup
      ? list?.querySelector(`[data-sidebar-row="${CSS.escape(activeKey)}"]`)?.closest("li")
      : null;
    let carried = null;
    if (heading && viewport) {
      const members = new Set(groupOutlines.get(activeKey)!.members.map(threadShellKey));
      let last: Element = heading;
      for (
        let row = heading.nextElementSibling;
        row instanceof HTMLElement && members.has(row.dataset.threadItem ?? "");
        row = row.nextElementSibling
      ) {
        last = row;
      }
      carried = {
        height: last.getBoundingClientRect().bottom - heading.getBoundingClientRect().bottom,
        contentHeight: viewport.scrollHeight,
      };
    }
    dragCarriedRef.current = carried;
    setDragState({
      activeKey,
      activeSection,
      targetSection: activeSection,
      targetGroup: outlines.get(activeKey)?.group.id ?? null,
      contextDrag: false,
      occurredAt: new Date().toISOString(),
      activationY:
        event.activatorEvent instanceof PointerEvent ? event.activatorEvent.clientY : null,
    });
  };
  const draftCount = sidebarDrafts.drafts.length;
  // A group also lists its running threads here, which the count leaves out.
  const needsUserCount = threadsNeedingUser + draftCount;
  const needsUserRowCount = activeThreads.length + draftCount;
  const showsNeedsYouHeader = threadGrouping === "none" && needsUserRowCount > 0;
  // Thread shells update on every streamed event without moving rows. Keep the
  // list's identity until its order changes, so the sorting strategy, the
  // sortable context and every sortable row stay memoized meanwhile.
  const sidebarListItemsKey = sidebarListLayoutKey(sidebarListItemsFresh);
  const [sidebarListItemsState, setSidebarListItems] = useState(sidebarListItemsFresh);
  const [sidebarListItemsKeyState, setSidebarListItemsKeyState] = useState(sidebarListItemsKey);
  let sidebarListItems = sidebarListItemsState;
  if (sidebarListItemsKeyState !== sidebarListItemsKey) {
    setSidebarListItemsKeyState(sidebarListItemsKey);
    setSidebarListItems(sidebarListItemsFresh);
    // The rest of this render still runs before React applies the update, and
    // threadByKey already lacks rows that just left, such as a thread marked
    // done into the collapsed Done shelf.
    sidebarListItems = sidebarListItemsFresh;
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- shares the committed sidebar order with the thread picker
  useLayoutEffect(() => sidebarPickerSource.register(sidebarListItems), [sidebarListItems]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the dnd-kit drag sensor when the dragged row leaves the list
  useEffect(() => {
    if (
      dragState !== null &&
      !sidebarListItems.some(
        (item) =>
          (item.kind === "thread" || item.kind === "thread-group") &&
          item.key === dragState.activeKey,
      )
    ) {
      cancelThreadDrag();
    }
  }, [cancelThreadDrag, dragState, sidebarListItems]);
  // Every shell event rebuilds sidebarListItems, but rows only move when these change. Keying the
  // motion pass on them keeps ordinary updates from forcing a layout read and animating rows.
  const listMotionLayoutKey = [
    sidebarListLayoutKey(sidebarListItems),
    detailedRows,
    pendingThreads.length,
    undoNoticeShown,
  ].join("\n");
  // A scope can hide every active thread; say so even when its project still has done ones.
  const showEmptyState =
    sidebarDrafts.drafts.length === 0 &&
    pendingThreads.length === 0 &&
    pinnedThreads.length + activeThreads.length + workingThreads.length + snoozedThreads.length ===
      0 &&
    (doneCount === 0 || scopeLabel !== null);
  // Hiding the empty state shifts offsets even for stationary rows.
  const listMotionShelfState = `${pinnedShelfVisible}:${activeShelfVisible}:${workingShelfExpanded}:${snoozedShelfExpanded}:${doneShelfExpanded}:${collapsedThreadGroups.join(",")}:${[...threadGroupLayout.collapsed].join(",")}:${showEmptyState}`;
  const listMotionAnimate =
    dragState === null &&
    !projectDragging &&
    (sidebarHasThreadSections || sidebarDrafts.drafts.length > 0 || pendingThreads.length > 0);
  const listMotionPass = {
    layoutKey: listMotionLayoutKey,
    shelfState: listMotionShelfState,
    animate: listMotionAnimate,
    grouping: threadGrouping,
  };
  const previousGroupingRef = useRef(threadGrouping);
  const previousShelfStateRef = useRef(listMotionPass.shelfState);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- records moved rows and updates list motion after each layout-affecting commit
  useLayoutEffect(() => {
    shiftGuardRef.current?.update();
    if (previousGroupingRef.current !== listMotionPass.grouping) listMotionRef.current?.suspend();
    previousGroupingRef.current = listMotionPass.grouping;
    const shelfToggled = previousShelfStateRef.current !== listMotionPass.shelfState;
    previousShelfStateRef.current = listMotionPass.shelfState;
    listMotionRef.current?.update(listMotionPass.animate, shelfToggled);
  }, [listMotionPass]);
  const handleThreadDragOver = (event: DragOverEvent) => {
    const target = event.over
      ? resolveSidebarDropTarget(sidebarListItems, String(event.active.id), String(event.over.id))
      : null;
    const targetGroup = target?.threadGroup ?? null;
    setDragState((current) => {
      if (current === null || current.activeKey !== String(event.active.id)) return current;
      const targetSection = target?.section ?? null;
      return current.targetSection === targetSection && current.targetGroup === targetGroup
        ? current
        : { ...current, targetSection, targetGroup };
    });
  };
  const sortableIds = sidebarListItems.map(sidebarListItemId);
  // Outside a drag the orders are constants, so the strategy, and with it
  // every sortable row, keeps its identity while thread shells stream in.
  // A grouped inbox is time-ordered, so its preview shows the slot a
  // drop will land in, not the slot under the pointer.
  const draggedDoneOrder =
    dragState === null
      ? NO_DRAGGED_ORDER
      : resolveDraggedDoneOrder({ drag: dragState, threadByKey, doneThreads });
  // oxlint-disable-next-line supaterm/no-manual-memo -- The compiler merges this scope across hooks; Sidebar.compiled.test.ts guards strategy caching.
  const draggedInbox = useMemo(
    () =>
      previewDraggedInbox(
        {
          grouping: inboxGrouping,
          drafts: sidebarDrafts.drafts,
          drag: dragState,
          threadByKey,
          active: activeThreads,
          working: workingThreads,
          visibleWorking: visibleWorkingThreads,
          inboxReturnAt: inboxReturns.returnedAt,
          workingShelfExpanded,
          routeThreadKey: routeRowThreadKey,
          collapsedGroups: collapsedThreadGroupKeys,
          threadGroupLayout,
        },
        messages,
      ),
    [
      messages,
      inboxGrouping,
      sidebarDrafts.drafts,
      dragState,
      threadByKey,
      activeThreads,
      workingThreads,
      visibleWorkingThreads,
      workingShelfExpanded,
      routeRowThreadKey,
      collapsedThreadGroupKeys,
      threadGroupLayout,
    ],
  );
  const sidebarSortingStrategy =
    dragState === null && !projectDragging
      ? IDLE_SORTING_STRATEGY
      : createSidebarSortingStrategy({
          inbox: draggedInbox,
          items: sidebarListItems,
          enabled: !isContextDrag,
          boundaryLabelHeight: SIDEBAR_DRAG_LABEL_HEIGHT,
          doneOrder: draggedDoneOrder,
          doneExpanded: doneShelfExpanded,
          snoozedCount: snoozedThreads.length,
          doneVisibleCount,
          routeThreadKey: routeRowThreadKey,
          detailed: detailedRows,
          coarsePointer,
        });
  const { pinnedKeysById, activeKeysById, reorderableKeys } = deriveSidebarReorderKeys({
    enabled: dragState !== null,
    threads: listedThreads,
    activeThreads,
    visibleThreads,
    inboxReturnAt,
    draggableThreadKeys,
    threadByKey,
    operableEnvironments,
  });
  const draggedKey = dragState?.activeKey;
  const dragActivationY = dragState?.activationY;
  // What dropping the dragged row on `overId` does. Null when the drop changes nothing.
  const planDrop = (activeKey: string, overId: string) => {
    const resolved = resolveSidebarDropTarget(sidebarListItems, activeKey, overId);
    if (resolved === null) return null;
    // Projects list only their open rows, newest first. The saved order keeps its own.
    const target =
      threadGrouping === "none"
        ? resolved
        : {
            ...resolved,
            activeOrder: savedOrderWithThreadGroups(
              sidebarListItems,
              resolved,
              activeKey,
              activeKeys,
            ),
          };
    const timeOrdered = threadGrouping !== "none" && target.threadGroup === null;
    const outline = groupOutlines.get(activeKey);
    if (outline) {
      const pinned = target.section === "pinned";
      const order = pinned ? target.pinnedOrder : target.activeOrder;
      const current = pinned ? pinnedKeys : activeKeys;
      if (order.every((key, index) => key === current[index])) return null;
      // Unpinned members of a pinned group follow its pinned members and hold no place of their own.
      const members = outline.members.filter((member) => !pinned || member.pinnedAt != null);
      const assignments = planSidebarGroupMove({
        members: members.map(threadShellKey),
        target,
        keysById: pinned ? pinnedKeysById : activeKeysById,
        reorderableKeys,
      });
      const thread = members[0];
      if (!assignments || !thread) return null;
      return {
        target,
        thread,
        source: outline.section,
        group: undefined,
        plan: pinned
          ? ({ kind: "reorder-pinned", order, assignments } as const)
          : ({
              kind: "move-active",
              order,
              assignments,
              unpin: false,
              reopen: false,
              unsnooze: false,
            } as const),
      };
    }
    const thread = threadByKey.get(activeKey);
    const listed = sectionByThreadKey.get(activeKey);
    if (thread === undefined || listed === undefined) return null;
    // An unpinned member of a pinned group lists under Pinned. A drop there pins it.
    const source = listed === "pinned" && thread.pinnedAt == null ? "active" : listed;
    const plan = planSidebarThreadDrop({
      activeKey,
      activeSection: source,
      activePinned: thread.pinnedAt != null,
      activeDone: thread.doneOverride === "done",
      supportsMarkDone: serverConfigs.has(thread.environmentId),
      target,
      pinnedOrder: pinnedKeys,
      pinnedKeysById,
      reorderableKeys,
      activeOrder: activeKeys,
      activeKeysById,
      activeTimeOrdered: timeOrdered,
    });
    // A pin with no key goes to the top of Pinned, and the thread's group would go with it.
    if (
      (listed === "pinned" || target.threadGroup !== null) &&
      plan.kind === "pin" &&
      plan.orderKey === undefined
    )
      return null;
    const from = thread.group?.id ?? null;
    const to =
      target.threadGroup === null ? null : groupOutlinesByGroup.get(target.threadGroup)?.group;
    // A thread that comes back from Snoozed or Done keeps its group wherever it lands, and so
    // does one dropped where the list shows no group headings.
    const group =
      to === undefined ||
      target.threadGroup === from ||
      (listed !== "pinned" && listed !== "active") ||
      !threadGroupLayout.sections.has(target.section) ||
      !reorderableKeys.has(activeKey) ||
      !readEnvironmentThreadGroupsEnabled(thread.environmentId)
        ? undefined
        : { from, to };
    if (plan.kind === "none") {
      // No plan also means the order could not be written. Only a drop that keeps the order and
      // leaves the group's first place alone can change the group with no key write.
      const order = target.section === "pinned" ? target.pinnedOrder : target.activeOrder;
      const current = target.section === "pinned" ? pinnedKeys : activeKeys;
      if (
        group === undefined ||
        target.section !== source ||
        target.heir !== undefined ||
        (!(timeOrdered && target.section === "active") &&
          (order.length !== current.length || order.some((key, index) => key !== current[index])))
      )
        return null;
    }
    return { target, thread, source, group, plan };
  };
  const dndCollisionDetection =
    draggedKey === undefined
      ? createSidebarCollisionDetection(() => true)
      : createSidebarCollisionDetection((id) => planDrop(draggedKey, id) !== null, {
          items: sidebarListItems,
          activationY: dragActivationY ?? null,
        });
  const groupCollisionDetection = createSidebarGroupCollisionDetection(sidebarListItems);
  const sidebarCollisionDetection: CollisionDetection = (args) =>
    isSidebarGroupId(String(args.active.id))
      ? groupCollisionDetection(args)
      : dndCollisionDetection(args);
  const handleGroupDragEnd = (event: DragEndEvent) => {
    const blocks = sidebarProjectGroupBlocks(sidebarListItems);
    const projectKeyOf = (id: string | undefined) =>
      blocks.find((block) => sidebarListItemId(block.item) === id)?.item.projectKey ?? null;
    const dragged = projectKeyOf(String(event.active.id));
    const target = projectKeyOf(event.over === null ? undefined : String(event.over.id));
    if (dragged === null || target === null || dragged === target) return;
    const memberKeys = (projectKey: string) =>
      projectGroupByScopeKey.get(projectKey)?.memberProjects.map(getProjectOrderKey) ?? [];
    useUiStateStore.getState().reorderProjects(
      projectGroups.flatMap((group) => group.memberProjects.map(getProjectOrderKey)),
      memberKeys(dragged),
      memberKeys(target),
    );
    if (projectSortOrder !== "manual") {
      void updateClientSettings({ sidebarProjectSortOrder: "manual" });
    }
  };
  const handleThreadDragEnd = (event: DragEndEvent) => {
    // dnd-kit publishes `over` in an effect, one commit behind the measured collisions.
    const overId = event.collisions?.[0]?.id ?? event.over?.id;
    const planned = overId === undefined ? null : planDrop(String(event.active.id), String(overId));
    if (planned === null) return;
    const { plan, target, thread: activeThread, group } = planned;
    const activeKey = threadShellKey(activeThread);
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    const assignments =
      plan.kind === "pin"
        ? [
            ...(plan.orderKey === undefined ? [] : [{ id: activeKey, orderKey: plan.orderKey }]),
            ...plan.extraAssignments,
          ]
        : plan.kind === "reorder-pinned" || plan.kind === "move-active"
          ? plan.assignments
          : [];
    if (
      !checkThreadOperations(
        [activeKey, ...assignments.map(({ id }) => id)].flatMap((key) => {
          const thread = threadByKey.get(key);
          return thread ? [thread] : [];
        }),
        undefined,
        messages,
      )
    )
      return;
    if (plan.kind === "mark-done") {
      attemptMarkDone(threadRef);
      return;
    }
    const drop: SidebarOptimisticDrop = {
      key: activeKey,
      sourceSection: planned.source,
      section: target.section === "pinned" ? "pinned" : "active",
      occurredAt: new Date().toISOString(),
      clearsSnooze: plan.kind === "pin" || (plan.kind === "move-active" && plan.unsnooze),
      order:
        plan.kind !== "none"
          ? plan.order
          : target.section === "pinned"
            ? target.pinnedOrder
            : target.activeOrder,
      // Stored keys, not sort keys: an unpinned row gaining its implied key is not a foreign write.
      keysAtDrop:
        target.section === "active"
          ? new Map(
              listedThreads.map((thread) => [
                threadShellKey(thread),
                thread.activeOrderKey ?? null,
              ]),
            )
          : pinnedKeysById,
      assignedKeys: new Map(assignments.map(({ id, orderKey }) => [id, orderKey])),
      ...(group ? { group } : {}),
    };
    setOptimisticDrop(drop);
    void (async () => {
      const run = async (
        operation: Promise<AtomCommandResult<unknown, unknown>>,
        title: string,
      ) => {
        const result = await operation;
        if (result._tag === "Success") return true;
        setOptimisticDrop((current) => (current === drop ? null : current));
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title,
              description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
            }),
          );
        }
        return false;
      };
      switch (plan.kind) {
        case "move-active":
          if (plan.unpin && !(await run(unpinThread(threadRef), gt`Failed to unpin thread`)))
            return;
          if (plan.reopen && !(await run(reopenThread(threadRef), gt`Failed to reopen thread`)))
            return;
          if (plan.unsnooze && !(await run(unsnoozeThread(threadRef), gt`Failed to wake thread`)))
            return;
          break;
        case "pin":
          if (
            !(await run(
              pinThread(threadRef, plan.orderKey === undefined ? {} : { orderKey: plan.orderKey }),
              gt`Failed to pin thread`,
            ))
          )
            return;
          break;
        case "reorder-pinned":
        case "none":
          break;
      }
      const keyWrites =
        plan.kind === "pin" ? plan.extraAssignments : plan.kind === "none" ? [] : plan.assignments;
      for (const assignment of keyWrites) {
        const thread = threadByKey.get(assignment.id);
        if (thread === undefined) continue;
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        if (
          !(await run(
            plan.kind === "move-active"
              ? reorderActiveThread(ref, assignment.orderKey)
              : // An unpinned member of a pinned group has no key to reorder. The key pins it.
                thread.pinnedAt == null
                ? pinThread(ref, { orderKey: assignment.orderKey })
                : reorderPinnedThread(ref, assignment.orderKey),
            plan.kind === "move-active"
              ? gt`Failed to reorder active threads`
              : gt`Failed to reorder pinned threads`,
          ))
        )
          return;
      }
      if (group) {
        await run(
          setThreadGroup({
            environmentId: activeThread.environmentId,
            input: {
              threadId: activeThread.id,
              group: group.to,
              expectedGroup: activeThread.group ?? null,
            },
          }),
          gt`Failed to update the thread group`,
        );
      }
    })();
  };
  const attemptSnooze = useStableCallback(
    (threadRef: ScopedThreadRef, preset: Pick<SnoozePreset, "snoozedUntil">) => {
      void parkThread(threadRef, { kind: "snooze", snoozedUntil: preset.snoozedUntil }).then(
        (result) => {
          if (result) toastThreadActionFailure(gt`Failed to snooze thread`, result, messages);
        },
      );
    },
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers this sidebar's snooze handler in the module-level snoozeAndAdvance registry
  useEffect(() => registerSnoozeAndAdvance(attemptSnooze), [attemptSnooze]);

  const snoozeThreads = async (
    selectedThreads: readonly EnvironmentThreadShell[],
    preset: Pick<SnoozePreset, "snoozedUntil">,
  ) => {
    if (!checkThreadOperations(selectedThreads, true, messages)) return;
    const coSnoozingKeys = new Set(selectedThreads.map(threadShellKey));
    clearSelection();
    const outcomes = await Promise.all(
      selectedThreads.map((thread) =>
        parkThread(
          scopeThreadRef(thread.environmentId, thread.id),
          { kind: "snooze", snoozedUntil: preset.snoozedUntil },
          coSnoozingKeys,
        ),
      ),
    );
    const failures = outcomes.flatMap((result) =>
      result?._tag === "Failure" && !isAtomCommandInterrupted(result)
        ? [squashAtomCommandFailure(result)]
        : [],
    );

    if (failures.length > 0) {
      const firstError = failures[0];
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: outcomes.some((result) => result?._tag === "Success")
            ? gt`${plural({ count: failures.length }, { one: part`Failed to snooze ${{ count: failures.length }} thread`, other: part`Failed to snooze ${{ count: failures.length }} threads` })}`
            : gt`Failed to snooze threads`,
          description: thrownErrorMessage(firstError, messages) ?? gt`An error occurred.`,
        }),
      );
    }
  };

  const handleMultiSelectContextMenu = useStableCallback(
    async (position: { x: number; y: number }, source: ContextMenuSource) => {
      const api = readLocalApi();
      if (!api) return;
      // One exact actionable set: keys whose rows are actually rendered
      // right now. Selections can outlive their rows (done-tail paging,
      // thread deletion elsewhere) and the menu labels must count only what
      // the actions will touch.
      const selectedThreadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
      const threadKeys = selectedListedThreadKeys(orderedThreadKeysRef.current).filter(
        (threadKey) => {
          const ref = parseScopedThreadKey(threadKey);
          return ref !== null && readThreadShell(ref) !== null;
        },
      );
      if (threadKeys.length === 0) return;
      const count = threadKeys.length;
      const selectionNow = new Date();
      const selectedThreads = threadKeys.flatMap((threadKey) => {
        const thread = threadByKeyRef.current.get(threadKey);
        return thread ? [thread] : [];
      });
      const inDoneShelf = (thread: EnvironmentThreadShell) =>
        doneThreadKeysRef.current.has(
          scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        );
      const markingDoneThreads = selectedThreads.filter((thread) => !inDoneShelf(thread));
      const canSnoozeSelection = selectedThreads.every(
        (thread) =>
          serverConfigs.has(thread.environmentId) &&
          canSnooze(thread, { now: selectionNow.toISOString() }),
      );
      const titleRegenerationThreads = selectedThreads.filter((thread) =>
        serverConfigs.has(thread.environmentId),
      );
      const regeneratableTitleThreads = titleRegenerationThreads.filter(
        (thread) => thread.titleRegeneration == null,
      );
      const titleRegenerationMenuItem = buildBulkTitleRegenerationContextMenuItem(
        {
          supportedCount: titleRegenerationThreads.length,
          actionableCount: regeneratableTitleThreads.length,
        },
        messages,
      );
      const pinnedSelectedThreads = selectedThreads.filter(
        (thread) => serverConfigs.has(thread.environmentId) && thread.pinnedAt != null,
      );
      const unpinMenuItem = buildBulkUnpinContextMenuItem(
        {
          pinnedCount: pinnedSelectedThreads.length,
        },
        messages,
      );
      // Same rule as the single-thread menu: only a settled, completed run can be marked unread.
      const markUnreadThreads = selectedThreads.filter(
        (thread) =>
          canMarkLatestRunUnread(thread.latestRun, thread.source) &&
          threadRuntimeCanArchive(thread.runtime),
      );
      // Presets sync across environments, so the first selected thread's stand for all.
      const snoozePresets = resolveSnoozePresets(
        new Date(),
        timestampFormat,
        selectedThreads[0]!.environmentId,
        messages,
      );
      const groups = joinableGroups(selectedThreads);
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          joinMenuGroups([
            [
              ...(unpinMenuItem
                ? [{ ...unpinMenuItem, disabled: !canOperateThreads(pinnedSelectedThreads) }]
                : []),
              {
                id: "mark-done",
                label: gt`Mark as Done (${{ count: String(markingDoneThreads.length) }})`,
                disabled:
                  markingDoneThreads.length === 0 || !canOperateThreads(markingDoneThreads, true),
              },
              ...(canSnoozeSelection
                ? [
                    {
                      id: "snooze",
                      label: gt`Snooze (${{ count }})`,
                      disabled: !canOperateThreads(selectedThreads, true),
                      children: [
                        ...snoozePresets.map((preset) => ({
                          id: `snooze:${preset.id}`,
                          label: preset.label,
                          detail: preset.whenLabel,
                          disabled: !canOperateThreads(selectedThreads, true),
                        })),
                        {
                          id: "snooze:custom",
                          label: gt`Custom…`,
                          separatorBefore: snoozePresets.length > 0,
                          disabled: !canOperateThreads(selectedThreads, true),
                        },
                      ],
                    },
                  ]
                : []),
              ...(markUnreadThreads.length > 0
                ? [
                    {
                      id: "mark-unread" as const,
                      label: gt`Mark unread (${{ count: markUnreadThreads.length }})`,
                    },
                  ]
                : []),
            ],
            [
              ...(titleRegenerationMenuItem
                ? [
                    {
                      ...titleRegenerationMenuItem,
                      disabled:
                        titleRegenerationMenuItem.disabled ||
                        !canOperateThreads(regeneratableTitleThreads),
                    },
                  ]
                : []),
              ...(groups
                ? buildGroupMenuItems(
                    {
                      grouped: selectedThreads.some((thread) => thread.group),
                      groups,
                      disabled: !canOperateThreads(selectedThreads),
                    },
                    messages,
                  )
                : []),
              ...(canOperateThreads(selectedThreads)
                ? buildCaptainMoveItems(readCaptainsFor(selectedThreads), messages)
                : []),
            ],
            [
              {
                id: "delete",
                label: gt`Delete (${{ count }})`,
                destructive: true,
                disabled: !canOperateThreads(selectedThreads),
              },
            ],
          ]),
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      const actionTargets =
        clicked.value === "unpin"
          ? pinnedSelectedThreads
          : clicked.value === "regenerate-title"
            ? regeneratableTitleThreads
            : clicked.value === "mark-done"
              ? markingDoneThreads.flatMap((thread) => {
                  const current = threadByKeyRef.current.get(
                    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
                  );
                  return current && !inDoneShelf(current) ? [current] : [];
                })
              : selectedThreads;
      if (clicked.value === "mark-done" && actionTargets.length === 0) return;
      if (
        clicked.value !== "mark-unread" &&
        !checkThreadOperations(actionTargets, isThreadTriageAction(clicked.value), messages)
      )
        return;
      // Read again: a group can be renamed or removed while the menu is open.
      const joined = joinableGroups(selectedThreads)?.find(
        (group) => clicked.value === `group:${group.id}`,
      );
      const captain = captainOfMenu(clicked.value, readCaptainsFor(selectedThreads));
      if (captain) {
        clearSelection();
        void moveToCaptain(threadRefsOf(selectedThreads), { to: captainRefOf(captain) });
        return;
      }
      if (joined || clicked.value === "group" || clicked.value === "ungroup") {
        clearSelection();
        if (joined) {
          void setThreadGroups(selectedThreads.map((thread) => ({ thread, group: joined })));
        } else if (clicked.value === "group") {
          openThreadGroupDialog({ kind: "add", threads: selectedThreads });
        } else void setThreadGroups(ungrouped(selectedThreads));
        return;
      }
      if (clicked.value?.startsWith("snooze:")) {
        const preset =
          clicked.value === "snooze:custom"
            ? await requestCustomSnooze()
            : pickSnoozePreset(
                snoozePresets,
                clicked.value.slice("snooze:".length),
                timestampFormat,
                selectedThreads[0]!.environmentId,
                messages,
              );
        if (preset) await snoozeThreads(selectedThreads, preset);
        return;
      }
      if (clicked.value === "unpin") {
        const confirmation =
          pinnedSelectedThreads.length > 1
            ? requestThreadsUnpinConfirmation(pinnedSelectedThreads.length)
            : undefined;
        for (const thread of pinnedSelectedThreads) {
          attemptUnpin(scopeThreadRef(thread.environmentId, thread.id), confirmation);
        }
        clearSelection();
        return;
      }
      if (clicked.value === "regenerate-title") {
        clearSelection();
        const toast = titleRegenerationToast(
          await Promise.all(
            regeneratableTitleThreads.map((thread) =>
              regenerateThreadTitle({
                environmentId: thread.environmentId,
                input: { threadId: thread.id },
              }),
            ),
          ),
          messages,
        );
        if (toast) toastManager.add(toast);
        return;
      }
      if (clicked.value === "mark-done") {
        markThreadsDone(
          actionTargets.map((thread) =>
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          ),
        );
        clearSelection();
        return;
      }
      if (clicked.value === "mark-unread") {
        for (const thread of markUnreadThreads) {
          markThreadUnread(scopeThreadRef(thread.environmentId, thread.id));
        }
        clearSelection();
        return;
      }
      if (clicked.value !== "delete") return;
      if (confirmThreadDelete) {
        const confirmed = await settlePromise(async () =>
          api.dialogs.confirm(
            await threadDeleteConfirmation(
              {
                title: null,
                threadRefs: threadKeys.flatMap((threadKey) => {
                  const thread = threadByKeyRef.current.get(threadKey);
                  return thread ? [scopeThreadRef(thread.environmentId, thread.id)] : [];
                }),
              },
              messages,
            ),
            { variant: "destructive" },
          ),
        );
        if (confirmed._tag === "Failure" || !confirmed.value) return;
      }
      if (
        !checkThreadOperations(
          threadKeys.flatMap((threadKey) => {
            const thread = threadByKeyRef.current.get(threadKey);
            return thread ? [thread] : [];
          }),
          undefined,
          messages,
        )
      )
        return;
      const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
        entries: threadKeys.map((threadKey) => ({ threadKey })),
        delete: async ({ threadKey }, deletedThreadKeys) => {
          const thread = threadByKeyRef.current.get(threadKey);
          if (!thread) return null;
          return deleteThread(scopeThreadRef(thread.environmentId, thread.id), {
            deletedThreadKeys,
          });
        },
      });
      if (firstFailure !== null) {
        const firstError = squashAtomCommandFailure(firstFailure);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to delete threads`,
            description: thrownErrorMessage(firstError, messages) ?? gt`An error occurred.`,
          }),
        );
      }
      removeFromSelection(
        getThreadKeysToDeselectAfterDelete(selectedThreadKeys, deletedThreadKeys, (threadKey) => {
          const threadRef = parseScopedThreadKey(threadKey);
          return threadRef !== null && readThreadShell(threadRef) !== null;
        }),
      );
    },
  );

  const handleDraftContextMenu = useStableCallback(
    (draftId: DraftId, position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        const session = useComposerDraftStore.getState().getDraftSession(draftId);
        if (!api || !session || session.promotedTo) return;
        const projectGroup = projectGroupsRef.current.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === session.environmentId && ref.projectId === session.projectId,
          ),
        );
        const workspacePath =
          session.worktreePath ??
          projectByKey.get(`${session.environmentId}:${session.projectId}`)?.workspaceRoot;
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            buildDraftActionMenuItems(
              {
                hasPath: Boolean(workspacePath),
                hasBranch: Boolean(session.branch),
                hasProject: projectGroup != null,
              },
              messages,
            ),
            position,
            source,
          ),
        );
        if (clicked._tag === "Failure") return;
        switch (clicked.value) {
          case "project-settings":
            if (projectGroup)
              openProjectSettings(projectGroup, {
                environmentId: session.environmentId,
                projectId: session.projectId,
              });
            return;
          case "copy-path":
            if (workspacePath) copyPathToClipboard(workspacePath, { path: workspacePath });
            return;
          case "copy-branch":
            if (session.branch) copyBranchToClipboard(session.branch, { branch: session.branch });
            return;
          case "discard": {
            // The menu can stay open while the draft sends; discarding a
            // promoting draft would strand the send.
            const current = useComposerDraftStore.getState().getDraftSession(draftId);
            if (current && !current.promotedTo) discardComposerDraft(draftId);
            return;
          }
        }
      })();
    },
  );

  const handleThreadContextMenu = useStableCallback(
    (threadRef: ScopedThreadRef, position: { x: number; y: number }, source: ContextMenuSource) => {
      void (async () => {
        const api = readLocalApi();
        if (!api) return;
        const threadKey = scopedThreadKey(threadRef);
        const selectionState = useThreadSelectionStore.getState();
        if (selectionState.hasSelection() && selectionState.selectedThreadKeys.has(threadKey)) {
          await handleMultiSelectContextMenu(position, source);
          return;
        }
        const thread = readThreadShell(threadRef);
        if (!thread) return;
        const threadWorkspacePath =
          thread.worktreePath ??
          projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.workspaceRoot ??
          null;
        const isRegeneratingTitle = thread.titleRegeneration != null;
        const isDone = doneThreadKeysRef.current.has(threadKey);
        const isSnoozed = snoozedThreadKeysRef.current.has(threadKey);
        const isPinned = thread.pinnedAt != null;
        const snoozePresets = resolveSnoozePresets(
          new Date(),
          timestampFormat,
          thread.environmentId,
          messages,
        );
        const threadProjectGroup =
          projectGroupsRef.current.find((project) =>
            project.memberProjectRefs.some(
              (projectRef) =>
                projectRef.environmentId === thread.environmentId &&
                projectRef.projectId === thread.projectId,
            ),
          ) ?? null;
        const canOperate = readEnvironmentScope(
          threadRef.environmentId,
          AuthOrchestrationOperateScope,
        );
        const canToggleUnread = canOperate && !hasUnseenCompletion(thread);
        // The menu item the user reads decides the action, also when the pop-out closes meanwhile.
        const wasPoppedOut = isThreadPoppedOut(threadRef);
        const destination = messageDestination(document.body);
        const clicked = await settlePromise(() =>
          api.contextMenu.show(
            [
              ...(destination ? [destination.menuItem(gt`Add to message`)] : []),
              ...buildSidebarThreadMenuItems(
                {
                  canOperate,
                  canTriage: threadTriagePermitted(threadRef.environmentId),
                  ...(readEnvironmentThreadGroupsEnabled(thread.environmentId)
                    ? { grouped: !!thread.group }
                    : {}),
                  captain: captainMenuState(
                    thread,
                    readEnvironmentCaptainsEnabled(thread.environmentId),
                  ),
                  captains: readCaptainsFor([thread]),
                  // Listed here only when its captain on another machine is gone.
                  canLeaveCaptain: linkedCaptainOf(thread) !== null,
                  branch: thread.branch ?? null,
                  // An archived project is not a filter choice.
                  projectFilter:
                    threadProjectGroup && !threadProjectGroup.archived
                      ? {
                          label: threadProjectGroup.displayName,
                          isActive: projectScopeKeys.includes(threadProjectGroup.projectKey),
                        }
                      : null,
                  isPinned,
                  isDone,
                  autoMarkDoneEnabled: thread.autoMarkDoneDisabledAt == null,
                  confirmsDelete: confirmThreadDelete,
                  ...(routeThreadKey === threadKey
                    ? { shortcutLabel: (command) => shortcutLabelForCommand(keybindings, command) }
                    : {}),
                  isSnoozed,
                  canSnoozeNow: canSnooze(thread, { now: new Date().toISOString() }),
                  isRegeneratingTitle,
                  isRunning: !threadRuntimeCanArchive(thread.runtime),
                  runBlocksDone: threadRuntimeBlocksDone(thread.runtime),
                  hasCompletedRun: canMarkLatestRunUnread(thread.latestRun, thread.source),
                  canToggleUnread,
                  canShareWithGuest: appAtomRegistry.get(
                    canShareWithGuestAtom(threadRef.environmentId),
                  ),
                  canMoveWorkspace: canMoveThreadWorkspace(thread),
                  canContinueElsewhere:
                    threadCanStartHandoff(thread.handoff) &&
                    readCanMoveThreads(threadRef.environmentId),
                  canTurnIntoProject: canTurnThreadIntoProject(threadRef),
                  projectPinned:
                    threadProjectGroup && canPinProjectGroup(threadProjectGroup)
                      ? threadProjectGroup.pinned
                      : null,
                  snoozePresets,
                  canOpenBeside:
                    routeTarget !== null && routeThreadKey !== scopedThreadKey(threadRef),
                  canPopout: threadPopoutsSupported && (threadPopoutWindowsEnabled || wasPoppedOut),
                  isPoppedOut: wasPoppedOut,
                },
                messages,
              ),
            ],
            position,
            source,
            { minWidth: 176 },
          ),
        );
        if (clicked._tag === "Failure" || clicked.value === null) return;
        if (clicked.value === "add-to-message") {
          destination?.add({ type: "thread", ...threadRef, title: thread.title });
          return;
        }
        if (
          threadActionRequiresOperate(clicked.value) &&
          !checkThreadOperations([thread], isThreadTriageAction(clicked.value), messages)
        )
          return;
        if (clicked.value?.startsWith("snooze:")) {
          const preset =
            clicked.value === "snooze:custom"
              ? await requestCustomSnooze()
              : pickSnoozePreset(
                  snoozePresets,
                  clicked.value.slice("snooze:".length),
                  timestampFormat,
                  thread.environmentId,
                  messages,
                );
          if (preset) attemptSnooze(threadRef, preset);
          return;
        }
        const captain = captainOfMenu(clicked.value, readCaptainsFor([thread]));
        if (captain) {
          void moveToCaptain([threadRef], { to: captainRefOf(captain) });
          return;
        }
        switch (clicked.value) {
          case "new-thread-on-branch":
            if (isMobile) setOpenMobile(false);
            return newThreadOnBranch(thread, handleNewThread, messages);
          case "group":
            openThreadGroupDialog({ kind: "add", threads: [thread] });
            return;
          case "ungroup":
            void setThreadGroups(ungrouped([thread]));
            return;
          case "leave-captain": {
            const captain = linkedCaptainOf(thread);
            if (captain) void moveToCaptain([threadRef], { from: captain });
            return;
          }
          case "make-captain":
          case "end-captain":
            void setThreadCaptain(threadRef, clicked.value === "make-captain");
            return;
          case "open-beside":
            if (!openThreadBeside({ kind: "server", threadRef }, "right")) {
              void navigateToThread(threadRef);
            }
            return;
          case "filter-by-project":
            if (threadProjectGroup) {
              setProjectScopeKeys(
                projectScopeKeys.includes(threadProjectGroup.projectKey)
                  ? []
                  : [threadProjectGroup.projectKey],
              );
            }
            return;
          case "project-settings":
            if (threadProjectGroup)
              openProjectSettings(threadProjectGroup, {
                environmentId: threadRef.environmentId,
                projectId: thread.projectId,
              });
            return;
          case "pin-project":
          case "unpin-project":
            if (threadProjectGroup) {
              setProjectGroupPinned(threadProjectGroup, clicked.value === "pin-project");
            }
            return;
          case "popout":
            if (wasPoppedOut) closeThreadPopout(threadRef);
            else popOutThread(threadRef, messages);
            return;
          case "mark-done":
            attemptMarkDone(threadRef);
            return;
          case "stop-and-mark-done":
            attemptMarkDone(threadRef, { stopRunning: true });
            return;
          case "reopen":
            attemptReopen(threadRef);
            return;
          case "unsnooze":
            attemptUnsnooze(threadRef);
            return;
          case "pin":
            attemptPin(threadRef);
            return;
          case "unpin":
            attemptUnpin(threadRef);
            return;
          case "auto-mark-done:enabled":
          case "auto-mark-done:disabled":
            toastThreadActionFailure(
              gt`Failed to update automatic completion`,
              await setThreadAutoMarkDone(threadRef, clicked.value === "auto-mark-done:enabled"),
              messages,
            );
            return;
          case "turn-into-project": {
            const result = await turnThreadIntoProject(threadRef);
            if (result._tag === "Success") {
              toastManager.add({
                type: "success",
                title: gt`Project created`,
                description: thread.title,
              });
            } else if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Could not turn thread into a project`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
            }
            return;
          }
          case "rename":
            startThreadRename(threadRef, thread.title);
            return;
          case "share-guest":
            openGuestShareDialog(threadRef);
            return;
          case "move-workspace":
            openThreadWorkspaceDialog(threadRef, "project");
            return;
          case "continue-elsewhere":
            openThreadHandoffDialog(threadRef);
            return;
          case "regenerate-title": {
            if (isRegeneratingTitle) return;
            const toast = titleRegenerationToast(
              [
                await regenerateThreadTitle({
                  environmentId: threadRef.environmentId,
                  input: { threadId: threadRef.threadId },
                }),
              ],
              messages,
            );
            if (toast) toastManager.add(toast);
            return;
          }
          case "mark-unread":
            markThreadUnread(threadRef);
            return;
          case "copy-path":
            if (!threadWorkspacePath) {
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Path unavailable`,
                  description: gt`This thread does not have a workspace path to copy.`,
                }),
              );
              return;
            }
            copyPathToClipboard(threadWorkspacePath, { path: threadWorkspacePath });
            return;
          case "copy-branch":
            if (thread.branch) {
              copyBranchToClipboard(thread.branch, { branch: thread.branch });
            }
            return;
          case "copy-thread":
            void copyThreadReference(threadChipCopyTarget(threadRef, thread.title, messages));
            return;
          case "copy-thread-id":
            copyThreadIdToClipboard(thread.id, { threadId: thread.id });
            return;
          case "archive": {
            if (confirmThreadArchive) {
              const confirmed = await settlePromise(() =>
                api.dialogs.confirm(gt`Archive thread "${{ title: thread.title }}"?`),
              );
              if (confirmed._tag === "Failure" || !confirmed.value) return;
            }
            let didArchive = false;
            const result = await archiveThread(threadRef, {
              onArchived: () => {
                didArchive = true;
              },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: didArchive
                    ? gt`Thread archived, but navigation failed`
                    : gt`Failed to archive thread`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          case "delete": {
            if (confirmThreadDelete) {
              const confirmed = await settlePromise(async () =>
                api.dialogs.confirm(
                  await threadDeleteConfirmation(
                    { title: thread.title, threadRefs: [threadRef] },
                    messages,
                  ),
                  { variant: "destructive" },
                ),
              );
              if (confirmed._tag === "Failure" || !confirmed.value) return;
            }
            const result = await deleteThread(threadRef);
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Failed to delete thread`,
                  description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
                }),
              );
              return;
            }
            return;
          }
          default:
            return;
        }
      })();
    },
  );

  const navigateForCommand = useEffectEvent(
    (command: KeybindingCommand, { repeat }: CommandInvocation) => {
      if (repeat) return false;
      const traversalDirection = threadTraversalDirectionFromCommand(command);
      const jumpIndex = threadJumpIndexFromCommand(command);
      const adjacentKey =
        traversalDirection === null
          ? null
          : resolveAdjacentThreadId({
              threadIds: orderedRowKeys,
              currentThreadId: routeRowKey,
              direction: traversalDirection,
            });
      const target =
        jumpIndex === null
          ? orderedRows.find((row) => row.key === adjacentKey)
          : orderedRows[jumpIndex];
      if (target?.type === "draft") {
        navigateToDraft(target.draftId);
        return;
      }
      const targetThread = target ? threadByKey.get(target.key) : undefined;
      if (!targetThread) return false;
      navigateToThread(scopeThreadRef(targetThread.environmentId, targetThread.id));
    },
  );
  const readRoutePanelsOpen = useEffectEvent(() => {
    const { terminalOpen, previewOpen } = threadShortcutContext(routeThreadRef);
    return { terminalOpen, previewOpen };
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- registers thread traversal and jump commands with the dispatcher for the sidebar's lifetime
  useEffect(() => {
    const scope = (commands: ReadonlyArray<KeybindingCommand>, capture: boolean) =>
      registerCommands(
        Object.fromEntries(
          commands.map((command) => [
            command,
            (invocation: CommandInvocation) => navigateForCommand(command, invocation),
          ]),
        ),
        {
          capture,
          when: () => !isCommandPaletteOpen() && !isModelPickerOpen(),
          context: () => readRoutePanelsOpen(),
        },
      );
    // Traversal runs before a focused editor can consume the key. Jumps wait for the
    // bubble phase, so a focused widget that uses the same keys keeps them.
    const disposers = [
      scope(THREAD_TRAVERSAL_COMMANDS, true),
      scope(THREAD_JUMP_KEYBINDING_COMMANDS, false),
    ];
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, []);

  const needsYouLabel = gt({
    context: "sidebar section: threads that finished, failed, or wait for the user",
  })`Needs you`;
  const draftById = new Map(sidebarDrafts.drafts.map((draft) => [draft.draftId, draft]));
  const showJumpHints = useThreadJumpHintsVisible(keybindings, shortcutPanelRef);

  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader isElectron={isElectron}>
        {projectGroups.length > 0 || scopedEnvironmentLabel !== null ? (
          <>
            <SidebarThreadListMenu
              open={threadListMenuOpen}
              hidesOfflineThreads={hidesOfflineThreads}
              onOpenChange={(open) => {
                if (!open) return closeThreadListMenu();
                suppressNextScopeChangeRef.current = false;
                setThreadListMenuOpen(true);
              }}
              onAddProject={openAddProjectCommandPalette}
              environmentFilter={
                environmentScopeItems.length > 1 ||
                persistedEnvironmentScopeId !== null ||
                excludedIds.length > 0
                  ? {
                      environments: environmentScopeItems,
                      label: scopedEnvironmentLabel ?? gt`All environments`,
                      excludedEnvironmentIds: menuExclusions,
                      selectedCount: selectedEnvironments.length,
                      primaryEnvironmentId,
                      machineByEnvironmentId: environmentMachineById,
                      onChange: changeEnvironmentFilter,
                    }
                  : null
              }
              projectFilter={
                <SidebarProjectFilterSubmenu
                  items={projectScopeItems}
                  values={projectScopeKeys}
                  open={projectFilterOpen}
                  onOpenChange={setProjectFilterOpen}
                  projects={projectGroupByScopeKey}
                  shortcutLabels={projectScopeJumpLabels}
                  onSelect={(value) => {
                    if (suppressNextScopeChangeRef.current) {
                      suppressNextScopeChangeRef.current = false;
                      return;
                    }
                    setProjectScopeKeys(value === "all" ? [] : [value]);
                  }}
                  onToggle={toggleProjectScopeKey}
                  onProjectSettings={handleProjectSettings}
                  pin={{
                    canPin: canPinProjectGroup,
                    toggle: toggleProjectGroupPin,
                    keybindings,
                  }}
                />
              }
            />
            <SidebarNewThreadButton
              onClick={(event) => {
                if (isMobile) setOpenMobile(false);
                void startNewThread(router, handleNewThread, {
                  scope: sidebarScope,
                  projectGroups,
                  shiftKey: event.shiftKey,
                });
              }}
            />
          </>
        ) : null}
      </SidebarChromeHeader>
      <SidebarContent
        ref={sidebarContentRef}
        className="min-h-full"
        fixedHeader={
          scopeLabel === null ? null : (
            <SidebarGroup>
              <SidebarScopeFilter
                label={scopeLabel}
                project={
                  scopedProjectGroups.length === 1 && scopedEnvironmentLabel === null
                    ? scopedProjectGroups[0]!
                    : null
                }
                onClear={() => {
                  if (scopedEnvironmentLabel !== null) changeEnvironmentFilter(new Set());
                  setProjectScopeKeys([]);
                }}
              />
            </SidebarGroup>
          )
        }
      >
        <SidebarGroup className="flex-1" role="presentation">
          {showEmptyState ? (
            <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-muted-foreground/60 wrap-anywhere">
              {projects.length === 0 ? (
                <>
                  <span>
                    <T>No projects yet</T>
                  </span>
                  <button
                    type="button"
                    onClick={openAddProjectCommandPalette}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    <PlusIcon className="-mx-0.5 size-3" />
                    <T>Add project</T>
                  </button>
                </>
              ) : scopeLabel !== null ? (
                <>
                  <span>
                    {doneCount > 0
                      ? scopedProjectGroups.length > 1
                        ? gt`No active threads in these projects`
                        : gt`No active threads in ${{ scope: scopeLabel }}`
                      : scopedProjectGroups.length > 1
                        ? gt`No threads in these projects yet`
                        : gt`No threads in ${{ scope: scopeLabel }} yet`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      scopedProjectGroups.length > 0
                        ? setProjectScopeKeys([])
                        : changeEnvironmentFilter(new Set())
                    }
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sidebar-border px-2.5 py-1 text-2xs font-medium text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
                  >
                    {scopedProjectGroups.length > 0
                      ? gt`Show all projects`
                      : gt`Show all environments`}
                  </button>
                </>
              ) : (
                <T>No threads yet</T>
              )}
            </div>
          ) : null}
          <DndContext
            sensors={dndSensors}
            autoScroll={isContextDrag ? false : SIDEBAR_AUTO_SCROLL}
            collisionDetection={sidebarCollisionDetection}
            modifiers={dndModifiers}
            onDragStart={(event: DragStartEvent) =>
              isSidebarGroupId(String(event.active.id))
                ? handleGroupDragStart()
                : handleThreadDragStart(event)
            }
            onDragOver={handleThreadDragOver}
            onDragEnd={(event: DragEndEvent) =>
              isSidebarGroupId(String(event.active.id))
                ? handleGroupDragEnd(event)
                : handleThreadDragEnd(event)
            }
          >
            <SortableContext items={sortableIds} strategy={sidebarSortingStrategy}>
              <ul
                ref={attachTreeRef}
                onKeyDown={(event) => {
                  if (isScopedSelectAllEvent(event) && !isEditableFocused(event.target)) {
                    event.preventDefault();
                  }
                }}
                // Presentation flattens VoiceOver's list interaction boundary while preserving descendant
                // controls.
                role="presentation"
                className={cn(
                  // The last shelf is bottom-pinned; let it use the group's
                  // bottom inset once instead of adding a second gap above
                  // the footer's own vertical inset.
                  "relative -mb-2 flex flex-col gap-px",
                  sidebarHasThreadSections && "flex-1",
                  actionSweep !== null && "**:pointer-events-none",
                  // Projected rows (two boundary labels, two hints) extend the scroll range; a range that
                  // shrinks as the target changes clamps scrollTop and flips the target under a still pointer.
                  // A thread group drag projects none.
                  dragState !== null &&
                    !groupOutlines.has(dragState.activeKey) &&
                    "after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-30 after:h-px after:content-['']",
                )}
              >
                {(() => {
                  const draggedOutline =
                    dragState === null || isContextDrag
                      ? undefined
                      : groupOutlines.get(dragState.activeKey);
                  const renderThreadRow = (
                    thread: EnvironmentThreadShell,
                    section: SidebarSection,
                    showProjectIcon: boolean,
                  ) => {
                    const threadKey = scopedThreadKey(
                      scopeThreadRef(thread.environmentId, thread.id),
                    );
                    const isActive = routeRowThreadKey === threadKey;
                    const outline = outlines.get(threadKey);
                    const lastMember = outline?.members.at(-1);
                    return (
                      <MemoSortableThreadRow
                        inOtherPane={!isActive && paneThreadKeys.has(threadKey)}
                        key={threadKey}
                        sortableId={threadKey}
                        contextDrag={isContextDrag}
                        sortableDisabled={
                          renamingThreadKey === threadKey ||
                          !draggableThreadKeys.has(threadKey) ||
                          optimisticDrop !== null
                        }
                        thread={thread}
                        inThreadGroup={outline !== undefined}
                        lastInGroup={
                          outline?.collapsed === true ||
                          (lastMember !== undefined && threadShellKey(lastMember) === threadKey)
                        }
                        followsGroupDrag={outline !== undefined && outline === draggedOutline}
                        dragInGroup={
                          dragState?.activeKey === threadKey && !isContextDrag
                            ? dragState.targetSection !== "done" && dragState.targetGroup !== null
                            : null
                        }
                        activeGroup={outline?.active}
                        section={section}
                        navigationParent={outline?.id ?? `shelf:${section}`}
                        // Snoozed rows wake, done rows reopen, and active rows become done.
                        variantAction={
                          section === "snoozed"
                            ? "unsnooze"
                            : section === "done"
                              ? "reopen"
                              : "mark-done"
                        }
                        markDoneSupported={serverConfigs.has(thread.environmentId)}
                        snoozeSupported={serverConfigs.has(thread.environmentId)}
                        pinningSupported={serverConfigs.has(thread.environmentId)}
                        isPinned={thread.pinnedAt != null}
                        dropVerb={
                          dragState?.activeKey === threadKey
                            ? resolveSidebarDropVerb(dragState.activeSection, dragTargetSection)
                            : null
                        }
                        sweepAction={actionSweep?.keys.has(threadKey) ? actionSweep.action : null}
                        snoozedUntil={
                          section === "snoozed" && !outline?.sharedWakeAt
                            ? (thread.snoozedUntil ?? null)
                            : null
                        }
                        wokeAt={threadWokeAt(thread, { now: snoozeNow })}
                        isActive={isActive}
                        revealRef={isActive ? revealActiveRow : undefined}
                        isRouteThread={routeThreadKey === threadKey}
                        pinShortcut={routeThreadKey === threadKey ? pinShortcut : null}
                        doneShortcut={routeThreadKey === threadKey ? doneShortcut : null}
                        readOpensPullRequestsInRightPanel={readOpensPullRequestsInRightPanel}
                        jumpLabel={showJumpHints ? (jumpLabelByKey.get(threadKey) ?? null) : null}
                        currentEnvironmentId={primaryEnvironmentId}
                        isRemoteHost={thread.environmentId !== clientHostEnvironmentId}
                        environmentLabel={environmentLabelById.get(thread.environmentId) ?? null}
                        environmentMachine={
                          environmentMachineById.get(thread.environmentId) ?? "server"
                        }
                        scratchMachineLabel={scratchMachineLabelFor(thread)}
                        project={
                          projectByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null
                        }
                        projectIconFallbacks={projectIconFallbacksByKey.get(
                          `${thread.environmentId}:${thread.projectId}`,
                        )}
                        layout={rowLayout}
                        showProjectIcon={showProjectIcon}
                        projectDisplayName={
                          projectDisplayNameByKey.get(
                            `${thread.environmentId}:${thread.projectId}`,
                          ) ?? null
                        }
                        providerEntryByInstanceId={
                          providerEntriesByEnvironment.get(thread.environmentId) ??
                          EMPTY_PROVIDER_ENTRIES
                        }
                        onThreadClick={handleThreadClick}
                        onThreadActivate={navigateToThread}
                        onStartRename={startThreadRename}
                        onRenameTitleChange={setRenamingTitle}
                        onCommitRename={commitThreadRename}
                        onCancelRename={cancelThreadRename}
                        isRenaming={renamingThreadKey === threadKey}
                        renamingTitle={renamingThreadKey === threadKey ? renamingTitle : ""}
                        onContextMenu={handleThreadContextMenu}
                        onMarkDone={attemptMarkDoneStable}
                        onActionSweepStart={startActionSweep}
                        onReopen={attemptReopen}
                        onSnooze={attemptSnooze}
                        onUnsnooze={attemptUnsnooze}
                        onPin={attemptPin}
                        onUnpin={attemptUnpinWithoutDialog}
                        onAcknowledgeWoke={acknowledgeWoke}
                        onFileDropThreads={handleFileDrop}
                      />
                    );
                  };
                  const from =
                    isContextDrag || draggedOutline ? null : (dragState?.activeSection ?? null);
                  const items: ReactNode[] = pendingThreads.map((entry) => (
                    <SidebarPendingThreadRow
                      key={`pending:${entry.scope}`}
                      entry={entry}
                      projectTitle={
                        entry.payload.input.bootstrap?.createThread
                          ? projectDisplayNameByKey.get(
                              `${entry.payload.environmentId}:${entry.payload.input.bootstrap.createThread.projectId}`,
                            )
                          : undefined
                      }
                      active={entry.scope === routeThreadKey}
                      detailed={detailedRows}
                      onNavigate={navigateToThread}
                    />
                  ));
                  let underProjectGroup = false;
                  for (const [index, item] of sidebarListItems.entries()) {
                    if (item.kind === "thread") {
                      if (!item.hidden) {
                        items.push(
                          renderThreadRow(
                            threadByKey.get(item.key)!,
                            item.section,
                            !underProjectGroup,
                          ),
                        );
                      }
                      continue;
                    }
                    if (item.kind === "draft") {
                      const draft = draftById.get(item.draftId);
                      if (!draft) continue;
                      const projectKey = `${draft.environmentId}:${draft.projectId}` as const;
                      const isActive = item.draftId === routeDraftIdForRows;
                      items.push(
                        <SidebarDraftRow
                          key={item.key}
                          draftId={item.draftId}
                          frozenComposer={isActive ? sidebarDrafts.routeDraftComposer : null}
                          terminalLabels={draftTerminalLabels}
                          detailed={detailedRows}
                          showProjectIcon={!underProjectGroup}
                          project={projectByKey.get(projectKey) ?? null}
                          projectIconFallbacks={projectIconFallbacksByKey.get(projectKey)}
                          projectDisplayName={projectDisplayNameByKey.get(projectKey) ?? null}
                          isActive={isActive}
                          inOtherPane={!isActive && sidebarDrafts.paneDraftIds.has(item.draftId)}
                          jumpLabel={showJumpHints ? (jumpLabelByKey.get(item.key) ?? null) : null}
                          onNavigate={navigateToDraft}
                          onContextMenu={handleDraftContextMenu}
                          onFileDrop={handleFileDrop}
                        />,
                      );
                      continue;
                    }
                    if (item.kind === "thread-group") {
                      const outline = groupOutlines.get(item.key);
                      if (!outline) continue;
                      const pinTargets = groupPinTargets(outline);
                      items.push(
                        <SidebarThreadGroup
                          key={outline.id}
                          outline={outline}
                          projectIcons={
                            detailedRows
                              ? null
                              : threadGroupProjectIcons(
                                  outline,
                                  projectByKey,
                                  projectIconFallbacksByKey,
                                  projectDisplay,
                                )
                          }
                          canEdit={canOperateThreads(outline.members)}
                          canTriage={canOperateThreads(outline.members, true)}
                          canPin={
                            pinTargets.length > 0 &&
                            pinTargets.every((member) => serverConfigs.has(member.environmentId)) &&
                            canOperateThreads(pinTargets)
                          }
                          onPin={pinThreadGroup}
                          contextDrag={isContextDrag}
                          // Snoozed and Done groups have no order, so they drag only onto a captain.
                          draggable={
                            optimisticDrop === null &&
                            (item.section === "pinned" ||
                              item.section === "active" ||
                              readCaptains().some(
                                (captain) =>
                                  canOperateThreads([captain]) &&
                                  groupThreadsFor(outline.members, captain, readCaptainClaims())
                                    .length > 0,
                              ))
                          }
                          timestampFormat={timestampFormat}
                          onSnooze={(choice) => void snoozeThreads(outline.members, choice)}
                          onWake={() => {
                            if (!checkThreadOperations(outline.members, true, messages)) return;
                            for (const member of outline.members)
                              attemptUnsnooze(scopeThreadRef(member.environmentId, member.id));
                          }}
                          onToggle={() => {
                            prepareShelfMotion();
                            toggleGroup(outline.section, outline.group.id);
                          }}
                          onMarkDone={() => {
                            if (!checkThreadOperations(outline.members, true, messages)) return;
                            if (outline.section === "done") {
                              for (const member of outline.members)
                                attemptReopen(scopeThreadRef(member.environmentId, member.id));
                            } else {
                              markThreadsDone(outline.members.map(threadShellKey));
                            }
                          }}
                          newThreadDestinations={() =>
                            threadGroupDestinations({
                              members: threads.filter(
                                (thread) =>
                                  thread.group?.id === outline.group.id &&
                                  thread.archivedAt === null,
                              ),
                              projectLabel: (projectRef) => {
                                const key =
                                  `${projectRef.environmentId}:${projectRef.projectId}` as const;
                                const project = projectByKey.get(key);
                                return project &&
                                  project.archivedAt == null &&
                                  connectedEnvironmentIds.includes(projectRef.environmentId) &&
                                  readEnvironmentThreadGroupsEnabled(projectRef.environmentId) &&
                                  readEnvironmentScope(
                                    projectRef.environmentId,
                                    AuthOrchestrationOperateScope,
                                  )
                                  ? (projectDisplayNameByKey.get(key) ?? project.title)
                                  : null;
                              },
                              environmentLabel: (environmentId) =>
                                environmentLabelById.get(environmentId) ?? null,
                            })
                          }
                          onNewThread={(projectRef) => {
                            if (isMobile) setOpenMobile(false);
                            void handleNewThread(projectRef, { group: outline.group });
                          }}
                          onEdit={(kind) => {
                            const members = threads.filter(
                              (thread) =>
                                thread.group?.id === outline.group.id && thread.archivedAt === null,
                            );
                            if (checkThreadOperations(members, undefined, messages)) {
                              openThreadGroupDialog({
                                kind,
                                group: outline.group,
                                threads: members,
                              });
                            }
                          }}
                        />,
                      );
                      continue;
                    }
                    underProjectGroup = item.kind === "group" && item.projectKey !== null;
                    if (item.kind === "group") {
                      items.push(
                        <SidebarGroupHeader
                          key={sidebarListItemId(item)}
                          item={item}
                          project={
                            item.projectKey === null
                              ? null
                              : (projectGroupByScopeKey.get(item.projectKey) ?? null)
                          }
                          machine={
                            item.environmentId === null
                              ? null
                              : (environmentMachineById.get(item.environmentId) ?? "server")
                          }
                          onToggle={toggleThreadGroup}
                          prepare={prepareShelfMotion}
                        />,
                      );
                      continue;
                    }
                    const next = sidebarListItems[index + 1];
                    const firstRow =
                      next?.kind === "marker" && next.marker.endsWith("-placeholder")
                        ? sidebarListItems[index + 2]
                        : next;
                    const above = sidebarListItems[index - 1];
                    const followsRow =
                      above === undefined ||
                      (item.marker === "active-header" && pinnedThreads.length === 0)
                        ? pendingThreads.length > 0
                        : above.kind !== "marker";
                    const spacing = { followsRow, leadsGroup: firstRow?.kind === "thread-group" };
                    switch (item.marker) {
                      case "pinned-header":
                        items.push(
                          pinnedThreads.length > 0 ? (
                            <SidebarSectionHeader
                              key="pinned-header"
                              marker="pinned-header"
                              {...spacing}
                              label={gt({ context: "sidebar section" })`Pinned`}
                              count={pinnedThreads.length}
                              dragging={from !== null}
                              isDropTarget={dragTargetSection === "pinned"}
                              toggle={{
                                expanded: pinnedShelfVisible,
                                onToggle: togglePinnedShelf,
                                prepare: prepareShelfMotion,
                              }}
                            />
                          ) : (
                            <SidebarDragBoundary
                              key="pinned-header"
                              marker="pinned-header"
                              label={gt({ context: "sidebar section" })`Pinned`}
                              visible={from !== null}
                              isDropTarget={dragTargetSection === "pinned"}
                            />
                          ),
                        );
                        break;
                      case "active-header":
                        items.push(
                          showsNeedsYouHeader ? (
                            <SidebarSectionHeader
                              key="active-header"
                              marker="active-header"
                              {...spacing}
                              label={needsYouLabel}
                              count={needsUserCount}
                              dragging={from !== null}
                              isDropTarget={dragTargetSection === "active"}
                              toggle={{
                                expanded: activeShelfVisible,
                                onToggle: toggleActiveShelf,
                                prepare: prepareShelfMotion,
                              }}
                            />
                          ) : (
                            <SidebarDragBoundary
                              key="active-header"
                              marker="active-header"
                              label={needsYouLabel}
                              visible={from !== null}
                              divider={
                                pinnedThreads.length > 0 &&
                                (firstRow?.kind === "group" || firstRow?.kind === "thread-group")
                              }
                              isDropTarget={dragTargetSection === "active"}
                            />
                          ),
                        );
                        break;
                      case "active-placeholder":
                        items.push(
                          <SidebarSectionPlaceholder
                            key="active-placeholder"
                            marker="active-placeholder"
                            label={needsYouLabel}
                            showHint={
                              from !== null &&
                              (needsUserRowCount === 0 ||
                                (from === "active" &&
                                  needsUserRowCount === 1 &&
                                  dragTargetSection !== null &&
                                  dragTargetSection !== "active"))
                            }
                            isDropTarget={dragTargetSection === "active"}
                          />,
                        );
                        break;
                      case "working-header":
                        items.push(
                          <SidebarSectionHeader
                            key="working-shelf-header"
                            marker="working-header"
                            {...spacing}
                            firstShelf
                            label={gt({ context: "sidebar section" })`Working`}
                            count={workingThreads.length}
                            toggle={{
                              expanded: workingShelfExpanded,
                              onToggle: toggleWorkingShelf,
                              prepare: prepareShelfMotion,
                            }}
                          />,
                        );
                        break;
                      case "snoozed-header":
                        items.push(
                          <SidebarSectionHeader
                            key="snoozed-shelf-header"
                            marker="snoozed-header"
                            {...spacing}
                            firstShelf={workingThreads.length === 0}
                            label={gt({ context: "sidebar section" })`Snoozed`}
                            count={snoozedThreads.length}
                            toggle={{
                              expanded: snoozedShelfExpanded,
                              onToggle: toggleSnoozedShelf,
                              prepare: prepareShelfMotion,
                            }}
                          />,
                        );
                        break;
                      case "done-header":
                        items.push(
                          <SidebarSectionHeader
                            key="done-shelf-header"
                            marker="done-header"
                            {...spacing}
                            firstShelf={workingThreads.length + snoozedThreads.length === 0}
                            label={gt({ context: "sidebar section" })`Done`}
                            count={doneCount}
                            dragging={from !== null}
                            isDropTarget={dragTargetSection === "done"}
                            toggle={{
                              expanded: doneShelfExpanded,
                              onToggle: toggleDoneShelf,
                              prepare: prepareShelfMotion,
                            }}
                          />,
                        );
                        break;
                      case "done-placeholder":
                        items.push(
                          <SidebarSectionPlaceholder
                            key="done-placeholder"
                            marker="done-placeholder"
                            label={gt({ context: "sidebar section" })`Done`}
                            showHint={
                              from !== null &&
                              (renderedDoneThreads.length === 0 ||
                                (from === "done" &&
                                  renderedDoneThreads.length === 1 &&
                                  dragTargetSection !== null &&
                                  dragTargetSection !== "done"))
                            }
                            isDropTarget={dragTargetSection === "done"}
                          />,
                        );
                        break;
                    }
                  }
                  return items;
                })()}
                {doneShelfExpanded && hiddenDoneCount > 0 ? (
                  <li className="list-none" onContextMenu={(event) => event.preventDefault()}>
                    <button
                      type="button"
                      data-sidebar-row="done:more"
                      data-sidebar-parent="shelf:done"
                      aria-disabled={olderDoneShelf.loading}
                      onClick={() => {
                        if (olderDoneShelf.loading) return;
                        olderDoneShelf.retry();
                        // A failed page was already counted when it was first asked for.
                        if (!olderDoneFailed) showMoreDone();
                      }}
                      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground aria-disabled:cursor-default"
                    >
                      <PlusIcon aria-hidden className="size-4 shrink-0" />
                      {olderDoneShelf.loading
                        ? gt`Loading`
                        : olderDoneFailed
                          ? gt`Could not load older threads. Retry`
                          : gt`${plural({ count: Math.min(hiddenDoneCount, DONE_TAIL_PAGE_COUNT) }, { one: part`Show ${{ count: Math.min(hiddenDoneCount, DONE_TAIL_PAGE_COUNT) }} more`, other: part`Show ${{ count: Math.min(hiddenDoneCount, DONE_TAIL_PAGE_COUNT) }} more` })}`}
                    </button>
                  </li>
                ) : null}
              </ul>
            </SortableContext>
          </DndContext>
        </SidebarGroup>
      </SidebarContent>
      <SidebarChromeFooter isElectron={isElectron} />
    </SidebarFolderDrop>
  );
}
