import { promptLinkRepositoryOf } from "@supaterm/client-runtime/prompt-links";
import { threadChipCopyTarget } from "@supaterm/client-runtime/thread-reference";
import { visibleThreadPullRequests } from "@supaterm/shared/threadPullRequests";

import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import {
  canCreateProjectInEnvironment,
  getCloneDestinationBrowsePath,
  getCloneDestinationForPickedFolder,
  getCloneDestinationPath,
  getCloneDirectoryLeafName,
  getCloneDirectoryPath,
  getDefaultCloneUrl,
  getNewProjectPathPreview,
  getNewProjectPublishTarget,
  getNewProjectPublishTargets,
  getNewProjectRepository,
  getAddProjectInitialQuery,
  githubIncompleteOwnerRepositoryMessage,
  normalizePastedCloneUrl,
  projectPathWhitespaceMessage,
  addProjectRemoteSourceLabel,
  addProjectRemoteSourcePathHint,
  addProjectRemoteSourceProvider,
  sortAddProjectProviderSources,
  type AddProjectRemoteSource,
  type AddProjectRemoteSourceReadiness,
} from "@supaterm/client-runtime/operations/projects";
import {
  sourceControlClients,
  sourceControlProviderName,
} from "@supaterm/client-runtime/source-control-clients";
import { connectionStatusText } from "@supaterm/client-runtime/connection";
import { resolveThreadForkSource } from "@supaterm/client-runtime/state/thread-workflows";
import {
  canPreloadBrowsePath,
  createBrowseNavigationCoordinator,
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
  getFilesystemBrowseTabCompletion,
} from "@supaterm/client-runtime/state/filesystem";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  AuthFilesystemReadScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { FilesystemBrowseResult } from "@supaterm/contracts/filesystem";
import { type DesktopWslState, PRIMARY_LOCAL_ENVIRONMENT_ID } from "@supaterm/contracts/ipc";
import type { Project } from "@supaterm/contracts/project";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { turnsOnWhenOpened } from "@supaterm/client-runtime/state/fleet";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@supaterm/client-runtime/state/project-grouping";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  ClockIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronRightIcon,
  TerminalIcon,
  ColumnsIcon,
  CornerLeftUpIcon,
  FileSearchIcon,
  FolderGitIcon,
  FolderIcon,
  FolderPlusIcon,
  GitForkIcon,
  LinkIcon,
  MessageSquareIcon,
  MessageSquareMoreIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MicIcon,
  PaletteIcon,
  RotateCcwIcon,
  RowsIcon,
  SettingsIcon,
  SquareIcon,
  MonitorIcon,
  PinIcon,
  PinOffIcon,
  ShipWheelIcon,
  SmartphoneIcon,
  SquarePenIcon,
  TextSearchIcon,
  WorkflowIcon,
  XIcon,
} from "@supaterm/icons";
import { openThreadFind } from "./chat/threadFindStore";
import { requestThreadRename } from "./chat/threadRenameActionBus";
import { buildThreadPaletteItems } from "./CommandPaletteThreadActions";
import { preloadThreadPullRequestsPanel } from "./chat/rightPanelSurfacePreload";
import { dispatchPreviewAction } from "./preview/previewActionBus";
import { previewBridge } from "./preview/previewBridge";
import {
  useDeferredValue,
  useEffect,
  useId,
  useImperativeHandle,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { LegendListRef } from "@legendapp/list/react";
import { useAtomValue } from "@effect/atom-react";
import { useStore } from "zustand";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { desktopLocalBackendId } from "../connection/desktopLocal";
import { useDesktopLocalBootstraps } from "../connection/useDesktopLocalBootstraps";
import { useHandleNewThread, useNewThreadEnvironmentScope } from "../hooks/useHandleNewThread";
import { useActiveThreadRef } from "../hooks/useActiveThreadRef";
import { useForkThread } from "../hooks/useForkThread";
import { useSideChat, useSideChatBlockedReason } from "./chat/useSideChat";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { useActiveCopyReferenceTarget } from "../hooks/useActiveCopyReferenceTarget";
import {
  copyActiveReference,
  copyThreadReference,
  resolveActiveReferenceCopyTarget,
} from "../lib/copyThreadReference";
import {
  queueWorkspaceFocusFromPalette,
  restoreWorkspaceFocusFromPalette,
} from "../lib/workspaceFocus";
import { composerPromptLink, copyPromptLink } from "./promptLinks/copyPromptLink";
import { getClientSettings, useClientSettings, updateClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { readLocalApi } from "../localApi";
import { filesystemEnvironment, useFilesystemReadAccess } from "../state/filesystem";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { primaryServerKeybindingsAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentsWithScope,
} from "~/state/session";
import { sourceControlEnvironment } from "../state/sourceControl";
import { useAtomCommand } from "../state/use-atom-command";
import { errorDisplayMessage, thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { useScratchProject } from "../hooks/useScratchProject";
import { useWorkflowEnvironmentIds } from "./workflows/useWorkflowEnvironmentIds";
import { useStartTriage, useTriageEnvironmentId } from "../hooks/useStartTriage";
import { useNewProject } from "../hooks/useNewProject";
import { useSetEnvironmentPinned } from "../hooks/useEnvironmentPin";
import { useOrderWhileOpen } from "../hooks/useOrderWhileOpen";
import { reportProjectFailure, useProjectPin } from "../hooks/useProjectGroupUpdate";
import {
  readEnvironmentProviders,
  useEnvironmentProviders,
  readEnvironment,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { connectFleetComputer } from "../state/fleet";
import {
  useThreadHasSubagents,
  useProjects,
  useServerConfigs,
  useQuietThreadProjection,
  readVisibleThreadShells,
  useAnyEnvironmentHiding,
  useEnvironmentThreadRefs,
  useHiddenThreadKeys,
  waitForProject,
} from "../state/entities";
import { filterSearchableThreads } from "@supaterm/client-runtime/state/thread-search";
import {
  resolveThreadActionProjectRef,
  startNewThreadFromContext,
  threadHasStarted,
} from "../lib/chatThreadActions";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { visibleLinkedThreads } from "@supaterm/client-runtime/state/threads";
import {
  appendBrowsePathSegment,
  findProjectByPath,
  getBrowseDirectoryPath,
  hasTrailingPathSeparator,
  inferProjectTitleFromPath,
  isExplicitRelativeProjectPath,
  isFilesystemBrowseQuery,
  isScratchProject,
  hasUnrepresentableProjectPathWhitespace,
  isUnsupportedWindowsProjectPath,
  resolveFolderPickerInitialPath,
  resolveProjectPathForDispatch,
} from "@supaterm/client-runtime/state/projects";
import { resolvePastedPath } from "@supaterm/shared/path";
import { cycleThreadTerminal } from "../lib/cycleThreadTerminal";
import { getTerminalFocusOwner } from "../lib/terminalFocus";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { moveWrittenDraftToProject } from "../lib/newDraftWorkspace";
import {
  getCommandPaletteReturnFocus,
  useCommandPalettePopupMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import {
  ISSUES_PANEL_REF,
  PULL_REQUESTS_PANEL_REF,
  selectActiveRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../rightPanelStore";
import { getLatestThreadForProject, sortThreads } from "@supaterm/client-runtime/state/thread-sort";
import { effectiveSnoozed } from "@supaterm/client-runtime/state/thread-snooze";
import {
  cn,
  getLocalFileManagerName,
  isMacPlatform,
  isWindowsPlatform,
  newProjectId,
} from "../lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  applyWslEnvironmentConfiguration,
  parseWslUncPath,
  resolveProjectPickerTarget,
  resolveWslProjectSelection,
} from "../wslPaths";
import {
  resolveCommandPaletteProject,
  ADDON_ICON_CLASS,
  browseInputEndPaddingClass,
  buildBrowseGroups,
  buildRootGroups,
  buildLinkedThreadActionItems,
  buildCommandPaletteRows,
  enumerateCommandPaletteItems,
  findHighlightedCommandPaletteItem,
  type CommandPaletteActionItem,
  type CommandPaletteOpenIntent,
  type CommandPaletteProject,
  type CommandPaletteReturnContext,
  type CommandPaletteSubmenuItem,
  type CommandPaletteView,
  filterCommandPaletteGroups,
  buildNestedSearchItems,
  filterPinnedBrowseEntries,
  getCommandPaletteInputPlaceholder,
  getCommandPaletteMode,
  ITEM_ICON_CLASS,
  RECENT_THREAD_LIMIT,
  createCommandPaletteSearchState,
  type CommandPaletteGroup,
  resolveAddProjectEntry,
  type AddProjectCloneFlow,
  type AddProjectEnvironmentOption,
  buildPaletteRemoteSourceReadiness,
  errorMessage,
  getEnvironmentBrowsePlatform,
  remoteProjectInputPlaceholder,
  reduceCommandPaletteSearchState,
  type ChildSearchMode,
  type SearchOverlayMode,
} from "./CommandPalette.logic";
import { resolveEnvironmentOptionLabel } from "./BranchToolbar.logic";
import { CommandPaletteContent, type PendingInputSelection } from "./CommandPaletteContent";
import {
  selectCommandPaletteClientSettings,
  useEnvironmentLookups,
  useProjectLookups,
  useSortedProjectGroups,
} from "./CommandPaletteLookups";
import {
  buildNewThreadInProjectItems,
  NEW_THREAD_NO_PROJECT_VALUE,
  buildProjectSearchItems,
} from "./CommandPaletteProjectItems";
import {
  CommandPaletteSubmitButton,
  NewProjectPublishHostPicker,
  NewProjectSummary,
  RemoteRepositorySummary,
  remoteProjectSourceIcon,
  sourceControlHostIcon,
} from "./CommandPaletteAddProject";
import { THREAD_ACTION_SHORTCUTS } from "./threadActionMenu.logic";
import {
  CommandPaletteThreadQueryContext,
  useCommandPaletteThreadItems,
} from "./CommandPaletteThreadItems";
import { useCommandPaletteSettingsItems } from "./CommandPaletteSettingsItems";
import { useCommandPaletteThemeItems } from "./CommandPaletteThemeItems";
import {
  PORT_FORWARD_GROUP_PREFIX,
  useCommandPalettePortForwardItem,
} from "./CommandPalettePortForwardItems";
import {
  CommandPaletteVirtualizedResults,
  createPaletteHighlight,
  scrollCommandPaletteRowIntoView,
} from "./CommandPaletteResults";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { ProjectOfflineLabel } from "./ProjectOfflineLabel";
import { Checkbox } from "./ui/checkbox";
import { ProjectFilePicker } from "./files/ProjectFilePicker";
import { openLinkPullRequestDialog } from "./pullRequest/LinkPullRequestDialog";
import { canShareWithGuestAtom } from "./chat/guestShareAvailability";
import { openGuestShareDialog } from "./chat/guestShareDialogState";
import { ProjectContentSearchDialog } from "./search/ProjectContentSearchDialog";
import { CommandShortcut } from "./ui/command";
import { matchesKeybindingShortcut } from "@supaterm/shared/keybindings";
import {
  COPY_SHORTCUT,
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpIndexFromCommand,
} from "../keybindings";
import { CommandDialogPopup, CommandFooterAction } from "./ui/command";
import { Badge } from "./ui/badge";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { useComposerHandleContext } from "../composerHandleContext";
import { pickableProjectGroups } from "@supaterm/client-runtime/state/project-grouping";
import { projectHasReadyProvider } from "@supaterm/client-runtime/state/new-thread-project";
import {
  buildSidebarProjectPickerEntries,
  buildSidebarProjectSnapshots,
  hasSidebarEnvironmentFilter,
} from "../sidebarProjectGrouping";
import { orderItemsByPreferredIds, resolveScopedNewThreadProjectRef } from "./Sidebar.logic";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "~/components/issue/issueListPreferences";
import { IssueGlyph } from "~/components/issue/issuePresentation";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useChatPaneStore } from "../chatPanes/store";
import {
  canSplitFocusedPane,
  focusAdjacentPaneFromKeyboard,
  openThreadPickerBeside,
} from "../chatPanes/actions";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import {
  compareRecentThreads,
  threadSearchSortPreference,
  toggleThreadSearchSort,
  threadSearchSortLabel,
} from "@supaterm/client-runtime/state/thread-search";
import { isImeComposing } from "~/lib/imeComposition";
import { T, useGT, useMessages, msg, Var } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const EMPTY_BROWSE_ENTRIES: FilesystemBrowseResult["entries"] = [];
const ADD_PROJECT_ENTRY_GROUP = "add-project";
const NEW_THREAD_IN_GROUP = "projects";
const THREAD_ACTION_COMMANDS = new Set(Object.values(THREAD_ACTION_SHORTCUTS));
const latestDraftProjectOpen = new Map<DraftId, symbol>();

/** The submenu an open intent starts in; its groups resolve while rendering. */
function openIntentView(
  intent: CommandPaletteOpenIntent | null,
  resolve: MessageResolver,
): CommandPaletteView | null {
  switch (intent?.kind) {
    case "add-project":
      return {
        addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
        groups: [{ value: ADD_PROJECT_ENTRY_GROUP, label: "", items: [] }],
      };
    case "new-thread-in":
      return {
        addonIcon: <SquarePenIcon className={ADDON_ICON_CLASS} />,
        groups: [{ value: NEW_THREAD_IN_GROUP, label: resolve(msg("Projects")), items: [] }],
      };
    case "change-theme":
      return {
        addonIcon: <PaletteIcon className={ADDON_ICON_CLASS} />,
        groups: [{ value: "themes", label: resolve(msg("Change theme")), items: [] }],
      };
    case "search":
    case "change-workspace-folder":
    case "open-beside":
    case undefined:
      return null;
  }
}

function CommandPalettePopupMountMarker() {
  useCommandPalettePopupMount();
  return null;
}

export function CommandPaletteDialog(props: {
  readonly mode: SearchOverlayMode;
  readonly session: number;
  readonly openIntent: CommandPaletteOpenIntent | null;
  readonly setOpen: (open: boolean) => void;
  readonly openChildSearch: (mode: ChildSearchMode, context: CommandPaletteReturnContext) => void;
  readonly initialContext: CommandPaletteReturnContext | undefined;
  readonly submenuEscapeRef: RefObject<(() => boolean) | null>;
}) {
  const gt = useGT();
  const composerHandleRef = useComposerHandleContext();
  const onReturnFocus = useRef<(() => void) | null>(null);

  return (
    <CommandDialogPopup
      aria-label={
        props.mode === "files"
          ? gt`File picker`
          : props.mode === "content"
            ? gt`Search project contents`
            : props.mode === "threads"
              ? gt`Search threads`
              : gt`Command palette`
      }
      className={cn("overflow-hidden", props.mode === "content" && "h-105")}
      data-command-palette="true"
      data-palette-mode={props.mode}
      data-testid="command-palette"
      finalFocus={() => {
        if (onReturnFocus.current) {
          const focus = onReturnFocus.current;
          onReturnFocus.current = null;
          focus();
          return false;
        }
        if (restoreWorkspaceFocusFromPalette()) return false;
        const returnFocus = getCommandPaletteReturnFocus();
        if (returnFocus === false) return false;
        const composer = composerHandleRef?.current;
        // Behind the Settings modal the composer is inert and cannot take focus.
        if (!composer || document.querySelector("[data-app-modal]")) return returnFocus;
        composer.focusAtEnd();
        return false;
      }}
      onBackdropPointerDown={() => props.setOpen(false)}
    >
      <CommandPalettePopupMountMarker />
      {props.mode === "files" ? (
        <ProjectFilePicker setOpen={props.setOpen} />
      ) : props.mode === "content" ? (
        <ProjectContentSearchDialog onOpenChange={props.setOpen} />
      ) : (
        <OpenCommandPaletteDialog
          key={`${props.mode}-${props.session}`}
          threadsOnly={props.mode === "threads"}
          onReturnFocus={(focus) => {
            onReturnFocus.current = focus;
          }}
          openIntent={props.openIntent}
          setOpen={props.setOpen}
          openChildSearch={props.openChildSearch}
          initialContext={props.initialContext}
          submenuEscapeRef={props.submenuEscapeRef}
        />
      )}
    </CommandDialogPopup>
  );
}

function OpenCommandPaletteDialog(props: {
  readonly threadsOnly: boolean;
  readonly onReturnFocus: (focus: () => void) => void;
  readonly openIntent: CommandPaletteOpenIntent | null;
  readonly setOpen: (open: boolean) => void;
  readonly openChildSearch: (mode: ChildSearchMode, context: CommandPaletteReturnContext) => void;
  readonly initialContext: CommandPaletteReturnContext | undefined;
  readonly submenuEscapeRef: RefObject<(() => boolean) | null>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const router = useRouter();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const composerHandleRef = useComposerHandleContext();
  const { openChildSearch, setOpen, threadsOnly } = props;
  const { environments } = useEnvironments();
  const setEnvironmentPinned = useSetEnvironmentPinned();
  const [workspaceFolder] = useState(() =>
    props.openIntent?.kind === "change-workspace-folder" ? props.openIntent.target : null,
  );
  // Keyed by palette session: the intent and restored search only seed this
  // mount, and closing must not change what the closing palette shows.
  const [initialSearch] = useState(() => {
    if (props.initialContext) return props.initialContext;
    if (props.openIntent?.kind === "search") {
      return { query: props.openIntent.query, linkedThreadSearch: props.openIntent };
    }
    if (workspaceFolder !== null) {
      const owner = environments.find(
        (environment) => environment.environmentId === workspaceFolder.thread.environmentId,
      );
      const path = getAddProjectInitialQuery(owner?.serverConfig?.settings.addProjectBaseDirectory);
      return {
        query: isExplicitRelativeProjectPath(path) ? "~/" : path,
        linkedThreadSearch: null,
      };
    }
    return { query: "", linkedThreadSearch: null };
  });
  const linkedThreadSearch = initialSearch.linkedThreadSearch;
  // Rows were captured when the palette opened; drop any hidden since then.
  const hiddenKeys = useHiddenThreadKeys();
  const linkedEnvironmentId = linkedThreadSearch?.linkedThreads?.environmentId ?? null;
  const hidingAnywhere = useAnyEnvironmentHiding();
  const linkedThreadRefs = useEnvironmentThreadRefs(linkedEnvironmentId);
  const [searchState, dispatchSearch] = useReducer(reduceCommandPaletteSearchState, null, () => {
    const view = props.initialContext ? null : openIntentView(props.openIntent, messages);
    return view
      ? { query: "", views: [{ view, parentQuery: "" }] }
      : createCommandPaletteSearchState(initialSearch.query);
  });
  const { query, views: viewStack } = searchState;
  const setQuery = (query: string) => dispatchSearch({ type: "query", query });
  const lazyQuery = useDeferredValue(query);
  // Enter and numbered shortcuts apply the typed text at once, so they never run a row that older
  // text left on screen.
  const [enteredSearch, setEnteredSearch] = useState<typeof searchState | null>(null);
  const deferredQuery = enteredSearch === searchState ? query : lazyQuery;
  const isActionsOnly = !threadsOnly && deferredQuery.startsWith(">");
  const [highlight] = useState(createPaletteHighlight);
  const [hasSelectedText, setHasSelectedText] = useState(false);
  const [heldSearch, setHeldSearch] = useState<{
    query: string;
    phraseValues: ReadonlySet<string>;
  } | null>(null);
  const setHighlightedItemValue = (value: string | null) => highlight.setState({ value });
  function highlightItem(value: string | null): void {
    setHighlightedItemValue(value);
    if (value === "action:open-thread-pull-requests") preloadThreadPullRequestsPanel();
  }
  const resultListRef = useRef<LegendListRef | null>(null);
  // Entering or leaving browse mode remounts the input; carry the caret across it.
  const remountSelectionRef = useRef<PendingInputSelection | null>(null);
  const clientSettings = useClientSettings(selectCommandPaletteClientSettings);
  const moveWorkspace = useAtomCommand(projectEnvironment.moveThreadWorkspace, {
    reportFailure: false,
  });
  const [workspaceFolderPending, setWorkspaceFolderPending] = useState(false);
  const [workspaceFolderError, setWorkspaceFolderError] = useState<string | null>(null);
  const workspaceFolderSubmitting = useRef(false);
  const createProject = useAtomCommand(projectEnvironment.create, {
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project unarchive",
  });
  const { scratchEnvironmentId, scratchWorkspaceRootFor, startScratchThread } = useScratchProject();
  const startTriage = useStartTriage();
  const triageEnvironmentId = useTriageEnvironmentId();
  const lookupRepository = useAtomQueryRunner(sourceControlEnvironment.repository, {
    reportFailure: false,
  });
  const loadBrowsePath = useAtomQueryRunner(filesystemEnvironment.browse, {
    reportFailure: false,
    reportDefect: false,
  });
  const startProjectClone = useAtomCommand(sourceControlEnvironment.startProjectClone, {
    reportFailure: false,
  });
  const stopThreadSession = useAtomCommand(threadEnvironment.stopSession, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const desktopLocalBootstraps = useDesktopLocalBootstraps();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [openBesideEdge] = useState(() =>
    props.openIntent?.kind === "open-beside" ? props.openIntent.edge : null,
  );
  const [splitFits] = useState(() => ({
    right: canSplitFocusedPane("right"),
    bottom: canSplitFocusedPane("bottom"),
  }));
  const settingsSearchItems = useCommandPaletteSettingsItems(
    !threadsOnly && openBesideEdge === null && deferredQuery.trim().length > 0,
  );
  const { activeDraftThread, activeThread, defaultProjectRef, handleNewThread } =
    useHandleNewThread();
  const activeThreadRef = useActiveThreadRef(activeThread);
  const activeThreadProjection = useQuietThreadProjection(activeThreadRef);
  const isRewinding = useComposerDraftStore(
    (store) =>
      activeThreadRef !== null && store.rewindingThreadKeys.has(scopedThreadKey(activeThreadRef)),
  );
  const { onForkFromRun, disabled: forkDisabled } = useForkThread(activeThread, isRewinding);
  const forkSource =
    activeThreadProjection === null
      ? null
      : resolveThreadForkSource(activeThreadProjection.projection);
  const paletteRouteTarget = useThreadRouteTarget();
  const toggleVoiceInput = useStableCallback(() => composerHandleRef?.current?.toggleVoiceInput());
  const paneSplit = useChatPaneStore((state) => (state.layout?.cells.length ?? 1) > 1);
  const projects = useProjects();
  const issuesPanelEnvironmentId =
    environments.find((environment) => environment.serverConfig?.environment.capabilities.issues)
      ?.environmentId ?? null;
  const referencePanelRef =
    pathname === "/pull-requests"
      ? environments.some((environment) => environment.serverConfig != null)
        ? PULL_REQUESTS_PANEL_REF
        : null
      : pathname === "/issues"
        ? issuesPanelEnvironmentId !== null
          ? ISSUES_PANEL_REF
          : null
        : activeThread
          ? scopeThreadRef(activeThread.environmentId, activeThread.id)
          : paletteRouteTarget?.kind === "draft" && activeDraftThread?.threadId
            ? scopeThreadRef(activeDraftThread.environmentId, activeDraftThread.threadId)
            : null;
  const activeCopyThreadOrDraft =
    activeThread ?? (paletteRouteTarget?.kind === "draft" ? activeDraftThread : null);
  const activeCopyProject = activeCopyThreadOrDraft
    ? projects.find(
        (project) =>
          project.environmentId === activeCopyThreadOrDraft.environmentId &&
          project.id === activeCopyThreadOrDraft.projectId,
      )
    : undefined;
  const workflowsReachable = useWorkflowEnvironmentIds().length > 0;
  const serverConfigs = useServerConfigs();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const localSort = useClientSettings((settings) => settings.localThreadSearchSort);
  const searchSort = threadSearchSortPreference(localSort, serverConfigs, writable);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  function toggleSort() {
    const threadSearchSort = toggleThreadSearchSort(searchSort, Date.now());
    void updateClientSettings({ localThreadSearchSort: threadSearchSort });
    for (const { environmentId, connection } of environments) {
      if (connection.phase === "connected" && writable.has(environmentId)) {
        void updateSettings({ environmentId, input: { patch: { threadSearchSort } } });
      }
    }
    setHeldSearch(null);
    highlightItem(null);
    resultListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }
  const activeThreadServerConfig = serverConfigs.get(
    activeThread?.environmentId ?? ("" as EnvironmentId),
  );
  const canShareActiveThreadWithGuest = useAtomValue(
    canShareWithGuestAtom(activeThread?.environmentId ?? ("" as EnvironmentId)),
  );
  const sideChatBlockedReason = useSideChatBlockedReason({
    environmentId: activeThread?.environmentId ?? null,
    thread: activeThread ?? null,
  });
  const sideChat = useSideChat({
    parent: sideChatBlockedReason === null ? (activeThread ?? null) : null,
    readSettings: () => ({
      runtimeMode:
        (activeThreadRef &&
          useComposerDraftStore.getState().getComposerDraft(activeThreadRef)?.runtimeMode) ??
        undefined,
      modelSelection: composerHandleRef?.current?.getSendContext().selectedModelSelection,
    }),
    onError: (message) =>
      toastManager.add({
        type: "error",
        title: gt`Could not start a side chat`,
        description: message,
      }),
  });
  const activeThreadReferenceCopyTarget = useActiveCopyReferenceTarget({
    panelRef: referencePanelRef,
    fallbackEnvironmentId: pathname === "/issues" ? issuesPanelEnvironmentId : null,
    workspaceRoot:
      activeCopyThreadOrDraft?.worktreePath ?? activeCopyProject?.workspaceRoot ?? null,
    thread:
      pathname === "/pull-requests" || pathname === "/issues" || !activeThread
        ? null
        : {
            threadRef: scopeThreadRef(activeThread.environmentId, activeThread.id),
            title: activeThread.title,
            pullRequests: activeThread.pullRequests,
            linkedPullRequestUrl:
              activeThread.linkedPullRequest?.url ?? activeThread.branchPullRequest?.url ?? null,
          },
  });
  const copyActiveThreadReference = async () => {
    if (activeThreadReferenceCopyTarget === null) return;
    await copyActiveReference(activeThreadReferenceCopyTarget, { notifySuccess: true });
  };
  // The thread menu's Copy link, kept findable when the context-sensitive row copies something else.
  const activeThreadLinkCopyTarget = activeThread
    ? resolveActiveReferenceCopyTarget(
        {
          activeSurface: null,
          thread: {
            threadRef: scopeThreadRef(activeThread.environmentId, activeThread.id),
            title: activeThread.title,
          },
        },
        messages,
      )
    : null;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const activeThreadHasSubagents = useThreadHasSubagents(
    activeThread ? scopeThreadRef(activeThread.environmentId, activeThread.id) : null,
  );
  const { changeThemeItem, changeAppearanceItem, themeEditorItem } = useCommandPaletteThemeItems();
  const portForwardItem = useCommandPalettePortForwardItem({
    activeThread: activeThread ?? null,
    query: deferredQuery,
  });
  const currentView = viewStack.at(-1)?.view ?? null;
  const threadSearchQuery = currentView === null && !isActionsOnly ? deferredQuery : "";
  if (heldSearch !== null && heldSearch.query !== threadSearchQuery) setHeldSearch(null);
  const [browseGeneration, setBrowseGeneration] = useState(0);
  const [browseNavigation] = useState(createBrowseNavigationCoordinator);
  // Back and submenu moves stay local, so the palette store alone cannot tell a view was left.
  const viewGeneration = useRef(0);
  const [pendingBrowseItemValue, setPendingBrowseItemValue] = useState<string | null>(null);
  const [addProjectEnvironmentId, setAddProjectEnvironmentId] = useState<EnvironmentId | null>(
    null,
  );
  const [isPickingProjectFolder, setIsPickingProjectFolder] = useState(false);
  const [addProjectCloneFlow, setAddProjectCloneFlow] = useState<AddProjectCloneFlow | null>(null);
  const [newProjectFlow, setNewProjectFlow] = useState<{
    readonly environmentId: EnvironmentId;
    readonly sourcesEnvironmentId: EnvironmentId | null;
  } | null>(null);
  const [newProjectPublishes, setNewProjectPublishes] = useState(false);
  const [newProjectPublishKind, setNewProjectPublishKind] =
    useState<SourceControlProviderKind | null>(null);
  const [isCreatingNewProject, setIsCreatingNewProject] = useState(false);
  // State lags a render behind, so a repeated Enter could start a second create.
  const newProjectSubmittingRef = useRef(false);
  // "Add project" from a draft's project picker picks the new project for that draft.
  const [addProjectDraftId] = useState(() =>
    props.openIntent?.kind === "add-project" ? (props.openIntent.draftId ?? null) : null,
  );
  const captureProjectOpen = (isCurrentView: () => boolean = () => true) => {
    const draftId = addProjectDraftId;
    const request = Symbol();
    if (draftId !== null) latestDraftProjectOpen.set(draftId, request);
    let draftProjectChanged = false;
    const assignment =
      draftId === null ? null : useComposerDraftStore.getState().getDraftSession(draftId);
    // A draft can move away and back before this project is ready.
    const unsubscribe =
      draftId === null
        ? undefined
        : useComposerDraftStore.subscribe((state) => {
            const draft = state.getDraftSession(draftId);
            draftProjectChanged ||=
              draft?.environmentId !== assignment?.environmentId ||
              draft?.projectId !== assignment?.projectId;
          });
    return {
      pathname: router.latestLocation.pathname,
      isCurrent: () =>
        isCurrentView() &&
        !draftProjectChanged &&
        (draftId === null || latestDraftProjectOpen.get(draftId) === request),
      [Symbol.dispose]: () => {
        unsubscribe?.();
        if (draftId !== null && latestDraftProjectOpen.get(draftId) === request) {
          latestDraftProjectOpen.delete(draftId);
        }
      },
    };
  };
  const moveDraftToAddedProject = async (
    project: EnvironmentProject,
    pathnameAtSubmit: string,
    isCurrent?: () => boolean,
  ): Promise<boolean> => {
    if (addProjectDraftId === null) return false;
    const moved = await moveWrittenDraftToProject({
      draftId: addProjectDraftId,
      project,
      ...(isCurrent ? { isWanted: isCurrent } : {}),
      logicalProjectKey: deriveLogicalProjectKeyFromSettings(
        project,
        selectProjectGroupingSettings(getClientSettings()),
      ),
      serverConfig: environments.find(
        (environment) => environment.environmentId === project.environmentId,
      )?.serverConfig,
    });
    if (!moved) return false;
    if (router.latestLocation.pathname === pathnameAtSubmit) {
      await navigate({ to: "/draft/$draftId", params: { draftId: addProjectDraftId } });
    }
    return true;
  };
  const openProjectNewThread = (projectRef: ScopedProjectRef) => {
    const group =
      addProjectDraftId === null
        ? undefined
        : useComposerDraftStore.getState().getDraftSession(addProjectDraftId)?.group;
    return group ? handleNewThread(projectRef, { group }) : handleNewThread(projectRef);
  };
  const openSyncedProject = async (
    projectRef: ScopedProjectRef,
    project: EnvironmentProject | null,
    projectOpen: ReturnType<typeof captureProjectOpen>,
  ): Promise<void> => {
    if (!projectOpen.isCurrent()) return;
    if (
      project !== null &&
      (await moveDraftToAddedProject(project, projectOpen.pathname, projectOpen.isCurrent))
    ) {
      return;
    }
    if (projectOpen.isCurrent() && router.latestLocation.pathname === projectOpen.pathname) {
      await openProjectNewThread(projectRef);
    }
  };
  const openAddedProject = async (
    projectRef: ScopedProjectRef,
    created: Project,
    projectOpen: ReturnType<typeof captureProjectOpen>,
  ): Promise<void> => {
    // Project defaults read the synced record, but a lagging shell must not strand the draft.
    const project =
      addProjectDraftId === null
        ? null
        : ((await waitForProject(projectRef, 3_000).catch(() => null)) ?? {
            ...created,
            environmentId: projectRef.environmentId,
          });
    await openSyncedProject(projectRef, project, projectOpen);
  };
  const createNewProject = useNewProject();
  const cloneLookupGeneration = useRef(0);
  const [isRemoteProjectLookingUp, setIsRemoteProjectLookingUp] = useState(false);
  const [isRemoteProjectCloning, setIsRemoteProjectCloning] = useState(false);
  const { environmentLabelById, projectEnvironmentLocationById } = useEnvironmentLookups();
  const projectGroups = useSortedProjectGroups(environmentLabelById);
  const newThreadEnvironmentScope = useNewThreadEnvironmentScope();
  const hasEnvironmentFilter = hasSidebarEnvironmentFilter(newThreadEnvironmentScope);
  const viewed = activeThread ?? activeDraftThread;
  const viewedProjectRef = viewed ? scopeProjectRef(viewed.environmentId, viewed.projectId) : null;
  const contextualProjectRef = resolveThreadActionProjectRef({
    activeDraftThread,
    activeThread: activeThread ?? undefined,
    defaultProjectRef,
    handleNewThread,
  });
  const providersByEnvironment = useEnvironmentProviders();
  const connectedEnvironmentIds = new Set(
    environments.flatMap(({ connection, environmentId }) =>
      connection.phase === "connected" ? [environmentId] : [],
    ),
  );
  const hasReadyProvider = ({ environmentId, id }: EnvironmentProject) => {
    const providers = providersByEnvironment.get(environmentId);
    return projectHasReadyProvider(
      connectedEnvironmentIds.has(environmentId) &&
        readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
      providers && { ...serverConfigs.get(environmentId), providers },
      id,
    );
  };
  const projectPickerEntries = buildSidebarProjectPickerEntries({
    groups: pickableProjectGroups(projectGroups),
    preferredProjectRef: contextualProjectRef,
    hasReadyProvider,
  });
  const newThreadPickerEntries = hasEnvironmentFilter
    ? buildSidebarProjectPickerEntries({
        groups: pickableProjectGroups(
          orderItemsByPreferredIds({
            items: buildSidebarProjectSnapshots(
              {
                projects,
                settings: clientSettings,
                excludedEnvironmentIds: newThreadEnvironmentScope.excludedEnvironmentIds,
                groupScratchProjects: true,
                primaryEnvironmentId,
                resolveEnvironmentLabel: (id) => environmentLabelById.get(id) ?? null,
              },
              messages,
            ),
            preferredIds: projectGroups.map((group) => group.projectKey),
            getId: (group) => group.projectKey,
          }),
        ),
        preferredProjectRef: viewedProjectRef,
        environmentScope: newThreadEnvironmentScope,
        hasReadyProvider,
      })
    : projectPickerEntries;
  const scopedNewThreadProjectRef = hasEnvironmentFilter
    ? resolveScopedNewThreadProjectRef(newThreadPickerEntries)
    : null;
  const pickerProjects = projectPickerEntries.map(({ group, targetProject }) => ({
    ...targetProject,
    displayName: group.displayName,
  }));
  const projectGroupByTargetKey = new Map(
    projectPickerEntries.map(({ group, targetProject }) => [
      `${targetProject.environmentId}:${targetProject.id}`,
      group,
    ]),
  );
  const newThreadGroupByTargetKey = hasEnvironmentFilter
    ? new Map(
        newThreadPickerEntries.map(({ group, targetProject }) => [
          `${targetProject.environmentId}:${targetProject.id}`,
          group,
        ]),
      )
    : projectGroupByTargetKey;
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  // A row's target record can change when another machine's copy loads, so the kept
  // order follows the project group instead.
  const rowOrderKey =
    (prefix: string, groups = projectGroupByTargetKey) =>
    (item: CommandPaletteActionItem) =>
      groups.get(item.value.slice(prefix.length + 1))?.projectKey ?? item.value;
  const projectPin = (project: CommandPaletteProject, groups = projectGroupByTargetKey) => {
    const group = groups.get(`${project.environmentId}:${project.id}`);
    return group && canPinProjectGroup(group)
      ? {
          name: group.displayName,
          pinned: group.pinned,
          toggle: () => toggleProjectGroupPin(group),
        }
      : null;
  };

  const compareAddProjectEnvironmentBaseOrder = (
    left: AddProjectEnvironmentOption,
    right: AddProjectEnvironmentOption,
  ) => {
    if (left.isPrimary !== right.isPrimary) {
      return left.isPrimary ? -1 : 1;
    }
    return (
      left.label.localeCompare(right.label) ||
      String(left.environmentId).localeCompare(String(right.environmentId))
    );
  };
  const addProjectEnvironmentOptions = (() => {
    const options = environments
      .filter(
        (environment) =>
          canCreateProjectInEnvironment(environment.connection.phase) ||
          turnsOnWhenOpened(environment.entry),
      )
      .map((environment): AddProjectEnvironmentOption => {
        const isPrimary = environment.entry.target._tag === "PrimaryConnectionTarget";
        return {
          environmentId: environment.environmentId,
          label: resolveEnvironmentOptionLabel(
            {
              isPrimary,
              environmentId: environment.environmentId,
              runtimeLabel: environment.label,
            },
            messages,
          ),
          isPrimary,
          pinned: environment.pinned,
          machine: resolveEnvironmentMachineKind(environment.serverConfig),
          isConnected: canCreateProjectInEnvironment(environment.connection.phase),
          turnsOn: turnsOnWhenOpened(environment.entry),
          status: turnsOnWhenOpened(environment.entry)
            ? gt`Ready to turn on`
            : connectionStatusText(environment.connection, messages),
        };
      });

    options.sort((left, right) => {
      const leftPinned = left.pinned === true;
      const rightPinned = right.pinned === true;
      if (leftPinned !== rightPinned) {
        return leftPinned ? -1 : 1;
      }
      return compareAddProjectEnvironmentBaseOrder(left, right);
    });

    return options;
  })();
  const defaultAddProjectEnvironmentId =
    addProjectEnvironmentOptions
      .filter((option) => option.isConnected)
      .toSorted(compareAddProjectEnvironmentBaseOrder)[0]?.environmentId ?? null;
  const wslAddProjectEnvironmentOption =
    addProjectEnvironmentOptions
      .filter((option) => {
        if (!option.isConnected) {
          return false;
        }
        const environment = environments.find(
          (candidate) => candidate.environmentId === option.environmentId,
        );
        return environment
          ? desktopLocalBackendId(environment.entry.target)?.startsWith("wsl:") === true
          : false;
      })
      .toSorted(compareAddProjectEnvironmentBaseOrder)[0] ?? null;
  const browseEnvironmentId =
    workspaceFolder?.thread.environmentId ??
    addProjectEnvironmentId ??
    defaultAddProjectEnvironmentId;
  const canCreateProject = useEnvironmentScope(browseEnvironmentId, AuthOrchestrationOperateScope);
  const browseEnvironment =
    environments.find((environment) => environment.environmentId === browseEnvironmentId) ?? null;
  const browseEnvironmentIsDesktopLocal =
    browseEnvironment !== null && isDesktopLocalConnectionTarget(browseEnvironment.entry.target);
  // Map the browsed desktop-local env to its desktop pool instance id (e.g.
  // "wsl:ubuntu"). The catalog environmentId is descriptor-derived and won't
  // route on the desktop side; pickFolder only recognizes the pool id, which
  // the bootstrap list exposes.
  const browseDesktopInstanceId = (() => {
    if (!browseEnvironmentIsDesktopLocal || browseEnvironment === null) {
      return null;
    }
    const displayUrl = browseEnvironment.displayUrl;
    if (displayUrl === null) {
      return null;
    }
    return (
      desktopLocalBootstraps.find((bootstrap) => bootstrap.httpBaseUrl === displayUrl)?.id ?? null
    );
  })();
  const sourceControlDiscovery = useEnvironmentQuery(
    browseEnvironmentId === null
      ? null
      : sourceControlEnvironment.discovery({
          environmentId: browseEnvironmentId,
          input: {},
        }),
  );
  const browseEnvironmentPlatform = getEnvironmentBrowsePlatform(
    browseEnvironment?.serverConfig?.environment.platform.os,
  );
  const isRemoteProjectCloneFlow = addProjectCloneFlow !== null;
  const isRemoteProjectRepositoryStep = addProjectCloneFlow?.step === "repository";
  const isCloneStarting = addProjectCloneFlow?.step === "confirm" && isRemoteProjectCloning;
  const pinnedCloneDirectoryName =
    addProjectCloneFlow?.step === "confirm"
      ? getCloneDirectoryLeafName(
          addProjectCloneFlow.remoteUrl,
          environments.find(
            (candidate) => candidate.environmentId === addProjectCloneFlow.environmentId,
          )?.serverConfig?.settings.ghqCloneLayout === true,
          addProjectCloneFlow.repository?.nameWithOwner ?? addProjectCloneFlow.remoteUrl,
        )
      : "";
  const canBrowsePaths =
    !threadsOnly &&
    browseEnvironmentId !== null &&
    !isRemoteProjectRepositoryStep &&
    newProjectFlow === null;
  const browsePath = getFilesystemBrowsePath(query, browseEnvironmentPlatform, canBrowsePaths);
  const isBrowsing = browsePath.isBrowsing;
  const browseDirectoryPath = browsePath.directoryPath;
  const paletteMode = getCommandPaletteMode({ currentView, isBrowsing });
  const getAddProjectInitialQueryForEnvironment = (environmentId: EnvironmentId | null): string => {
    const environment = environments.find((candidate) => candidate.environmentId === environmentId);
    return getAddProjectInitialQuery(environment?.serverConfig?.settings.addProjectBaseDirectory);
  };

  const { projectByKey } = useProjectLookups();

  const activeThreadKey = activeThread
    ? scopedThreadKey(scopeThreadRef(activeThread.environmentId, activeThread.id))
    : null;
  const previewPanelThreadRef = activeThread
    ? scopeThreadRef(activeThread.environmentId, activeThread.id)
    : activeDraftThread
      ? scopeThreadRef(activeDraftThread.environmentId, activeDraftThread.threadId)
      : null;
  const activePanel = useRightPanelStore((state) =>
    selectActiveRightPanel(state.byThreadKey, previewPanelThreadRef),
  );
  const drawerCanCycle = useTerminalUiStateStore((state) => {
    const drawer = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, activeThreadRef);
    return drawer.terminalOpen && drawer.terminalIds.length > 1;
  });
  const panelCanCycle = useRightPanelStore((state) => {
    const panel = selectThreadRightPanelState(state.byThreadKey, activeThreadRef);
    return (
      panel.isOpen &&
      panel.surfaces.some(
        (surface) => surface.id === panel.activeSurfaceId && surface.kind === "terminal",
      ) &&
      panel.surfaces.reduce(
        (count, surface) => count + (surface.kind === "terminal" ? surface.terminalIds.length : 0),
        0,
      ) > 1
    );
  });
  const supportsThreadFind =
    environments.find((environment) => environment.environmentId === activeThread?.environmentId)
      ?.serverConfig?.threadFind === true;
  const currentProjectEnvironmentId =
    activeThread?.environmentId ?? activeDraftThread?.environmentId ?? null;
  const currentProjectId = activeThread?.projectId ?? activeDraftThread?.projectId ?? null;
  const scratchTargetEnvironmentId = scratchEnvironmentId(
    currentProjectEnvironmentId,
    newThreadEnvironmentScope,
  );
  const currentProject = resolveCommandPaletteProject(
    projectByKey,
    currentProjectEnvironmentId,
    currentProjectId,
  );
  const currentProjectCwd = currentProject?.workspaceRoot ?? null;
  const { threadActions } = useThreadActionMenu({
    threadRef: activeThreadRef,
    onStartRename: requestThreadRename,
    canShareWithGuest: false,
  });
  const currentProjectCwdForBrowse =
    workspaceFolder === null &&
    browseEnvironmentId &&
    currentProjectEnvironmentId === browseEnvironmentId
      ? currentProjectCwd
      : null;
  const getBrowseCwdForEnvironment = (environmentId: EnvironmentId | null): string | null =>
    environmentId && currentProjectEnvironmentId === environmentId ? currentProjectCwd : null;
  const relativePathNeedsActiveProject =
    isExplicitRelativeProjectPath(query.trim()) && currentProjectCwdForBrowse === null;
  const browseAccess = useFilesystemReadAccess(browseEnvironmentId, messages);
  const hasBrowseTarget =
    isBrowsing &&
    browsePath.directoryPath.length > 0 &&
    browseEnvironmentId !== null &&
    !relativePathNeedsActiveProject;
  const browseQuery = useEnvironmentQuery(
    browseAccess.canReadFiles && hasBrowseTarget
      ? filesystemEnvironment.browse({
          environmentId: browseEnvironmentId,
          input: {
            partialPath: browsePath.directoryPath,
            ...(currentProjectCwdForBrowse ? { cwd: currentProjectCwdForBrowse } : {}),
          },
        })
      : null,
  );
  const browseResult = browseQuery.data;
  const isBrowsePending = hasBrowseTarget && (browseAccess.isPending || browseQuery.isPending);
  const browseAccessError =
    hasBrowseTarget && !browseAccess.isPending && !browseAccess.canReadFiles
      ? (browseAccess.error ?? gt`This connection cannot browse host folders.`)
      : null;
  const browseEntries = browseResult?.entries ?? EMPTY_BROWSE_ENTRIES;
  const { visibleEntries: visibleBrowseEntries, exactEntry: exactBrowseEntry } =
    pinnedCloneDirectoryName
      ? filterPinnedBrowseEntries({
          browseEntries,
          filterQuery: browsePath.filterQuery,
          pinnedDirectoryName: pinnedCloneDirectoryName,
          caseSensitive: !isWindowsPlatform(browseEnvironmentPlatform),
        })
      : filterFilesystemBrowseEntries(browseEntries, browsePath.filterQuery);

  const prefetchBrowsePath = async (
    partialPath: string,
    environmentId: EnvironmentId | null = browseEnvironmentId,
    cwd: string | null = currentProjectCwdForBrowse,
  ): Promise<void> => {
    if (!environmentId) {
      return;
    }
    const environment = environments.find((candidate) => candidate.environmentId === environmentId);
    if (
      !readEnvironmentScope(environmentId, AuthFilesystemReadScope) ||
      !canPreloadBrowsePath(environment?.connection.phase)
    ) {
      return;
    }

    await loadBrowsePath({
      environmentId,
      input: {
        partialPath,
        ...(cwd ? { cwd } : {}),
      },
    });
  };

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- invalidates the browse navigation coordinator and in-flight clone lookups when the palette session unmounts
  useEffect(
    () => () => {
      browseNavigation.invalidate();
      // A replaced or closed session must not report its in-flight lookup or clone start.
      cloneLookupGeneration.current += 1;
    },
    [browseNavigation],
  );

  const openProjectFromSearch = async (project: (typeof projects)[number]) => {
    const group = projectGroupByTargetKey.get(`${project.environmentId}:${project.id}`);
    const groupedProjectKeys = group
      ? new Set(
          group.memberProjectRefs.map(
            (projectRef) => `${projectRef.environmentId}:${projectRef.projectId}`,
          ),
        )
      : null;
    const now = new Date().toISOString();
    // Exclude subagents, delegated tasks, side chats, and departed copies so opening a project lands on a top-level thread.
    const openableThreads = filterSearchableThreads(readVisibleThreadShells()).filter(
      (thread) => thread.doneOverride !== "done" && !effectiveSnoozed(thread, { now }),
    );
    const latestThread = groupedProjectKeys
      ? (sortThreads(
          openableThreads.filter(
            (thread) =>
              thread.archivedAt === null &&
              groupedProjectKeys.has(`${thread.environmentId}:${thread.projectId}`),
          ),
          clientSettings.sidebarThreadSortOrder,
        )[0] ?? null)
      : getLatestThreadForProject(
          openableThreads.filter((thread) => thread.environmentId === project.environmentId),
          project.id,
          clientSettings.sidebarThreadSortOrder,
        );
    if (latestThread) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(latestThread.environmentId, latestThread.id)),
      });
      return;
    }

    await handleNewThread(scopeProjectRef(project.environmentId, project.id));
  };

  // Pinning from a row keeps rows in place while the palette is open.
  const projectSearchItems = useOrderWhileOpen(
    buildProjectSearchItems({
      projects: pickerProjects,
      projectGroupByTargetKey,
      locationByEnvironmentId: projectEnvironmentLocationById,
      runProject: openProjectFromSearch,
      pin: projectPin,
    }),
    rowOrderKey("project"),
    true,
  );

  const openingOrderThreadItems = useOrderWhileOpen(
    (() => {
      const currentEntry =
        currentProjectId === null
          ? undefined
          : newThreadPickerEntries.find((entry) => entry.isPreferred);
      return buildNewThreadInProjectItems({
        entries: newThreadPickerEntries,
        searchScope: "group",
        isScratch: (project) =>
          isScratchProject(project, scratchWorkspaceRootFor(project.environmentId)),
        currentProjectKey: currentEntry
          ? `${currentEntry.targetProject.environmentId}:${currentEntry.targetProject.id}`
          : null,
        projectGroupByTargetKey: newThreadGroupByTargetKey,
        locationByEnvironmentId: projectEnvironmentLocationById,
        pin: (project) => projectPin(project, newThreadGroupByTargetKey),
        runProject: async (project) => {
          await handleNewThread(scopeProjectRef(project.environmentId, project.id));
        },
        noProject:
          scratchTargetEnvironmentId === null
            ? null
            : {
                title: gt`No project`,
                shortcutCommand: "chat.newWithoutProject",
                run: () => startScratchThread(scratchTargetEnvironmentId),
              },
      });
    })(),
    rowOrderKey("new-thread-in", newThreadGroupByTargetKey),
    true,
  );
  // Root search suggestions copy these numbers; the picker renumbers its shown rows below.
  const projectJumpItems = new Map(
    enumerateCommandPaletteItems(
      openingOrderThreadItems.filter((item) => item.value !== NEW_THREAD_NO_PROJECT_VALUE),
    ).map((item) => [item.value, item] as const),
  );
  const projectThreadItems = openingOrderThreadItems.map(
    (item) => projectJumpItems.get(item.value) ?? item,
  );

  const {
    threadItems: allThreadItems,
    sidebarGroups,
    threadMessageItems,
    leadingMessageValue,
    now: searchNow,
    holdSearchOrder,
    isSearchPending: isThreadSearchPending,
    isSearchFailed: isThreadSearchFailed,
  } = useCommandPaletteThreadItems({
    activeThread: activeThread ?? null,
    threadSearchQuery,
    titlesOnly: threadsOnly,
    newestFirst: searchSort.newestFirst,
    hasInteractedWithResults: heldSearch?.query === threadSearchQuery,
  });
  const recentThreadItems =
    sidebarGroups !== null || (threadsOnly && deferredQuery.trim())
      ? []
      : allThreadItems
          .toSorted(compareRecentThreads)
          .slice(0, threadsOnly ? undefined : RECENT_THREAD_LIMIT)
          .filter((item) => threadsOnly || !item.secondary);

  const pushPaletteView = useStableCallback((view: CommandPaletteView): void => {
    viewGeneration.current += 1;
    browseNavigation.invalidate();
    setPendingBrowseItemValue(null);
    dispatchSearch({ type: "push", view });
    setHighlightedItemValue(null);
  });

  const popView = useStableCallback((): void => {
    viewGeneration.current += 1;
    browseNavigation.invalidate();
    setPendingBrowseItemValue(null);
    cloneLookupGeneration.current += 1;
    setIsRemoteProjectLookingUp(false);
    setAddProjectCloneFlow(null);
    setNewProjectFlow(null);
    if (viewStack.length <= 1) {
      setAddProjectEnvironmentId(null);
    } else if (newProjectFlow?.sourcesEnvironmentId) {
      setAddProjectEnvironmentId(newProjectFlow.sourcesEnvironmentId);
    }
    dispatchSearch({ type: "back" });
    setHighlightedItemValue(null);
  });

  function handleQueryChange(nextQuery: string, source: EventTarget | null): void {
    browseNavigation.invalidate();
    setPendingBrowseItemValue(null);
    if (isRemoteProjectRepositoryStep && nextQuery !== query) {
      cloneLookupGeneration.current += 1;
      setIsRemoteProjectLookingUp(false);
    }
    const resolvedQuery = canBrowsePaths ? resolvePastedPath(query, nextQuery) : nextQuery;
    // A rewritten paste has no matching offsets, so its caret lands at the end.
    if (
      source instanceof HTMLInputElement &&
      resolvedQuery === nextQuery &&
      (canBrowsePaths && isFilesystemBrowseQuery(resolvedQuery, browseEnvironmentPlatform)) !==
        isBrowsing
    ) {
      remountSelectionRef.current = {
        value: resolvedQuery,
        start: source.selectionStart,
        end: source.selectionEnd,
        direction: source.selectionDirection,
      };
    }
    setQuery(resolvedQuery);
    if (nextQuery === "" && currentView?.initialQuery) {
      popView();
    }
  }

  const runBrowseNavigation = async (
    pendingItemValue: string | null,
    load: () => Promise<void>,
    commit: () => void,
  ): Promise<void> => {
    setPendingBrowseItemValue(pendingItemValue);
    await browseNavigation.run(load, () => {
      setPendingBrowseItemValue(null);
      commit();
    });
  };

  const startAddProjectBrowse = async (
    environmentId: EnvironmentId,
    pendingItemValue: string,
  ): Promise<void> => {
    const initialQuery = getAddProjectInitialQueryForEnvironment(environmentId);
    const initialBrowsePath = getBrowseDirectoryPath(initialQuery);
    const browseCwd = getBrowseCwdForEnvironment(environmentId);
    const view: CommandPaletteView = {
      addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
      groups: [],
      initialQuery,
    };

    await runBrowseNavigation(
      pendingItemValue,
      () =>
        initialBrowsePath.length > 0
          ? prefetchBrowsePath(initialBrowsePath, environmentId, browseCwd)
          : Promise.resolve(),
      () => {
        setAddProjectEnvironmentId(environmentId);
        setAddProjectCloneFlow(null);
        pushPaletteView(view);
      },
    );
  };

  const startAddProjectClone = (
    environmentId: EnvironmentId,
    source: AddProjectRemoteSource,
  ): void => {
    setAddProjectEnvironmentId(environmentId);
    setAddProjectCloneFlow({ step: "repository", environmentId, source });
    pushPaletteView({
      addonIcon: remoteProjectSourceIcon(source, ADDON_ICON_CLASS),
      groups: [],
      initialQuery: "",
    });
  };

  const newProjectsRootFor = (environmentId: EnvironmentId | null): string | null => {
    const config = environments.find(
      (environment) => environment.environmentId === environmentId,
    )?.serverConfig;
    return config?.newProjectDestination ?? config?.newProjectsRoot ?? null;
  };

  const startNewProject = (
    environmentId: EnvironmentId,
    sourcesEnvironmentId: EnvironmentId | null,
  ): void => {
    setAddProjectEnvironmentId(environmentId);
    setAddProjectCloneFlow(null);
    setNewProjectFlow({ environmentId, sourcesEnvironmentId });
    setNewProjectPublishes(false);
    setNewProjectPublishKind(null);
    pushPaletteView({
      addonIcon: <FolderGitIcon className={ADDON_ICON_CLASS} />,
      groups: [],
    });
  };

  const openSourceControlSettings = () => {
    setOpen(false);
    void navigate({ to: "/settings/source-control" });
  };

  const buildAddProjectSourceGroups = (
    environmentId: EnvironmentId,
    readinessBySource: AddProjectRemoteSourceReadiness,
  ): CommandPaletteView["groups"] => {
    const localFolderItemValue = `action:add-project:${environmentId}:local`;
    const sourceItems: Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> = [
      {
        kind: "action",
        value: localFolderItemValue,
        searchTerms: ["local", "folder", "directory", "browse"],
        title: gt`Local folder`,
        description: gt`Browse a folder on disk`,
        icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
        keepOpen: true,
        run: async () => {
          await startAddProjectBrowse(environmentId, localFolderItemValue);
        },
      },
    ];

    if (newProjectsRootFor(environmentId) !== null) {
      sourceItems.unshift({
        kind: "action",
        value: `action:add-project:${environmentId}:new`,
        searchTerms: ["new project", "create", "empty", "repository", "git init"],
        title: gt`New project`,
        description: gt`Start a new Git repository from a name`,
        icon: <FolderGitIcon className={ITEM_ICON_CLASS} />,
        keepOpen: true,
        run: async () => {
          startNewProject(environmentId, environmentId);
        },
      });
    }

    const orderedSources: ReadonlyArray<AddProjectRemoteSource> = [
      "url",
      ...sortAddProjectProviderSources(readinessBySource),
    ];

    for (const source of orderedSources) {
      const label = addProjectRemoteSourceLabel(source, messages);
      const title = source === "url" ? gt`Git URL` : gt`${{ source: label }} repository`;
      const description =
        source === "url"
          ? gt`Clone from a remote URL`
          : gt`Clone ${{ hint: addProjectRemoteSourcePathHint(source, messages) }}`;
      const readiness = readinessBySource(source);

      if (!readiness.ready) {
        sourceItems.push({
          kind: "action",
          value: `action:add-project:${environmentId}:${source}:not-ready`,
          searchTerms: ["clone", "remote", "repository", "repo", "git", label, "setup required"],
          title,
          description,
          icon: remoteProjectSourceIcon(source, ITEM_ICON_CLASS),
          titleTrailingContent: (
            <SharedTooltipTrigger
              render={<Badge className="-my-px" variant="secondary" />}
              label={
                readiness.hint ??
                gt`Open Settings -> Source control & issues to configure this provider.`
              }
              side="left"
              align="end"
            >
              <T>Set up</T>
            </SharedTooltipTrigger>
          ),
          run: async () => {
            openSourceControlSettings();
          },
        });
        continue;
      }

      sourceItems.push({
        kind: "action",
        value: `action:add-project:${environmentId}:${source}`,
        searchTerms: ["clone", "remote", "repository", "repo", "git", label],
        title,
        description,
        icon: remoteProjectSourceIcon(source, ITEM_ICON_CLASS),
        keepOpen: true,
        run: async () => {
          startAddProjectClone(environmentId, source);
        },
      });
    }

    return [{ value: `sources:${environmentId}`, label: gt`Sources`, items: sourceItems }];
  };

  const startAddProjectSourceSelection = (environmentId: EnvironmentId): void => {
    const environment = readEnvironment(environmentId);
    if (!canCreateProjectInEnvironment(environment?.connection.phase)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Environment unavailable`,
          description: environment
            ? gt`${{ environment: environment.label }} is not connected.`
            : gt`The selected environment is not connected.`,
        }),
      );
      return;
    }
    setAddProjectEnvironmentId(environmentId);
    setAddProjectCloneFlow(null);
    pushPaletteView({
      addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
      groups: buildAddProjectSourceGroups(
        environmentId,
        buildPaletteRemoteSourceReadiness(
          browseEnvironmentId === environmentId ? sourceControlDiscovery.data : null,
          messages,
        ),
      ),
    });
  };

  const startAddProjectSourceSelectionStable = useStableCallback(startAddProjectSourceSelection);

  const buildEnvironmentItem = (
    option: AddProjectEnvironmentOption,
    value: string,
    run: (environmentId: EnvironmentId) => void,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value,
    searchTerms: [option.label, option.environmentId, option.isPrimary ? "this device" : ""],
    title: option.label,
    description: option.isConnected
      ? option.isPrimary
        ? gt`This device`
        : option.environmentId
      : option.status,
    disabled: !option.isConnected && !option.turnsOn,
    icon: <EnvironmentMachineIcon kind={option.machine} className={ITEM_ICON_CLASS} />,
    pin: {
      name: option.label,
      pinned: option.pinned === true,
      toggle: () => setEnvironmentPinned(option.environmentId, !option.pinned),
    },
    keepOpen: true,
    run: async () => {
      if (option.turnsOn) {
        const progress = toastManager.add({
          type: "loading",
          title: gt`Connecting to ${{ computer: option.label }}…`,
          timeout: 0,
        });
        await connectFleetComputer(option.environmentId);
        // `run` reads what the palette last rendered, which has to include the new connection.
        await new Promise(requestAnimationFrame);
        toastManager.close(progress);
      }
      run(option.environmentId);
    },
  });
  const orderedAddProjectEnvironmentOptions = useOrderWhileOpen(
    addProjectEnvironmentOptions,
    (option) => option.environmentId,
    true,
  );
  const addProjectEnvironmentItems = orderedAddProjectEnvironmentOptions.map((option) =>
    buildEnvironmentItem(
      option,
      `action:add-project:environment:${option.environmentId}`,
      startAddProjectSourceSelectionStable,
    ),
  );
  const newProjectEnvironmentOptions = orderedAddProjectEnvironmentOptions.filter(
    (option) => option.isConnected && newProjectsRootFor(option.environmentId) !== null,
  );

  const addProjectEnvironmentGroups = [
    {
      value: "environments",
      label: gt`Environments`,
      items: addProjectEnvironmentItems,
    },
  ];

  const openConnectionSettings = () => {
    setOpen(false);
    void navigate({ to: "/settings/connections" });
  };
  const addProjectEntry = resolveAddProjectEntry(
    addProjectEnvironmentOptions,
    defaultAddProjectEnvironmentId,
  );

  const openAddProjectFlow = () => {
    switch (addProjectEntry.kind) {
      case "connect-environment":
        openConnectionSettings();
        return;
      case "choose-environment":
        pushPaletteView({
          addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
          groups: addProjectEnvironmentGroups,
        });
        return;
      case "choose-source":
        startAddProjectSourceSelection(addProjectEntry.environmentId);
        return;
    }
  };

  // The view an "Add project" intent opens to follows the environments as they
  // connect, so it resolves here instead of being fixed when the palette opened.
  const addProjectEntryGroups = (): ReadonlyArray<CommandPaletteGroup> => {
    switch (addProjectEntry.kind) {
      case "connect-environment":
        return [
          {
            value: ADD_PROJECT_ENTRY_GROUP,
            label: "",
            items: [
              {
                kind: "action",
                value: "action:add-project:connect-environment",
                searchTerms: ["connect", "environment", "connection", "settings"],
                title: gt`Connect an environment`,
                description: gt`No connected environment can add a project`,
                icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
                keepOpen: true,
                run: async () => {
                  openConnectionSettings();
                },
              },
            ],
          },
        ];
      case "choose-environment":
        return addProjectEnvironmentGroups;
      case "choose-source":
        return buildAddProjectSourceGroups(
          addProjectEntry.environmentId,
          buildPaletteRemoteSourceReadiness(
            browseEnvironmentId === addProjectEntry.environmentId
              ? sourceControlDiscovery.data
              : null,
            messages,
          ),
        );
    }
  };

  const openNewProjectFlow = () => {
    const defaultOption = newProjectEnvironmentOptions.toSorted(
      compareAddProjectEnvironmentBaseOrder,
    )[0];
    if (defaultOption) startNewProject(defaultOption.environmentId, null);
  };

  const newThreadActions: Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> = [];

  if (projects.length > 0) {
    const preferredEntry = hasEnvironmentFilter
      ? scopedNewThreadProjectRef && newThreadPickerEntries[0]
      : projectPickerEntries.find((entry) => entry.isPreferred);
    const preferredProject =
      preferredEntry?.targetProject ?? (hasEnvironmentFilter ? null : currentProject);
    const activeProjectTitle = preferredEntry?.group.displayName ?? preferredProject?.title;

    if (activeProjectTitle) {
      newThreadActions.push({
        kind: "action",
        value: "action:new-thread",
        searchTerms: ["new thread", "chat", "create", "draft"],
        title: (
          <T>
            New thread in{" "}
            <span className="font-semibold">
              <Var>{activeProjectTitle}</Var>
            </span>
          </T>
        ),
        searchTitle: gt`New thread in ${{ project: activeProjectTitle }}`,
        titleTrailingContent: preferredProject?.offline ? <ProjectOfflineLabel /> : null,
        icon: <SquarePenIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "chat.newLocal",
        run: async () => {
          if (scopedNewThreadProjectRef) {
            await handleNewThread(scopedNewThreadProjectRef);
            return;
          }
          await startNewThreadFromContext({
            activeDraftThread,
            activeThread: activeThread ?? undefined,
            defaultProjectRef,
            handleNewThread: (ref) => handleNewThread(readNewThreadProjectRef(ref)),
          });
        },
      });
    }

    const captainProjectRef = scopedNewThreadProjectRef ?? contextualProjectRef;
    if (
      activeProjectTitle &&
      captainProjectRef !== null &&
      serverConfigs.get(captainProjectRef.environmentId)?.settings.captainsEnabled
    ) {
      newThreadActions.push({
        kind: "action",
        value: "action:new-captain",
        searchTerms: ["new captain", "orchestrate", "delegate", "agents", "threads"],
        title: (
          <T>
            New captain in{" "}
            <bdi className="font-semibold">
              <Var>{activeProjectTitle}</Var>
            </bdi>
          </T>
        ),
        searchTitle: gt`New captain in ${{ project: activeProjectTitle }}`,
        icon: <ShipWheelIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await handleNewThread(
            scopedNewThreadProjectRef ?? readNewThreadProjectRef(captainProjectRef),
            { captain: true },
          );
        },
      });
    }

    newThreadActions.push({
      kind: "submenu",
      value: "action:new-thread-in",
      searchTerms: ["new thread", "project", "pick", "choose", "select"],
      title: gt`New thread in…`,
      icon: <SquarePenIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <SquarePenIcon className={ADDON_ICON_CLASS} />,
      shortcutCommand: "projectPicker.toggle",
      groups: [{ value: NEW_THREAD_IN_GROUP, label: gt`Projects`, items: projectThreadItems }],
    });
  }

  if (scratchTargetEnvironmentId !== null) {
    newThreadActions.push({
      kind: "action",
      value: "action:new-thread-without-project",
      searchTerms: ["new thread", "no project", "without project", "none", "chat"],
      title: gt`New thread without a project`,
      icon: <MessageSquareMoreIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "chat.newWithoutProject",
      run: () => startScratchThread(scratchTargetEnvironmentId),
    });
  }

  const actionItems = [...newThreadActions];

  if (paletteRouteTarget !== null && composerHandleRef !== null) {
    actionItems.push({
      kind: "action",
      value: "action:voice-input",
      searchTerms: ["voice", "dictate", "dictation", "microphone", "speak", "record", "transcribe"],
      title: gt`Start voice input`,
      icon: <MicIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "composer.dictation",
      run: async () => toggleVoiceInput(),
    });
  }

  if (triageEnvironmentId !== null) {
    actionItems.push({
      kind: "action",
      value: "action:send-feedback",
      searchTerms: [
        "send feedback",
        "report",
        "bug",
        "issue",
        "broken",
        "debug",
        "support",
        "triage",
        "help",
      ],
      title: gt`Send feedback`,
      icon: <MessageSquareTextIcon className={ITEM_ICON_CLASS} />,
      run: () => startTriage(triageEnvironmentId),
    });
  }

  if (activeThreadKey !== null && supportsThreadFind) {
    actionItems.push({
      kind: "action",
      value: "find-current-thread",
      title: gt`Find in current thread`,
      searchTerms: ["find", "search", "messages"],
      icon: <TextSearchIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "chat.find",
      run: async () => {
        openThreadFind(activeThreadKey);
      },
    });
  }

  if (paletteRouteTarget && splitFits.right) {
    actionItems.push({
      kind: "action",
      value: "action:pane-split-right",
      title: gt`Open a thread on the right`,
      searchTerms: ["split", "side by side", "pane", "right", "beside"],
      icon: <ColumnsIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "pane.splitRight",
      keepOpen: true,
      run: async () => {
        openThreadPickerBeside("right");
      },
    });
  }
  if (paletteRouteTarget && splitFits.bottom) {
    actionItems.push({
      kind: "action",
      value: "action:pane-split-down",
      title: gt`Open a thread below`,
      searchTerms: ["split", "pane", "down", "below", "stack"],
      icon: <RowsIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "pane.splitDown",
      keepOpen: true,
      run: async () => {
        openThreadPickerBeside("bottom");
      },
    });
  }

  if (paneSplit) {
    const panes = () => useChatPaneStore.getState();
    actionItems.push(
      {
        kind: "action",
        value: "action:pane-close",
        title: gt`Close pane`,
        searchTerms: ["pane", "close", "split"],
        icon: <XIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "pane.close",
        shortcutContext: { paneClosable: true },
        run: async () => {
          const layout = panes().layout;
          if (layout) panes().close(layout.focusedPaneId);
        },
      },
      {
        kind: "action",
        value: "action:pane-close-others",
        title: gt`Close other panes`,
        searchTerms: ["pane", "close", "others", "unsplit", "single"],
        icon: <SquareIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "pane.closeOthers",
        run: async () => {
          const layout = panes().layout;
          if (layout) panes().closeOthers(layout.focusedPaneId);
        },
      },
      {
        kind: "action",
        value: "action:pane-focus-next",
        title: gt`Focus next pane`,
        searchTerms: ["pane", "focus", "next", "switch"],
        icon: <ArrowRightIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "pane.focusNext",
        run: async () => {
          focusAdjacentPaneFromKeyboard(1);
        },
      },
      {
        kind: "action",
        value: "action:pane-equalize",
        title: gt`Make panes the same size`,
        searchTerms: ["pane", "equalize", "even", "reset", "size"],
        icon: <ColumnsIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          panes().equalize();
        },
      },
    );
  }

  if (activePanel === "preview" && previewBridge) {
    actionItems.push({
      kind: "action",
      value: "find-in-browser-page",
      title: gt`Find on page in browser`,
      searchTerms: ["find", "search", "browser", "preview", "page"],
      icon: <TextSearchIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "preview.find",
      shortcutContext: { previewFocus: true },
      run: async () => {
        dispatchPreviewAction("find");
      },
    });
  }

  if (activeThreadRef && (drawerCanCycle || panelCanCycle)) {
    const opener = getCommandPaletteReturnFocus();
    const fromPanel =
      opener instanceof HTMLElement && getTerminalFocusOwner(opener) === "right-panel";
    const owner = panelCanCycle && (fromPanel || !drawerCanCycle) ? "right-panel" : "drawer";
    for (const direction of ["previous", "next"] as const) {
      actionItems.push({
        kind: "action",
        value: `action:terminal-${direction}`,
        title: direction === "next" ? gt`Next terminal` : gt`Previous terminal`,
        searchTerms: ["cycle", "terminal", direction],
        icon: <TerminalIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: `terminal.${direction}`,
        shortcutContext: { terminalFocus: true, terminalOpen: true },
        run: async () => {
          props.onReturnFocus(() => cycleThreadTerminal(activeThreadRef, owner, direction));
        },
      });
    }
  }
  if (portForwardItem) actionItems.push(portForwardItem);

  const promptLinkTarget =
    paletteRouteTarget && paletteRouteTarget.kind !== "linked"
      ? paletteRouteTarget.kind === "server"
        ? paletteRouteTarget.threadRef
        : paletteRouteTarget.draftId
      : null;
  const promptLinkProjectRef = activeThread ?? activeDraftThread;
  const promptLinkInput =
    promptLinkTarget === null
      ? null
      : {
          target: promptLinkTarget,
          project: projects.find(
            (project) =>
              project.environmentId === promptLinkProjectRef?.environmentId &&
              project.id === promptLinkProjectRef.projectId,
          ),
          threadModelSelection: activeThread?.modelSelection ?? null,
          threadStarted: threadHasStarted(activeThread),
        };
  const plainPromptLink = promptLinkInput
    ? composerPromptLink({ ...promptLinkInput, providers: [], withContext: false })
    : null;
  if (promptLinkInput !== null && plainPromptLink !== null) {
    actionItems.push({
      kind: "action",
      value: "action:copy-prompt-link",
      searchTerms: ["copy", "share", "prompt", "link"],
      title: gt`Copy prompt link`,
      icon: <LinkIcon className={ITEM_ICON_CLASS} />,
      run: () => copyPromptLink(plainPromptLink),
    });
    if (promptLinkRepositoryOf(promptLinkInput.project?.repositoryIdentity) !== null) {
      actionItems.push({
        kind: "action",
        value: "action:copy-prompt-link-with-context",
        searchTerms: ["copy", "share", "prompt", "link", "repository", "model"],
        title: gt`Copy prompt link with repo and model`,
        icon: <LinkIcon className={ITEM_ICON_CLASS} />,
        // Provider statuses change on every push, so the link reads them when picked.
        run: async () => {
          const contextLink = composerPromptLink({
            ...promptLinkInput,
            providers:
              (promptLinkProjectRef
                ? readEnvironmentProviders(promptLinkProjectRef.environmentId)
                : undefined) ?? [],
            withContext: true,
          });
          if (contextLink !== null) await copyPromptLink(contextLink);
        },
      });
    }
  }

  if (activeThreadReferenceCopyTarget !== null) {
    actionItems.push({
      kind: "action",
      value: "action:copy-thread-reference",
      searchTerms: [...activeThreadReferenceCopyTarget.paletteSearchTerms],
      title: activeThreadReferenceCopyTarget.paletteTitle,
      description: activeThreadReferenceCopyTarget.description,
      icon: <LinkIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "thread.copyReference",
      run: copyActiveThreadReference,
    });
  }

  if (
    activeThreadLinkCopyTarget !== null &&
    activeThreadLinkCopyTarget.value !== activeThreadReferenceCopyTarget?.value
  ) {
    const target = activeThreadLinkCopyTarget;
    actionItems.push({
      kind: "action",
      value: "action:copy-thread-link",
      searchTerms: [...target.paletteSearchTerms],
      title: target.paletteTitle,
      description: target.description,
      icon: <LinkIcon className={ITEM_ICON_CLASS} />,
      run: () => copyActiveReference(target, { notifySuccess: true }),
    });
  }

  const forkThreadItem: CommandPaletteActionItem | null =
    forkSource === null
      ? null
      : {
          kind: "action",
          value: "action:fork-thread",
          searchTerms: ["fork", "thread", "branch", "conversation", "duplicate"],
          title: gt`Fork thread`,
          icon: <GitForkIcon className={ITEM_ICON_CLASS} />,
          shortcutCommand: "thread.fork",
          disabled: forkDisabled,
          run: () => onForkFromRun(forkSource),
        };
  if (forkThreadItem !== null) actionItems.push(forkThreadItem);

  const sideChatItem: CommandPaletteActionItem | null = sideChat.available
    ? {
        kind: "action",
        value: "action:side-chat",
        searchTerms: ["side chat", "btw", "aside", "question", "ask"],
        title: gt`Start side chat`,
        icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "thread.sideChat",
        run: async () => void sideChat.openDraft(),
      }
    : null;
  if (sideChatItem !== null) actionItems.push(sideChatItem);

  if (activeThread !== null && activeThreadServerConfig != null) {
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    actionItems.push({
      kind: "action",
      value: "action:link-pull-request",
      searchTerms: ["link", "pull request", "pr", "merge request", "mr", "attach", "stack"],
      title: gt`Link pull request to thread`,
      icon: <PullRequestGlyph.link className={ITEM_ICON_CLASS} />,
      run: async () => {
        openLinkPullRequestDialog(threadRef);
      },
    });
    if (activeThreadServerConfig != null) {
      actionItems.push({
        kind: "action",
        value: "action:open-thread-pull-requests",
        searchTerms: ["pull requests", "merge requests", "issues", "linked", "stack", "prs", "mrs"],
        title: gt`Show linked items`,
        disabled:
          visibleThreadPullRequests(activeThread.pullRequests).length === 0 &&
          !activeThread.issues?.length,
        icon: <PullRequestGlyph.link className={ITEM_ICON_CLASS} />,
        run: async () => {
          useRightPanelStore.getState().open(threadRef, "pull-requests");
        },
      });
    }
  }

  if (activeThread != null) {
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    const hasSubagents =
      activeThread.pendingBackgroundTasks.some((task) => task.kind === "subagent") ||
      (activeThread.runningSubagentCount ?? 0) > 0 ||
      activeThreadHasSubagents;
    actionItems.push({
      kind: "action",
      value: "action:open-thread-subagents",
      searchTerms: ["subagents", "agents", "lineage", "delegated", "children", "panel"],
      title: gt`Show subagents`,
      disabled: !hasSubagents,
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        useRightPanelStore.getState().open(threadRef, "subagents");
      },
    });
  }

  if (activeThread !== null && canShareActiveThreadWithGuest) {
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    actionItems.push({
      kind: "action",
      value: "action:share-thread-with-guest",
      searchTerms: ["open", "device", "phone", "browser", "link", "share"],
      title: gt`Open on another device`,
      icon: <SmartphoneIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        openGuestShareDialog(threadRef);
      },
    });
  }

  if (activeThread !== null) {
    const thread = activeThread;
    actionItems.push({
      kind: "action",
      value: "action:restart-agent-session",
      searchTerms: ["restart", "reset", "reload", "agent", "session", "skills", "plugins", "mcp"],
      title: gt`Restart agent session`,
      icon: <RotateCcwIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        const { environmentId } = thread;
        if (thread.runtime !== null) {
          const stopped = await stopThreadSession({
            environmentId,
            input: { threadId: thread.id },
          });
          if (stopped._tag === "Failure") throw squashAtomCommandFailure(stopped);
        }
        toastManager.add({
          type: "success",
          title: gt`Agent session will restart`,
          description: gt`Your next message restarts the agent. This conversation is kept.`,
        });
        const project = projectByKey.get(`${environmentId}:${thread.projectId}`);
        if (!project) return;
        const refreshed = await refreshProviders({
          environmentId,
          input: {
            instanceId: thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
            cwd: thread.worktreePath ?? project.workspaceRoot,
            fresh: true,
          },
        });
        if (refreshed._tag === "Failure") throw squashAtomCommandFailure(refreshed);
      },
    });
  }

  if (activeThread !== null) {
    const { items, run, canToggleUnread } = threadActions(activeThread);
    actionItems.push(
      ...buildThreadPaletteItems(items, run, messages, canToggleUnread).filter(
        // Without a pull request, the copy-reference command above already copies the thread ID.
        (item) =>
          item.value !== "action:thread:copy-thread-id" ||
          activeThreadReferenceCopyTarget?.kind !== "thread",
      ),
    );
  }

  actionItems.push({
    kind: "action",
    value: "action:open-thread-picker",
    searchTerms: ["go to thread", "switch thread", "thread picker", "find thread"],
    title: gt`Search threads`,
    icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
    keepOpen: true,
    shortcutCommand: "threadPicker.toggle",
    run: async () => {
      openChildSearch("threads", { query, linkedThreadSearch });
    },
  });

  actionItems.push({
    kind: "action",
    value: "action:open-file-picker",
    searchTerms: ["go to file", "open file", "file picker", "find file", "quick open"],
    title: gt`Go to file`,
    icon: <FileSearchIcon className={ITEM_ICON_CLASS} />,
    keepOpen: true,
    shortcutCommand: "filePicker.toggle",
    run: async () => {
      openChildSearch("files", { query, linkedThreadSearch });
    },
  });

  actionItems.push({
    kind: "action",
    value: "action:search-project-contents",
    searchTerms: ["search project", "find in files", "grep", "content search", "text search"],
    title: gt`Search project contents`,
    icon: <TextSearchIcon className={ITEM_ICON_CLASS} />,
    keepOpen: true,
    shortcutCommand: "projectSearch.toggle",
    run: async () => {
      openChildSearch("content", { query, linkedThreadSearch });
    },
  });

  if (newProjectEnvironmentOptions.length > 0) {
    actionItems.push({
      kind: "action",
      value: "action:new-project",
      searchTerms: ["new project", "create project", "empty", "repository", "repo", "git init"],
      title: gt`New project`,
      icon: <FolderGitIcon className={ITEM_ICON_CLASS} />,
      keepOpen: true,
      run: async () => {
        openNewProjectFlow();
      },
    });
  }

  const addProjectAction: CommandPaletteActionItem = {
    kind: "action",
    value: "action:add-project",
    searchTerms: [
      "add project",
      "folder",
      "directory",
      "browse",
      "clone",
      "remote",
      "repository",
      "repo",
      "git",
      ...sourceControlClients.definitions.flatMap((definition) =>
        definition.pickerLabel
          .toLowerCase()
          .split(/[^a-z0-9]+/u)
          .filter(Boolean),
      ),
      "url",
      "environment",
    ],
    title: gt`Add project`,
    icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
    keepOpen: true,
    run: async () => {
      openAddProjectFlow();
    },
  };
  actionItems.push(addProjectAction);

  if (wslAddProjectEnvironmentOption) {
    actionItems.push({
      kind: "action",
      value: "action:add-project:wsl-folder",
      searchTerms: ["add project", "open", "wsl", "linux", "folder", "directory"],
      title: gt`Open WSL folder`,
      description: wslAddProjectEnvironmentOption.label,
      icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
      keepOpen: true,
      run: async () => {
        await startAddProjectBrowse(
          wslAddProjectEnvironmentOption.environmentId,
          "action:add-project:wsl-folder",
        );
      },
    });
  }

  actionItems.push(changeThemeItem);
  actionItems.push(changeAppearanceItem);

  actionItems.push(themeEditorItem);

  if (environments.some((environment) => environment.serverConfig != null)) {
    actionItems.push({
      kind: "action",
      value: "action:pull-requests",
      searchTerms: [
        ...new Set(
          sourceControlClients.definitions.flatMap((definition) => {
            const shortLabel = definition.changeRequest.shortLabel.toLowerCase();
            return [
              definition.changeRequest.plural,
              `${shortLabel}s`,
              shortLabel,
              ...definition.label.toLowerCase().split(/[^a-z0-9]+/u),
            ].filter(Boolean);
          }),
        ),
        "review",
        "merge",
        "branch",
      ],
      title: gt`Open pull requests`,
      icon: <PullRequestGlyph.pullRequest className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/pull-requests", search: readPullRequestListPreferences() });
      },
    });
  }

  if (
    environments.some(
      (environment) => environment.serverConfig?.environment.capabilities.issues === true,
    )
  ) {
    actionItems.push({
      kind: "action",
      value: "action:issues",
      searchTerms: ["issues", "issue", "bugs", "tracker", "github", "triage"],
      title: gt`Open issues`,
      icon: <IssueGlyph.issue className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/issues", search: readIssueListPreferences() });
      },
    });
  }

  actionItems.push({
    kind: "action",
    value: "action:automations",
    searchTerms: [
      "automations",
      "scheduled tasks",
      "schedule",
      "recurring",
      "cron",
      "timer",
      "run automatically",
    ],
    title: gt`Open automations`,
    icon: <ClockIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "automations.open",
    run: async () => {
      await navigate({ to: "/automations" });
    },
  });

  if (workflowsReachable) {
    actionItems.push({
      kind: "action",
      value: "action:workflows",
      searchTerms: ["workflows", "workflow", "runs", "automation", "definitions", "schedule"],
      title: gt`Open workflows`,
      icon: <WorkflowIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/workflows" });
      },
    });
  }

  actionItems.push({
    kind: "action",
    value: "action:usage",
    searchTerms: ["usage", "use", "tokens", "cost", "spend", "limits", "stats", "analytics"],
    title: gt`Open usage`,
    icon: <ChartColumnIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "usage.open",
    run: async () => {
      await navigate({ to: "/usage" });
    },
  });

  for (const direction of [1, -1] as const) {
    const title =
      direction === 1 ? gt`Focus next workspace area` : gt`Focus previous workspace area`;
    actionItems.push({
      kind: "action",
      value: `action:workspace-focus:${direction}`,
      title,
      searchTerms: [title, "accessibility", "navigation", "focus", "F6"],
      icon: <MonitorIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: direction === 1 ? "workspace.focusNext" : "workspace.focusPrevious",
      run: async () => {
        queueWorkspaceFocusFromPalette(direction);
      },
    });
  }

  actionItems.push({
    kind: "action",
    value: "action:settings",
    searchTerms: ["settings", "preferences", "configuration", "keybindings"],
    title: gt`Open settings`,
    icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({ to: "/settings" });
    },
  });

  // Every group, so an archived project's thread still opens its own settings.
  const currentProjectGroup =
    (contextualProjectRef
      ? projectGroups.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === contextualProjectRef.environmentId &&
              ref.projectId === contextualProjectRef.projectId,
          ),
        )
      : null) ?? null;
  if (currentProjectGroup && canPinProjectGroup(currentProjectGroup)) {
    actionItems.push({
      kind: "action",
      value: "action:project-pin",
      searchTerms: ["pin", "unpin", "project", "favorite"],
      title: currentProjectGroup.pinned ? gt`Unpin project` : gt`Pin project`,
      description: currentProjectGroup.displayName,
      icon: currentProjectGroup.pinned ? (
        <PinOffIcon className={ITEM_ICON_CLASS} />
      ) : (
        <PinIcon className={ITEM_ICON_CLASS} />
      ),
      run: async () => toggleProjectGroupPin(currentProjectGroup),
    });
  }
  const contextualProjectGroup = currentProjectGroup ?? projectGroups[0] ?? null;
  if (contextualProjectGroup) {
    actionItems.push({
      kind: "action",
      value: "action:project-settings",
      searchTerms: [
        "project",
        "settings",
        "name",
        "icon",
        "scripts",
        "model",
        "workspace",
        "grouping",
        "checkout",
        "remove",
        "supaterm.json",
      ],
      title: gt`Project settings`,
      description: contextualProjectGroup.displayName,
      icon: <FolderIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/projects/$projectKey",
          params: { projectKey: contextualProjectGroup.projectKey },
        });
      },
    });
  }

  const rootActionItems = threadsOnly
    ? []
    : openBesideEdge === null
      ? actionItems
      : newThreadActions;
  const rootGroups = buildRootGroups({ actionItems: rootActionItems, recentThreadItems }, messages);
  const sourceSelectionViewValue =
    addProjectEnvironmentId === null ? null : `sources:${addProjectEnvironmentId}`;
  const activeGroups =
    addProjectEnvironmentId !== null &&
    currentView !== null &&
    currentView.groups[0]?.value === sourceSelectionViewValue
      ? buildAddProjectSourceGroups(
          addProjectEnvironmentId,
          buildPaletteRemoteSourceReadiness(sourceControlDiscovery.data, messages),
        )
      : currentView?.groups[0]?.value === ADD_PROJECT_ENTRY_GROUP
        ? addProjectEntryGroups()
        : currentView?.groups[0]?.value === "environments"
          ? addProjectEnvironmentGroups
          : currentView?.groups[0]?.value === NEW_THREAD_IN_GROUP
            ? [
                {
                  value: NEW_THREAD_IN_GROUP,
                  label: gt`Projects`,
                  // Every project archived and no "No project" home leaves only adding one.
                  items: projectThreadItems.length > 0 ? projectThreadItems : [addProjectAction],
                },
              ]
            : currentView?.groups[0]?.value.startsWith(PORT_FORWARD_GROUP_PREFIX) && portForwardItem
              ? portForwardItem.groups
              : currentView?.groups[0]?.value === "themes"
                ? changeThemeItem.groups
                : currentView?.groups[0]?.value === "appearance"
                  ? changeAppearanceItem.groups
                  : (currentView?.groups ?? rootGroups);

  const isLinkedThreadSearch =
    linkedThreadSearch?.linkedThreads !== undefined && deferredQuery === linkedThreadSearch.query;
  const searchedGroups = filterCommandPaletteGroups(
    {
      activeGroups,
      actionsOnly: isActionsOnly,
      query: deferredQuery,
      isInSubmenu: currentView !== null,
      ...(!threadsOnly && deferredQuery.trim().length > 0
        ? {
            allOptions: {
              rootGroups,
              nestedItems: buildNestedSearchItems(rootActionItems, deferredQuery),
            },
          }
        : {}),
      projectSearchItems: threadsOnly ? [] : projectSearchItems,
      settingsSearchItems,
      threadSearchItems:
        isLinkedThreadSearch && linkedThreadSearch?.linkedThreads
          ? buildLinkedThreadActionItems(
              {
                ...linkedThreadSearch.linkedThreads,
                threads: visibleLinkedThreads(
                  linkedThreadSearch.linkedThreads.threads,
                  linkedThreadSearch.linkedThreads.environmentId,
                  linkedThreadRefs,
                  hiddenKeys,
                  hidingAnywhere,
                ),
                query: linkedThreadSearch.query,
                icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
                runThread: async (thread) => {
                  await navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
                  });
                },
              },
              messages,
            )
          : allThreadItems,
      threadMessageItems: isLinkedThreadSearch ? [] : threadMessageItems,
      heldPhraseValues: heldSearch?.phraseValues,
      leadingMessageValue,
      newestFirst: searchSort.newestFirst,
      now: searchNow,
    },
    messages,
  );
  const markSearchInteracted = () => {
    if (!threadSearchQuery || heldSearch !== null) return;
    // The combobox keeps the highlighted index. A new phrase above it would change what Enter opens.
    const phrases = searchedGroups.find((group) => group.value === "threads-message-phrases");
    setHeldSearch({
      query: threadSearchQuery,
      phraseValues: new Set(phrases?.items.map((item) => item.value)),
    });
  };
  // Jump shortcuts number the project rows as shown, so a pin cannot move a number to another row.
  const filteredGroups = searchedGroups.map((group) => {
    if (threadsOnly) {
      return {
        ...group,
        items: enumerateCommandPaletteItems(group.items.filter((item) => item.kind === "action")),
      };
    }
    if (group.value !== NEW_THREAD_IN_GROUP) return group;
    const jumpItems = new Map(
      enumerateCommandPaletteItems(
        group.items.filter(
          (item): item is CommandPaletteActionItem =>
            item.kind === "action" &&
            item.value !== NEW_THREAD_NO_PROJECT_VALUE &&
            item.value !== addProjectAction.value,
        ),
      ).map((item) => [item.value, item] as const),
    );
    return { ...group, items: group.items.map((item) => jumpItems.get(item.value) ?? item) };
  });

  const captureViewCurrent = useStableCallback((): (() => boolean) => {
    const palette = useCommandPaletteStore.getState();
    const view = viewGeneration.current;
    return () => useCommandPaletteStore.getState() === palette && viewGeneration.current === view;
  });

  type AddProjectInput = {
    readonly environmentId: EnvironmentId;
    readonly rawCwd: string;
    readonly platform: string;
    readonly currentProjectCwd: string | null;
  };
  // Submitting a folder whose add is still pending reuses that add; a second create
  // would fail on the claimed folder and supersede the add that succeeds.
  const addProjectSubmission = useRef<{ readonly isCurrentView: () => boolean } | null>(null);
  const pendingAddProjects = useRef(new Map<string, { readonly isCurrentView: () => boolean }>());
  const handleAddProjectForEnvironment = async (
    input: AddProjectInput,
    isCurrentView: () => boolean = captureViewCurrent(),
  ) => {
    if (
      hasUnrepresentableProjectPathWhitespace(input.rawCwd, input.platform, input.currentProjectCwd)
    ) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to add project`,
          description: messages(projectPathWhitespaceMessage),
        }),
      );
      return;
    }

    const key = `${input.environmentId}\0${resolveProjectPathForDispatch(
      input.rawCwd,
      input.currentProjectCwd,
      input.platform,
    )}`;
    const pending = pendingAddProjects.current.get(key);
    if (pending?.isCurrentView()) {
      addProjectSubmission.current = pending;
      return;
    }
    const submission = { isCurrentView };
    pendingAddProjects.current.set(key, submission);
    addProjectSubmission.current = submission;
    const isLatest = () => addProjectSubmission.current === submission;
    try {
      await addProjectForEnvironment(input, () => isLatest() && submission.isCurrentView());
    } finally {
      if (pendingAddProjects.current.get(key) === submission) {
        pendingAddProjects.current.delete(key);
      }
      if (isLatest()) addProjectSubmission.current = null;
    }
  };
  const addProjectForEnvironment = async (input: AddProjectInput, isCurrent: () => boolean) => {
    const closeProjectView = () => {
      if (isCurrent()) setOpen(false);
    };
    const environment = environments.find(
      (candidate) => candidate.environmentId === input.environmentId,
    );
    if (!canCreateProjectInEnvironment(environment?.connection.phase)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Environment unavailable`,
          description: environment
            ? gt`${{ environment: environment.label }} is not connected.`
            : gt`The selected environment is not connected.`,
        }),
      );
      return;
    }
    const rawCwd = input.rawCwd;

    if (isUnsupportedWindowsProjectPath(rawCwd.trim(), input.platform)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to add project`,
          description: gt`Windows-style paths are only supported on Windows.`,
        }),
      );
      return;
    }

    if (isExplicitRelativeProjectPath(rawCwd.trim()) && !input.currentProjectCwd) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to add project`,
          description: gt`Relative paths require an active project.`,
        }),
      );
      return;
    }

    const cwd = resolveProjectPathForDispatch(rawCwd, input.currentProjectCwd, input.platform);
    if (cwd.length === 0) return;

    const existing = findProjectByPath(
      projects.filter((project) => project.environmentId === input.environmentId),
      cwd,
    );
    if (existing) {
      // Adding an archived project's folder again brings the project back.
      if (existing.archivedAt != null) {
        void updateProject({
          environmentId: existing.environmentId,
          input: { projectId: existing.id, archived: false },
        }).then((result) =>
          reportProjectFailure(gt`Failed to unarchive project`, result, messages),
        );
      }
      if (await moveDraftToAddedProject(existing, router.latestLocation.pathname, isCurrent)) {
        closeProjectView();
        return;
      }
      if (!isCurrent()) return;
      const latestThread = getLatestThreadForProject(
        filterSearchableThreads(readVisibleThreadShells()).filter(
          (thread) => thread.environmentId === existing.environmentId,
        ),
        existing.id,
        clientSettings.sidebarThreadSortOrder,
      );
      if (latestThread && latestThread.doneOverride !== "done") {
        await navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(latestThread.environmentId, latestThread.id),
          ),
        });
      } else {
        const navigationResult = await settlePromise(() =>
          openProjectNewThread(scopeProjectRef(existing.environmentId, existing.id)),
        );
        if (navigationResult._tag === "Failure") {
          const error = squashAtomCommandFailure(navigationResult);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Failed to open project`,
              description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
            }),
          );
          return;
        }
      }
      closeProjectView();
      return;
    }

    if (!readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Cannot add project`,
          description: gt`This connection cannot add projects.`,
        }),
      );
      return;
    }
    using projectOpen = captureProjectOpen(isCurrent);
    const projectId = newProjectId();
    const createResult = await createProject({
      environmentId: input.environmentId,
      input: {
        projectId,
        title: inferProjectTitleFromPath(cwd),
        workspaceRoot: cwd,
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
      },
    });
    if (createResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(createResult)) {
        const error = squashAtomCommandFailure(createResult);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to add project`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
        );
      }
      return;
    }

    if (!isCurrent()) return;
    const navigationResult = await settlePromise(() =>
      openAddedProject(
        scopeProjectRef(input.environmentId, projectId),
        createResult.value,
        projectOpen,
      ),
    );
    if (navigationResult._tag === "Failure") {
      const error = squashAtomCommandFailure(navigationResult);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to add project`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
      return;
    }
    closeProjectView();
  };

  const submitBrowseFolder = async (rawCwd: string, isCurrentView?: () => boolean) => {
    if (!browseEnvironmentId) return;
    if (workspaceFolder !== null) {
      if (workspaceFolderSubmitting.current || !rawCwd.trim()) return;
      const path = resolveProjectPathForDispatch(
        rawCwd,
        currentProjectCwdForBrowse,
        browseEnvironmentPlatform,
      );
      if (path.length === 0) return;
      const isCurrent = isCurrentView ?? captureViewCurrent();
      if (
        hasUnrepresentableProjectPathWhitespace(
          rawCwd,
          browseEnvironmentPlatform,
          currentProjectCwdForBrowse,
        )
      ) {
        setWorkspaceFolderError(messages(projectPathWhitespaceMessage));
        return;
      }
      workspaceFolderSubmitting.current = true;
      setWorkspaceFolderPending(true);
      setWorkspaceFolderError(null);
      const result = await moveWorkspace({
        environmentId: workspaceFolder.thread.environmentId,
        input: {
          threadId: workspaceFolder.thread.threadId,
          target: { type: workspaceFolder.mode, path },
        },
      });
      workspaceFolderSubmitting.current = false;
      setWorkspaceFolderPending(false);
      if (result._tag === "Failure") {
        const message =
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`Could not change the workspace.`;
        if (isCurrent()) {
          setWorkspaceFolderError(message);
        } else {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not change the workspace.`,
              description: message,
            }),
          );
        }
        return;
      }
      toastManager.add({
        type: "success",
        title:
          workspaceFolder.mode === "project-directory"
            ? gt`Project folder updated`
            : gt`Thread workspace updated`,
      });
      if (isCurrent()) setOpen(false);
      return;
    }
    await handleAddProjectForEnvironment(
      {
        environmentId: browseEnvironmentId,
        rawCwd,
        platform: browseEnvironmentPlatform,
        currentProjectCwd: currentProjectCwdForBrowse,
      },
      isCurrentView,
    );
  };

  const newProjectPublishTargets =
    newProjectFlow === null ? [] : getNewProjectPublishTargets(sourceControlDiscovery.data ?? null);
  const newProjectPublishTarget = getNewProjectPublishTarget(
    newProjectPublishTargets,
    newProjectPublishKind,
  );
  const newProjectName = query.trim();
  const canSubmitNewProject =
    newProjectFlow !== null &&
    newProjectName.length > 0 &&
    !isCreatingNewProject &&
    canCreateProjectInEnvironment(browseEnvironment?.connection.phase);

  async function submitNewProject(): Promise<void> {
    if (newProjectFlow === null || !canSubmitNewProject || newProjectSubmittingRef.current) {
      return;
    }
    const isCurrent = captureViewCurrent();
    using projectOpen = captureProjectOpen();
    newProjectSubmittingRef.current = true;
    setIsCreatingNewProject(true);
    const created = await settlePromise(() =>
      createNewProject(
        {
          environmentId: newProjectFlow.environmentId,
          name: newProjectName,
          publishTo: newProjectPublishes ? newProjectPublishTarget : null,
        },
        (projectRef, project) => openSyncedProject(projectRef, project, projectOpen),
      ),
    );
    newProjectSubmittingRef.current = false;
    setIsCreatingNewProject(false);
    // Same outcome as the old try/finally: the rejection still surfaces to the caller.
    if (created._tag === "Failure") throw squashAtomCommandFailure(created);
    if (created.value && isCurrent()) setOpen(false);
  }

  function getDefaultCloneDestination(
    environmentId: EnvironmentId,
    remoteUrl: string,
    repository?: string,
  ): string {
    const environment = environments.find((candidate) => candidate.environmentId === environmentId);
    return getCloneDestinationPath(
      getAddProjectInitialQueryForEnvironment(environmentId),
      getCloneDirectoryPath(
        remoteUrl,
        environment?.serverConfig?.settings.ghqCloneLayout === true,
        repository,
      ),
    );
  }

  async function submitAddProjectCloneFlow(destinationPathInput?: string): Promise<void> {
    if (!addProjectCloneFlow) {
      return;
    }
    if (!canCreateProjectInEnvironment(browseEnvironment?.connection.phase)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Environment unavailable`,
          description: browseEnvironment
            ? gt`${{ environment: browseEnvironment.label }} is not connected.`
            : gt`The selected environment is not connected.`,
        }),
      );
      return;
    }

    if (addProjectCloneFlow.step === "repository") {
      const rawRepository = query.trim();
      if (rawRepository.length === 0 || isRemoteProjectLookingUp) {
        return;
      }

      const incompleteOwnerMessage = githubIncompleteOwnerRepositoryMessage(
        addProjectCloneFlow.source,
        rawRepository,
        messages,
      );
      if (incompleteOwnerMessage) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Repository name incomplete`,
            description: incompleteOwnerMessage,
          }),
        );
        return;
      }

      const provider = addProjectRemoteSourceProvider(addProjectCloneFlow.source);
      if (!provider) {
        const remoteUrl = normalizePastedCloneUrl(rawRepository, {
          discovery: sourceControlDiscovery.data,
          settings: browseEnvironment?.serverConfig?.settings,
          projects,
        });
        const destinationPath = getDefaultCloneDestination(
          addProjectCloneFlow.environmentId,
          remoteUrl,
        );
        setAddProjectCloneFlow({
          step: "confirm",
          environmentId: addProjectCloneFlow.environmentId,
          source: addProjectCloneFlow.source,
          repositoryInput: rawRepository,
          repository: null,
          remoteUrl,
        });
        setHighlightedItemValue(null);
        setQuery(destinationPath);
        setBrowseGeneration((generation) => generation + 1);
        return;
      }

      setIsRemoteProjectLookingUp(true);
      const lookupGeneration = ++cloneLookupGeneration.current;
      const lookupResult = await lookupRepository({
        environmentId: addProjectCloneFlow.environmentId,
        input: {
          provider,
          repository: rawRepository,
        },
      });
      if (lookupGeneration !== cloneLookupGeneration.current) return;
      setIsRemoteProjectLookingUp(false);
      if (lookupResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(lookupResult)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Repository lookup failed`,
              description: errorMessage(squashAtomCommandFailure(lookupResult), messages),
            }),
          );
        }
        return;
      }
      const repository = lookupResult.value;
      const remoteUrl = getDefaultCloneUrl(repository);
      const destinationPath = getDefaultCloneDestination(
        addProjectCloneFlow.environmentId,
        remoteUrl,
        repository.nameWithOwner,
      );
      setAddProjectCloneFlow({
        step: "confirm",
        environmentId: addProjectCloneFlow.environmentId,
        source: addProjectCloneFlow.source,
        repositoryInput: rawRepository,
        repository,
        remoteUrl,
      });
      setHighlightedItemValue(null);
      setQuery(destinationPath);
      setBrowseGeneration((generation) => generation + 1);
      return;
    }

    const destinationInput = destinationPathInput ?? query;
    const rawDestination = destinationInput.trim();
    if (
      !readEnvironmentScope(addProjectCloneFlow.environmentId, AuthSourceControlWriteScope) ||
      !readEnvironmentScope(addProjectCloneFlow.environmentId, AuthOrchestrationOperateScope)
    ) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Clone unavailable`,
          description: gt`This connection needs permission to write source control and add projects.`,
        }),
      );
      return;
    }
    if (rawDestination.length === 0 || isRemoteProjectCloning) return;

    if (isUnsupportedWindowsProjectPath(rawDestination, browseEnvironmentPlatform)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Clone failed`,
          description: gt`Windows-style paths are only supported on Windows.`,
        }),
      );
      return;
    }

    if (isExplicitRelativeProjectPath(rawDestination) && !currentProjectCwdForBrowse) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Clone failed`,
          description: gt`Relative paths require an active project.`,
        }),
      );
      return;
    }

    if (
      hasUnrepresentableProjectPathWhitespace(
        destinationInput,
        browseEnvironmentPlatform,
        currentProjectCwdForBrowse,
      )
    ) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Clone failed`,
          description: messages(projectPathWhitespaceMessage),
        }),
      );
      return;
    }

    const destinationPath = resolveProjectPathForDispatch(
      rawDestination,
      currentProjectCwdForBrowse,
      browseEnvironmentPlatform,
    );
    if (destinationPath.length === 0) {
      return;
    }

    const paletteAtStart = useCommandPaletteStore.getState();
    const flowGeneration = cloneLookupGeneration.current;
    using projectOpen = captureProjectOpen();
    browseNavigation.invalidate();
    setPendingBrowseItemValue(null);
    setIsRemoteProjectCloning(true);
    const startResult = await startProjectClone({
      environmentId: addProjectCloneFlow.environmentId,
      input: {
        projectId: newProjectId(),
        title: inferProjectTitleFromPath(destinationPath),
        createdAt: new Date().toISOString(),
        remoteUrl: addProjectCloneFlow.remoteUrl,
        destinationPath,
      },
    });
    setIsRemoteProjectCloning(false);
    if (startResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(startResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Clone failed`,
            description: errorMessage(squashAtomCommandFailure(startResult), messages),
          }),
        );
      }
      return;
    }
    const palette = useCommandPaletteStore.getState();
    if (
      palette.session !== paletteAtStart.session ||
      (palette.open &&
        (palette !== paletteAtStart || cloneLookupGeneration.current !== flowGeneration))
    ) {
      return;
    }
    if (palette.open) setOpen(false);
    const projectRef = scopeProjectRef(
      addProjectCloneFlow.environmentId,
      startResult.value.projectId,
    );
    const project = await waitForProject(
      projectRef,
      addProjectDraftId === null ? 3_000 : 6_000,
    ).catch(() => null);
    const paletteAfterSync = useCommandPaletteStore.getState();
    if (paletteAfterSync.open || paletteAfterSync.session !== paletteAtStart.session) return;
    const navigationResult = await settlePromise(() =>
      openSyncedProject(projectRef, project, projectOpen),
    );
    if (navigationResult._tag === "Failure") {
      const error = squashAtomCommandFailure(navigationResult);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to open project`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        }),
      );
    }
  }

  const browseTo = async (name: string): Promise<void> => {
    if (isCloneStarting) return;
    const nextQuery = pinnedCloneDirectoryName
      ? getCloneDestinationBrowsePath({
          browseDirectoryPath: browsePath.directoryPath,
          selectedDirectoryName: name,
          cloneDirectoryName: pinnedCloneDirectoryName,
          caseSensitive: !isWindowsPlatform(browseEnvironmentPlatform),
        })
      : appendBrowsePathSegment(browsePath.directoryPath, name);
    const entry = visibleBrowseEntries.find((candidate) => candidate.name === name);
    await runBrowseNavigation(
      entry ? `browse:${entry.fullPath}` : null,
      () => prefetchBrowsePath(getBrowseDirectoryPath(nextQuery)),
      () => {
        setHighlightedItemValue(null);
        setQuery(nextQuery);
        setBrowseGeneration((generation) => generation + 1);
      },
    );
  };

  const browseUp = async (): Promise<void> => {
    if (isCloneStarting) return;
    const parentPath = browsePath.parentPath;
    if (parentPath === null) {
      return;
    }

    const nextQuery = getCloneDestinationPath(parentPath, pinnedCloneDirectoryName);
    await runBrowseNavigation(
      "browse:up",
      () => prefetchBrowsePath(parentPath),
      () => {
        setHighlightedItemValue(null);
        setQuery(nextQuery);
        setBrowseGeneration((generation) => generation + 1);
      },
    );
  };

  const resolvedAddProjectPath = hasTrailingPathSeparator(query)
    ? (browseResult?.parentPath ?? query.trim())
    : (exactBrowseEntry?.fullPath ?? query.trim());

  const canBrowseUp = !relativePathNeedsActiveProject && browsePath.canBrowseUp;

  const browseGroups = buildBrowseGroups(
    {
      browseEntries: visibleBrowseEntries,
      browseQuery: query,
      canBrowseUp,
      upIcon: <CornerLeftUpIcon className={ITEM_ICON_CLASS} />,
      directoryIcon: <FolderIcon className={ITEM_ICON_CLASS} />,
      browseUp,
      browseTo,
    },
    messages,
  );
  const cloneDestinationBrowseGroups = browseGroups.map((group) => ({
    ...group,
    ...(group.value === "directories" ? { label: gt`Select where to clone` } : {}),
    items: isCloneStarting ? group.items.map((item) => ({ ...item, disabled: true })) : group.items,
  }));

  const newProjectsRoot = newProjectFlow ? newProjectsRootFor(newProjectFlow.environmentId) : null;
  const newProjectPathPreview =
    newProjectsRoot === null ? null : getNewProjectPathPreview(newProjectsRoot, newProjectName);
  const newProjectPublishToggleValue = "new-project:publish";
  const showExistingProjectSources = (environmentId: EnvironmentId) => {
    const sourcesEnvironmentId = newProjectFlow?.sourcesEnvironmentId ?? null;
    if (sourcesEnvironmentId === environmentId) {
      popView();
      return;
    }
    if (sourcesEnvironmentId !== null) {
      dispatchSearch({ type: "back" });
    }
    popView();
    startAddProjectSourceSelection(environmentId);
  };
  const switchNewProjectEnvironment = (environmentId: EnvironmentId) => {
    setNewProjectFlow((flow) => (flow === null ? flow : { ...flow, environmentId }));
    setAddProjectEnvironmentId(environmentId);
  };
  const selectedNewProjectEnvironment =
    newProjectFlow === null
      ? undefined
      : newProjectEnvironmentOptions.find(
          (option) => option.environmentId === newProjectFlow.environmentId,
        );
  const showNewProjectMachines =
    newProjectFlow !== null &&
    (newProjectEnvironmentOptions.length > 1 ||
      (selectedNewProjectEnvironment === undefined && newProjectEnvironmentOptions.length > 0));
  const newProjectEnvironmentLabel = showNewProjectMachines
    ? (selectedNewProjectEnvironment?.label ??
      environmentLabelById.get(newProjectFlow.environmentId) ??
      null)
    : null;
  const newProjectMachineGroup: CommandPaletteView["groups"][number] | null =
    !showNewProjectMachines || newProjectFlow === null
      ? null
      : {
          value: "new-project-machines",
          label: gt`Environments`,
          items: newProjectEnvironmentOptions.map((option) => ({
            ...buildEnvironmentItem(
              option,
              `new-project:environment:${option.environmentId}`,
              switchNewProjectEnvironment,
            ),
            ...(isCreatingNewProject ? { disabled: true } : {}),
            ...(option.environmentId === newProjectFlow.environmentId
              ? {
                  titleTrailingContent: (
                    <CheckIcon className="ms-auto size-4 shrink-0 text-muted-foreground/70" />
                  ),
                }
              : {}),
          })),
        };
  const newProjectExistingGroup: CommandPaletteView["groups"][number] | null =
    newProjectFlow === null
      ? null
      : {
          value: "new-project-existing",
          label: "",
          items: [
            {
              kind: "action",
              value: "new-project:existing",
              searchTerms: [],
              title: gt`Add existing project`,
              description: gt`Open a folder or clone a repository`,
              icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
              titleTrailingContent: (
                <ChevronRightIcon className="-me-0.5 ms-auto size-4 shrink-0 text-muted-foreground/70" />
              ),
              keepOpen: true,
              run: async () => {
                showExistingProjectSources(newProjectFlow.environmentId);
              },
            },
          ],
        };
  const newProjectOptionGroups: CommandPaletteView["groups"] =
    newProjectPublishTarget === null || newProjectPathPreview === null
      ? []
      : [
          {
            value: "new-project-options",
            label: gt`Options`,
            items: [
              {
                kind: "action",
                value: newProjectPublishToggleValue,
                searchTerms: [],
                title:
                  newProjectPublishTargets.length > 1
                    ? gt`Create private repository`
                    : gt`Create private repository on ${{ host: sourceControlProviderName(newProjectPublishTarget.definition.kind) }}`,
                description:
                  newProjectName.length > 0
                    ? getNewProjectRepository(newProjectPublishTarget, newProjectPathPreview)
                    : (newProjectPublishTarget.owner ??
                      gt`Your ${{ host: sourceControlProviderName(newProjectPublishTarget.definition.kind) }} account`),
                icon: sourceControlHostIcon(newProjectPublishTarget.definition, ITEM_ICON_CLASS),
                titleTrailingContent: (
                  <span className="ms-auto flex items-center gap-2">
                    {newProjectPublishTargets.length > 1 ? (
                      <NewProjectPublishHostPicker
                        disabled={isCreatingNewProject}
                        targets={newProjectPublishTargets}
                        value={newProjectPublishTarget.definition.kind}
                        onValueChange={setNewProjectPublishKind}
                      />
                    ) : null}
                    <span className="pointer-events-none flex">
                      <Checkbox checked={newProjectPublishes} tabIndex={-1} aria-hidden />
                    </span>
                  </span>
                ),
                ...(isCreatingNewProject ? { disabled: true } : {}),
                keepOpen: true,
                checked: newProjectPublishes,
                run: async () => {
                  setNewProjectPublishes((publishes) => !publishes);
                },
              },
            ],
          },
        ];

  let displayedGroups: CommandPaletteView["groups"] = sidebarGroups ?? filteredGroups;
  if (newProjectFlow !== null) {
    displayedGroups = [
      ...(newProjectMachineGroup ? [newProjectMachineGroup] : []),
      ...newProjectOptionGroups,
      ...(newProjectExistingGroup ? [newProjectExistingGroup] : []),
    ];
  } else if (addProjectCloneFlow?.step === "repository") {
    displayedGroups = [];
  } else if (addProjectCloneFlow?.step === "confirm") {
    displayedGroups = relativePathNeedsActiveProject ? [] : cloneDestinationBrowseGroups;
  } else if (isBrowsing || workspaceFolder !== null) {
    displayedGroups = isBrowsing && !relativePathNeedsActiveProject ? browseGroups : [];
  }
  const resultRows = buildCommandPaletteRows(displayedGroups);
  const autoHighlightsFirstRow =
    !isBrowsing && !isRemoteProjectCloneFlow && newProjectFlow === null;
  const findItemInView = (highlightedItemValue: string | null) =>
    findHighlightedCommandPaletteItem(
      displayedGroups,
      highlightedItemValue ?? (autoHighlightsFirstRow ? (resultRows.itemValues[0] ?? null) : null),
    );
  // Stable, so Enter, copy and numbered shortcuts read the new rows after their flushSync.
  const findActiveItem = useStableCallback(findItemInView);

  const pickingOpenBeside = openBesideEdge !== null && paletteMode === "root";
  const openBesidePlaceholder = !pickingOpenBeside
    ? null
    : openBesideEdge === "right"
      ? gt`Open a thread on the right...`
      : gt`Open a thread below...`;
  const findShortcutItem = useStableCallback((command: string | null | undefined) =>
    displayedGroups
      // A setting row only shows its keybinding; pressing those keys never opens the setting.
      .flatMap((group) => (group.value === "settings-search" ? [] : group.items))
      .find((item) => item.shortcutCommand === command),
  );

  const inputPlaceholder = threadsOnly
    ? gt`Search threads`
    : workspaceFolder !== null
      ? gt`Choose a workspace folder`
      : newProjectFlow !== null
        ? gt`Project name`
        : (remoteProjectInputPlaceholder(addProjectCloneFlow, messages) ??
          openBesidePlaceholder ??
          getCommandPaletteInputPlaceholder(paletteMode, messages));
  const isSubmenu = paletteMode === "submenu" || paletteMode === "submenu-browse";
  const handleSubmenuEscape = useStableCallback((): boolean => {
    if (!isSubmenu) return false;
    popView();
    return true;
  });
  useImperativeHandle(props.submenuEscapeRef, () => handleSubmenuEscape, [handleSubmenuEscape]);
  // Subscribe only to what the input and footer show, so an ordinary move renders just its rows.
  const hasHighlightedBrowseItem = useStore(
    highlight,
    ({ value }) => value?.startsWith("browse:") ?? false,
  );
  const hasHighlightedThread = useStore(
    highlight,
    ({ value }) => findItemInView(value)?.threadRef !== undefined,
  );
  const canWriteSourceControl = useEnvironmentScope(
    addProjectCloneFlow?.environmentId ?? null,
    AuthSourceControlWriteScope,
  );
  const canCreateClonedProject = useEnvironmentScope(
    addProjectCloneFlow?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const canCloneProject = canWriteSourceControl && canCreateClonedProject;
  const isCloneDestinationStep = addProjectCloneFlow?.step === "confirm";
  const canSubmitBrowsePath =
    isBrowsing &&
    !relativePathNeedsActiveProject &&
    canCreateProject &&
    (workspaceFolder === null || (!workspaceFolderPending && query.trim().length > 0)) &&
    (!isCloneDestinationStep || canCloneProject) &&
    canCreateProjectInEnvironment(browseEnvironment?.connection.phase);
  const willCreateProjectPath =
    workspaceFolder === null &&
    canSubmitBrowsePath &&
    !isBrowsePending &&
    browseAccessError === null &&
    query.trim().length > 0 &&
    !hasHighlightedBrowseItem &&
    (hasTrailingPathSeparator(query) ? !browseResult : exactBrowseEntry === null);
  const useMetaForMod = isMacPlatform(navigator.platform);
  const submitModifierLabel = useMetaForMod ? "\u2318" : "Ctrl";
  const submitActionLabel =
    workspaceFolder !== null
      ? gt`Use folder`
      : isCloneDestinationStep
        ? willCreateProjectPath
          ? gt`Create & Clone`
          : gt`Clone`
        : willCreateProjectPath
          ? gt`Create & Add`
          : gt`Add`;
  const addShortcutLabel = hasHighlightedBrowseItem ? `${submitModifierLabel} Enter` : "Enter";
  const hasHighlightedNewProjectItem = useStore(
    highlight,
    ({ value }) => newProjectFlow !== null && value !== null,
  );
  const isPublishToggleHighlighted = useStore(
    highlight,
    ({ value }) => newProjectFlow !== null && value === newProjectPublishToggleValue,
  );
  const createShortcutLabel = hasHighlightedNewProjectItem
    ? `${submitModifierLabel} Enter`
    : "Enter";
  const remoteProjectButtonLabel = addProjectCloneFlow
    ? addProjectCloneFlow.source === "url"
      ? gt`Continue`
      : gt`Lookup`
    : null;
  const isRemoteProjectPending = isRemoteProjectLookingUp || isRemoteProjectCloning;
  const canSubmitRemoteProjectFlow =
    addProjectCloneFlow?.step === "repository" &&
    query.trim().length > 0 &&
    canCreateProjectInEnvironment(browseEnvironment?.connection.phase) &&
    !isRemoteProjectPending;
  const fileManagerName = getLocalFileManagerName(navigator.platform, messages);
  // The native WSL picker can strip the distro name when it converts a UNC path.
  const workspaceCanUseFileManager =
    browseEnvironmentIsDesktopLocal &&
    !(isWindowsPlatform(navigator.platform) && browseEnvironmentPlatform === "Linux") &&
    (browseEnvironmentId === primaryEnvironmentId || browseDesktopInstanceId !== null);
  const canOpenProjectFromFileManager =
    isBrowsing &&
    browseEnvironmentId !== null &&
    (workspaceFolder === null
      ? browseEnvironmentId === primaryEnvironmentId ||
        (browseEnvironmentIsDesktopLocal && browseDesktopInstanceId !== null)
      : workspaceCanUseFileManager) &&
    typeof window !== "undefined" &&
    window.desktopBridge !== undefined;
  const fileManagerInitialPath = canOpenProjectFromFileManager
    ? resolveFolderPickerInitialPath({
        browseDirectoryPath,
        browseParentPath: browseResult?.parentPath,
        currentProjectCwd: currentProjectCwdForBrowse,
        platform: browseEnvironmentPlatform,
      })
    : undefined;

  function isPrimaryModifierPressed(event: KeyboardEvent<HTMLInputElement>): boolean {
    return useMetaForMod ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  }

  const canSortSearch =
    !isSubmenu &&
    !isBrowsing &&
    !isActionsOnly &&
    !isLinkedThreadSearch &&
    threadSearchQuery.trim().length > 0;
  /** The row the user means, once the rows match the typed text. */
  function settleHighlightedItem(highlightedItemValue: string | null) {
    const rowsAreStale = deferredQuery !== query;
    if (rowsAreStale) flushSync(() => setEnteredSearch(searchState));
    // The new rows move the highlight to whatever took its position, so look up the row chosen before.
    return findActiveItem(highlightedItemValue) ?? (rowsAreStale ? findActiveItem(null) : null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const highlightedItemValue = highlight.getState().value;
    const composing = isImeComposing(event);
    if (
      canSortSearch &&
      !composing &&
      isPrimaryModifierPressed(event) &&
      !event.altKey &&
      !event.shiftKey &&
      event.code === "KeyS"
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleSort();
      return;
    }
    if (event.key === "Enter" && (event.repeat || composing)) {
      if (!composing) event.preventDefault();
      (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
      return;
    }

    const isCopy = matchesKeybindingShortcut(event, COPY_SHORTCUT, navigator.platform);
    if (isCopy && event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;

    const command = resolveShortcutCommand(event, keybindings, {
      platform: navigator.platform,
      context: { modelPickerOpen: false, editableFocus: true },
    });
    if (command === "thread.pin") {
      const highlightedItem = findActiveItem(highlightedItemValue);
      if (highlightedItem?.kind === "action" && highlightedItem.pin) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) highlightedItem.pin.toggle();
        return;
      }
    }
    // Global new-thread and thread action handlers ignore shortcuts while the palette is open.
    const isJump = threadJumpIndexFromCommand(command ?? "") !== null;
    const runsListedItem =
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229 &&
      (command === "chat.new" ||
        command === "chat.newLocal" ||
        command === "chat.newWithoutProject" ||
        (command !== null && THREAD_ACTION_COMMANDS.has(command)));
    if (isJump && deferredQuery !== query) flushSync(() => setEnteredSearch(searchState));
    const matchingItem = isJump || runsListedItem ? findShortcutItem(command) : undefined;
    if (isJump || matchingItem) {
      (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
      event.preventDefault();
      event.stopPropagation();
      if (matchingItem) {
        executeItem(matchingItem);
      }
      return;
    }
    if (command === "thread.copyReference") {
      event.preventDefault();
      event.stopPropagation();
      if (activeThreadReferenceCopyTarget === null) return;
      setOpen(false);
      void copyActiveThreadReference();
      return;
    }
    if (isCopy && command === null && !composing && !event.repeat) {
      const item = settleHighlightedItem(highlightedItemValue);
      if (item?.threadRef) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        void copyThreadReference(
          threadChipCopyTarget(
            item.threadRef,
            typeof item.title === "string" ? item.title : (item.searchTitle ?? ""),
            messages,
          ),
          { notifySuccess: true },
        );
      }
      return;
    }

    if (command === "chat.find" && activeThreadKey !== null && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      if (supportsThreadFind) openThreadFind(activeThreadKey);
      else
        toastManager.add({
          id: "thread-find-unavailable",
          title: gt`Thread search is unavailable on this server.`,
          description: gt`Update the server to enable it.`,
        });
      return;
    }

    if (command === "thread.fork" && forkThreadItem !== null && !forkThreadItem.disabled) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) executeItem(forkThreadItem);
      return;
    }

    if (command === "thread.sideChat" && sideChatItem !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) executeItem(sideChatItem);
      return;
    }

    if (addProjectCloneFlow?.step === "repository" && event.key === "Enter") {
      event.preventDefault();
      void submitAddProjectCloneFlow();
      return;
    }

    if (
      newProjectFlow !== null &&
      event.key === "Enter" &&
      (!hasHighlightedNewProjectItem || isPrimaryModifierPressed(event)) &&
      // Enter that confirms an IME composition is part of typing the name.
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      // Base UI would otherwise also click the highlighted row.
      (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
      event.preventDefault();
      void submitNewProject();
      return;
    }

    const shouldSubmitBrowsePath =
      canSubmitBrowsePath &&
      event.key === "Enter" &&
      (!hasHighlightedBrowseItem || isPrimaryModifierPressed(event));

    if (shouldSubmitBrowsePath) {
      event.preventDefault();
      if (isCloneDestinationStep) {
        void submitAddProjectCloneFlow(resolvedAddProjectPath);
      } else {
        void submitBrowseFolder(resolvedAddProjectPath);
      }
      return;
    }

    // Alt+Enter opens the highlighted thread beside the focused chat pane.
    if (
      event.key === "Enter" &&
      event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.nativeEvent.isComposing
    ) {
      const highlightedItem = findHighlightedCommandPaletteItem(
        displayedGroups,
        highlightedItemValue,
      );
      if (highlightedItem?.value.startsWith("thread:")) {
        (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
        event.preventDefault();
        event.stopPropagation();
        useChatPaneStore.getState().requestOpenToSide("right");
        executeItem(highlightedItem);
      }
      return;
    }
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;

    if (
      event.key === "Backspace" &&
      query === "" &&
      isSubmenu &&
      !event.repeat &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      popView();
      return;
    }

    if (event.key === "Tab" && isBrowsing && !relativePathNeedsActiveProject) {
      if (isImeComposing(event)) return;
      const claimTab = () => {
        (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
        event.preventDefault();
      };
      if (highlightedItemValue === "browse:up") {
        claimTab();
        void browseUp();
        return;
      }
      const highlightedEntry = visibleBrowseEntries.find(
        (entry) => `browse:${entry.fullPath}` === highlightedItemValue,
      );
      const completion = highlightedEntry
        ? { name: highlightedEntry.name, isComplete: true }
        : getFilesystemBrowseTabCompletion(visibleBrowseEntries, browsePath.filterQuery);
      if (completion?.isComplete) {
        claimTab();
        void browseTo(completion.name);
      } else if (completion && !pinnedCloneDirectoryName) {
        claimTab();
        setHighlightedItemValue(null);
        setQuery(`${browsePath.directoryPath}${completion.name}`);
      } else if (isBrowsePending) {
        // Nothing to complete yet; keep Tab so a fast typist is not thrown out while entries load.
        claimTab();
      }
      return;
    }

    // Base UI clicks the highlighted row on Enter, which does nothing once the
    // virtualized list has unmounted it, so run the tracked highlight directly.
    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      const rowsAreStale = deferredQuery !== query;
      const highlightedItem = settleHighlightedItem(highlightedItemValue);
      if (highlightedItem || rowsAreStale) {
        (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
        event.preventDefault();
        event.stopPropagation();
      }
      if (highlightedItem) executeItem(highlightedItem);
    }
  }

  function executeItem(item: CommandPaletteActionItem | CommandPaletteSubmenuItem): void {
    if (item.disabled) {
      return;
    }

    if (item.kind === "submenu") {
      pushPaletteView(item);
      return;
    }

    if (!item.keepOpen) {
      setOpen(false);
    }

    // The split picker arms the pane store only as a row runs, so nothing stays armed while it is merely open.
    if (openBesideEdge !== null && !item.keepOpen) {
      useChatPaneStore.getState().requestOpenToSide(openBesideEdge);
    }
    const openToSide = useChatPaneStore.getState().openToSide;
    void item
      .run()
      .catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Unable to run command`,
            description: thrownErrorMessage(error, messages) ?? gt`An unexpected error occurred.`,
          }),
        );
      })
      .finally(() => {
        // A request to open beside the focused pane belongs to this pick. If the pick did not
        // open a thread, it lapses rather than splitting some later navigation.
        requestAnimationFrame(() => {
          if (openToSide !== null && useChatPaneStore.getState().openToSide === openToSide) {
            useChatPaneStore.getState().cancelOpenToSide();
          }
        });
      });
  }

  const handleOpenProjectFromFileManager = async () => {
    if (!canOpenProjectFromFileManager || isPickingProjectFolder) {
      return;
    }
    const api = readLocalApi();
    if (!api) {
      return;
    }

    const paletteAtPick = useCommandPaletteStore.getState();
    const isViewAtPickCurrent = captureViewCurrent();
    const flowGeneration = cloneLookupGeneration.current;
    const folderSelectionIsStale = () =>
      (addProjectCloneFlow?.step === "confirm" || workspaceFolder !== null) &&
      (useCommandPaletteStore.getState() !== paletteAtPick ||
        cloneLookupGeneration.current !== flowGeneration);

    setIsPickingProjectFolder(true);
    let pickedPath: string | null = null;
    let desktopWslState: DesktopWslState | null = null;
    try {
      desktopWslState =
        browseEnvironmentId === primaryEnvironmentId && browseEnvironmentPlatform === "Linux"
          ? ((await window.desktopBridge?.getWslState().catch(() => null)) ?? null)
          : null;
      // A WSL-only primary has no secondary bootstrap, so resolve its instance
      // id from desktop settings. Windows and combo-mode primaries still omit
      // the target to preserve the native primary picker. The desktop converts
      // a WSL UNC selection back to a Linux path before returning.
      const pickerTargetEnvironmentId = resolveProjectPickerTarget({
        browseEnvironmentId,
        primaryEnvironmentId,
        desktopInstanceId: browseDesktopInstanceId,
        wslConfiguration: desktopWslState,
      });
      const pickerOptions = {
        ...(fileManagerInitialPath ? { initialPath: fileManagerInitialPath } : {}),
        ...(pickerTargetEnvironmentId ? { targetEnvironmentId: pickerTargetEnvironmentId } : {}),
      };
      if (!folderSelectionIsStale()) {
        pickedPath = await api.dialogs.pickFolder(
          Object.keys(pickerOptions).length > 0 ? pickerOptions : undefined,
        );
      }
    } catch {
      setIsPickingProjectFolder(false);
      return;
    }
    setIsPickingProjectFolder(false);
    if (!pickedPath || folderSelectionIsStale()) {
      return;
    }
    const wslPath = parseWslUncPath(pickedPath);
    if (
      hasUnrepresentableProjectPathWhitespace(
        wslPath?.linuxPath ?? pickedPath,
        wslPath ? "Linux" : browseEnvironmentPlatform,
      )
    ) {
      const description = gt`This folder's name ends in whitespace, which project paths cannot keep. Rename the folder, then choose it again.`;
      if (workspaceFolder !== null) {
        setWorkspaceFolderError(description);
      } else {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title:
              addProjectCloneFlow?.step === "confirm"
                ? gt`Clone failed`
                : gt`Failed to add project`,
            description,
          }),
        );
      }
      return;
    }
    if (wslPath) {
      if (desktopWslState === null) {
        desktopWslState = (await window.desktopBridge?.getWslState().catch(() => null)) ?? null;
        if (folderSelectionIsStale()) return;
      }
      let primaryRunningDistro: string | null = null;
      try {
        primaryRunningDistro =
          window.desktopBridge
            ?.getLocalEnvironmentBootstraps()
            .find((bootstrap) => bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID)?.runningDistro ??
          null;
      } catch {}
      const selection = resolveWslProjectSelection(
        pickedPath,
        applyWslEnvironmentConfiguration(
          environments.flatMap((environment) => {
            const backendId = desktopLocalBackendId(environment.entry.target);
            if (!backendId) {
              return [];
            }

            const bootstrap = desktopLocalBootstraps.find(
              (candidate) => candidate.httpBaseUrl === environment.displayUrl,
            );
            const runningDistro = bootstrap?.runningDistro ?? null;
            return [{ environmentId: environment.environmentId, backendId, runningDistro }];
          }),
          primaryEnvironmentId,
          desktopWslState ?? null,
          primaryRunningDistro,
        ),
      );
      if (!selection) {
        if (workspaceFolder !== null) {
          setWorkspaceFolderError(gt`Choose a folder on the thread's machine.`);
          return;
        }
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not add WSL project`,
            description: gt`Start the matching WSL backend, then choose the folder again.`,
          }),
        );
        return;
      }
      if (workspaceFolder !== null) {
        if (selection.environmentId !== workspaceFolder.thread.environmentId) {
          setWorkspaceFolderError(gt`Choose a folder on the thread's machine.`);
        } else {
          await submitBrowseFolder(selection.linuxPath, isViewAtPickCurrent);
        }
        return;
      }
      if (addProjectCloneFlow?.step === "confirm") {
        if (selection.environmentId !== addProjectCloneFlow.environmentId) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Clone failed`,
              description: gt`Choose a folder in the environment the repository is cloned into.`,
            }),
          );
          return;
        }
        await submitAddProjectCloneFlow(
          getCloneDestinationForPickedFolder({
            pickedPath: selection.linuxPath,
            cloneDirectoryName: pinnedCloneDirectoryName,
            caseSensitive: true,
          }),
        );
        return;
      }
      await handleAddProjectForEnvironment(
        {
          environmentId: selection.environmentId,
          rawCwd: selection.linuxPath,
          platform: "Linux",
          currentProjectCwd: null,
        },
        isViewAtPickCurrent,
      );
      return;
    }
    if (addProjectCloneFlow?.step === "confirm") {
      await submitAddProjectCloneFlow(
        getCloneDestinationForPickedFolder({
          pickedPath,
          cloneDirectoryName: pinnedCloneDirectoryName,
          caseSensitive: !isWindowsPlatform(browseEnvironmentPlatform),
        }),
      );
      return;
    }
    await submitBrowseFolder(pickedPath, isViewAtPickCurrent);
  };

  const submitButtonId = useId();
  const browseSubmitLabel =
    isCloneDestinationStep && !canCloneProject
      ? gt`This connection needs permission to write source control and add projects.`
      : canCreateProject
        ? `${submitActionLabel} (${addShortcutLabel})`
        : workspaceFolder !== null
          ? gt`This connection cannot change threads.`
          : gt`This connection cannot add projects.`;
  const inputAccessory =
    newProjectFlow !== null ? (
      <CommandPaletteSubmitButton
        id={submitButtonId}
        label={isCreatingNewProject ? gt`Creating` : gt`Create`}
        shortcutLabel={createShortcutLabel}
        ariaLabel={gt`Create (${{ shortcut: createShortcutLabel }})`}
        tooltip={gt`Create (${{ shortcut: createShortcutLabel }})`}
        disabled={!canSubmitNewProject}
        onSubmit={() => {
          void submitNewProject();
        }}
      />
    ) : addProjectCloneFlow?.step === "repository" ? (
      <CommandPaletteSubmitButton
        id={submitButtonId}
        label={isRemoteProjectPending ? gt`Working` : remoteProjectButtonLabel}
        shortcutLabel="Enter"
        ariaLabel={gt`${{ action: remoteProjectButtonLabel ?? gt`Continue` }} (Enter)`}
        tooltip={gt`${{ action: remoteProjectButtonLabel ?? gt`Continue` }} (Enter)`}
        disabled={!canSubmitRemoteProjectFlow}
        onSubmit={() => {
          void submitAddProjectCloneFlow();
        }}
      />
    ) : isBrowsing ? (
      <CommandPaletteSubmitButton
        id={submitButtonId}
        label={
          workspaceFolderPending
            ? gt`Saving…`
            : isCloneDestinationStep && isRemoteProjectPending
              ? gt`Cloning`
              : submitActionLabel
        }
        shortcutLabel={addShortcutLabel}
        ariaLabel={browseSubmitLabel}
        tooltip={browseSubmitLabel}
        disabled={
          !canCreateProject ||
          !canCreateProjectInEnvironment(browseEnvironment?.connection.phase) ||
          relativePathNeedsActiveProject ||
          (isCloneDestinationStep && (!canCloneProject || isRemoteProjectPending)) ||
          (workspaceFolder !== null && !canSubmitBrowsePath)
        }
        onSubmit={() => {
          if (relativePathNeedsActiveProject) {
            return;
          }
          if (isCloneDestinationStep) {
            void submitAddProjectCloneFlow(resolvedAddProjectPath);
          } else {
            void submitBrowseFolder(resolvedAddProjectPath);
          }
        }}
      />
    ) : null;

  const footerActionLabel =
    newProjectFlow !== null
      ? !hasHighlightedNewProjectItem
        ? gt`Create`
        : isPublishToggleHighlighted
          ? gt`Toggle`
          : gt`Select`
      : addProjectCloneFlow?.step === "repository"
        ? (remoteProjectButtonLabel ?? gt`Continue`)
        : !canSubmitBrowsePath || hasHighlightedBrowseItem
          ? gt`Select`
          : undefined;

  const searchShortcut =
    paletteMode === "root" && !pickingOpenBeside
      ? shortcutLabelForCommand(keybindings, "commandPalette.toggle")
      : null;
  const footerTrailing = canOpenProjectFromFileManager ? (
    <CommandFooterAction
      disabled={isPickingProjectFolder || workspaceFolderPending || isCloneStarting}
      onClick={() => {
        void handleOpenProjectFromFileManager();
      }}
    >
      {gt`Open in ${{ app: fileManagerName }}`}
    </CommandFooterAction>
  ) : !threadsOnly &&
    isThreadSearchPending &&
    !isLinkedThreadSearch &&
    !isBrowsing &&
    resultRows.rows.length > 0 ? (
    // In the footer, so the list keeps its height while message results may
    // still arrive below it.
    <span className="text-muted-foreground text-xs">
      <T>Searching messages…</T>
    </span>
  ) : canSortSearch ? (
    <CommandFooterAction
      aria-label={gt`Toggle search order`}
      aria-pressed={searchSort.newestFirst}
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggleSort}
    >
      <CommandShortcut>{useMetaForMod ? "⌘S" : "Ctrl+S"}</CommandShortcut>
      {messages(threadSearchSortLabel(searchSort.newestFirst))}
    </CommandFooterAction>
  ) : searchShortcut ? (
    <span className="hidden items-center gap-1 sm:flex">
      <CommandShortcut>{searchShortcut}</CommandShortcut>
      <T>Open search</T>
    </span>
  ) : null;

  return (
    <CommandPaletteContent
      key={`${viewStack.length}-${browseGeneration}-${isBrowsing}-${newProjectFlow ? "new-project" : (addProjectCloneFlow?.step ?? "none")}`}
      aria-label={threadsOnly ? gt`Search threads` : gt`Command palette`}
      autoHighlight={autoHighlightsFirstRow ? "always" : false}
      footerActionLabel={footerActionLabel}
      showCopyThreadHint={hasHighlightedThread && !hasSelectedText}
      footerTrailing={footerTrailing}
      inputAccessory={inputAccessory}
      inputProps={{
        className:
          hasHighlightedNewProjectItem || workspaceFolder !== null
            ? "*:data-[slot=autocomplete-input]:pr-38!"
            : addProjectCloneFlow?.step === "repository" || newProjectFlow !== null
              ? "*:data-[slot=autocomplete-input]:pr-32!"
              : isBrowsing
                ? browseInputEndPaddingClass({
                    willCreateProjectPath,
                    hasHighlightedBrowseItem,
                  })
                : undefined,
        placeholder: inputPlaceholder,
        readOnly: isCloneStarting,
        "aria-describedby": inputAccessory ? submitButtonId : undefined,
        ...(isBrowsing ? { dir: "ltr" } : {}),
        ...(isSubmenu
          ? {
              startAddon: (
                <button
                  type="button"
                  className="flex cursor-pointer items-center"
                  aria-label={gt`Back`}
                  onClick={popView}
                >
                  <ArrowLeftIcon />
                </button>
              ),
            }
          : isBrowsing
            ? { startAddon: workspaceFolder === null ? <FolderPlusIcon /> : <FolderIcon /> }
            : pickingOpenBeside
              ? { startAddon: openBesideEdge === "right" ? <ColumnsIcon /> : <RowsIcon /> }
              : {}),
        onKeyDown: handleKeyDown,
        onSelect: ({ currentTarget }) => {
          setHasSelectedText(currentTarget.selectionStart !== currentTarget.selectionEnd);
        },
      }}
      mode="none"
      items={resultRows.itemValues}
      virtualized
      onItemHighlighted={(value, eventDetails) => {
        highlightItem(typeof value === "string" ? value : null);
        if (eventDetails.reason === "keyboard" || eventDetails.reason === "pointer") {
          markSearchInteracted();
        }
        const rowIndex = resultRows.rowIndexByItemIndex[eventDetails.index];
        if (eventDetails.reason === "keyboard" && rowIndex !== undefined) {
          scrollCommandPaletteRowIntoView(
            resultListRef.current,
            rowIndex,
            eventDetails.index === 0,
          );
        }
      }}
      onValueChange={(nextQuery, { event }) => handleQueryChange(nextQuery, event.target)}
      pendingSelectionRef={remountSelectionRef}
      escapeLabel={isSubmenu || threadsOnly ? gt`Back` : undefined}
      showBackHint={isSubmenu}
      value={query}
    >
      {newProjectPathPreview !== null ? (
        <NewProjectSummary
          name={newProjectName}
          pathPreview={newProjectPathPreview}
          projectsRoot={newProjectsRoot}
          environmentLabel={newProjectEnvironmentLabel}
        />
      ) : null}
      {addProjectCloneFlow?.step === "confirm" ? (
        <RemoteRepositorySummary
          source={addProjectCloneFlow.source}
          title={
            addProjectCloneFlow.repository?.nameWithOwner ?? addProjectCloneFlow.repositoryInput
          }
          description={addProjectCloneFlow.repository?.url ?? addProjectCloneFlow.remoteUrl}
        />
      ) : null}
      {workspaceFolderError ? (
        <div role="alert" className="px-4 py-3 text-sm text-destructive">
          {workspaceFolderError}
        </div>
      ) : null}
      {browseAccessError ? (
        <div role="alert" className="px-4 py-3 text-sm text-muted-foreground">
          {browseAccessError}
        </div>
      ) : isBrowsePending && browseResult === null ? (
        <div role="status" className="px-4 py-3 text-sm text-muted-foreground">
          <T>Loading folders...</T>
        </div>
      ) : null}
      <CommandPaletteThreadQueryContext value={threadSearchQuery}>
        <CommandPaletteVirtualizedResults
          rows={resultRows.rows}
          listRef={resultListRef}
          highlight={highlight}
          highlightsFirstRow={autoHighlightsFirstRow}
          pendingItemValue={pendingBrowseItemValue}
          isActionsOnly={isActionsOnly}
          keybindings={keybindings}
          onExecuteItem={executeItem}
          onInteract={holdSearchOrder}
          onHoverItem={(value) => {
            if (highlight.getState().value !== null) return;
            highlightItem(value);
            markSearchInteracted();
          }}
          {...(threadsOnly
            ? {
                emptyStateMessage: isThreadSearchPending
                  ? gt`Searching…`
                  : isThreadSearchFailed
                    ? gt`Search failed`
                    : gt`No threads found.`,
              }
            : addProjectCloneFlow?.step === "repository"
              ? {
                  emptyStateMessage:
                    addProjectCloneFlow.source === "url"
                      ? gt`Enter a Git clone URL and press Enter to continue.`
                      : gt`Enter a repository path and press Enter to look it up.`,
                }
              : addProjectCloneFlow?.step === "confirm"
                ? { emptyStateMessage: gt`Choose a destination path and press Enter to clone.` }
                : relativePathNeedsActiveProject
                  ? { emptyStateMessage: gt`Relative paths require an active project.` }
                  : willCreateProjectPath
                    ? {
                        emptyStateMessage: gt`Press Enter to create this folder and add it as a project.`,
                      }
                    : isThreadSearchPending
                      ? { emptyStateMessage: gt`Searching thread messages…` }
                      : isThreadSearchFailed
                        ? { emptyStateMessage: gt`Couldn't search thread messages.` }
                        : {})}
        />
      </CommandPaletteThreadQueryContext>
    </CommandPaletteContent>
  );
}
