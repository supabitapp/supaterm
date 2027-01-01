import type { ToolCallDiffTarget } from "../../diffPanelStore";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import { formatFilePathForClipboard } from "@supaterm/client-runtime/media-actions";
import { resolveWorkspaceFilePath } from "@supaterm/shared/path";
import { useStableCallback } from "../../hooks/useStableCallback";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import type { DeviceServiceState } from "@supaterm/contracts/device";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PreviewSessionSnapshot } from "@supaterm/contracts/preview";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { useEffect } from "react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { usePaneInputOwner } from "../../chatPanes/paneScope";
import { useDiffPanelStore } from "../../diffPanelStore";
import { type ThreadPanelPresentation } from "../../rightPanelLayout";
import {
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  type FileTabMode,
  type RightPanelSurface,
  useRightPanelStore,
} from "../../rightPanelStore";
import { closeRightPanel } from "../../lib/closeRightPanel";
import { readThreadDetailsOpen, setThreadDetailsOpen } from "../../threadDetailsOpen";
import { requestWorkspaceContentFocus, requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { readThreadPreviewState, setActivePreviewTab } from "../../previewStateStore";
import { isBrowserSettingsReadError } from "../../browser/openFileInPreview";
import { addBrowserSurface } from "../preview/addBrowserSurface";
import { focusActivePanelTerminal, focusTerminal } from "../../lib/terminalFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { subscribePreviewAction } from "../preview/previewActionBus";
import { dockFloatingPreviewInPanel, panelBrowserTabId } from "../preview/agentOpenedPreviews";
import type { threadPullRequestPanelTarget } from "../pullRequest/pullRequestDetail.logic";
import { readLoadedDeviceState } from "../../state/device";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { openDeviceSetupDialog } from "./ChatOverlayHosts";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ChatShortcutCommands } from "./useChatShortcuts";
import { msg, useMessages } from "gt-react";

interface RightPanelActionsInput {
  readonly routeKind: "server" | "draft";
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeRightPanelSurface: RightPanelSurface | null;
  readonly serverSettings: ServerSettings | null;
  readonly pullRequestPanelTarget: ReturnType<typeof threadPullRequestPanelTarget> | null;
  readonly threadPanelPresentation: ThreadPanelPresentation;
  readonly isServerThread: boolean;
  /** The thread has a diff to show: a Git folder, or turns that changed tracked repositories. */
  readonly diffAvailable: boolean;
  readonly browserAvailable: boolean;
  readonly canOperatePreview: boolean;
  readonly diffOpen: boolean;
  readonly previewPanelOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly canMaximizeRightPanel: boolean;
  readonly rightPanelMaximized: boolean;
  readonly supportsPullRequests: boolean;
  readonly pullRequestsSurfaceAvailable: boolean;
  readonly subagentsSurfaceAvailable: boolean;
  readonly gitCwd: string | null;
  readonly activeProjectCwd: string | null;
  readonly onDiffPanelOpen: (() => void) | undefined;
}

export function needsDeviceSetup(
  loadedState: Pick<DeviceServiceState, "onboardingCompleted" | "hostStatus"> | null,
  serverSettings: Pick<ServerSettings, "enableDeviceSupport" | "deviceOnboardingCompleted"> | null,
): boolean {
  return loadedState !== null
    ? !loadedState.onboardingCompleted || loadedState.hostStatus === "disabled"
    : !serverSettings?.enableDeviceSupport || !serverSettings.deviceOnboardingCompleted;
}

/**
 * Opening, closing, and arranging the right panel's surfaces: browser, diff, files, pull
 * requests and device tabs.
 */
export function useRightPanelActions(input: RightPanelActionsInput) {
  const m = useMessages();
  const {
    routeKind,
    activeThreadRef,
    activeProject,
    activeRightPanelSurface,
    serverSettings,
    pullRequestPanelTarget,
    threadPanelPresentation,
    isServerThread,
    diffAvailable,
    browserAvailable,
    canOperatePreview,
    diffOpen,
    previewPanelOpen,
    rightPanelOpen,
    canMaximizeRightPanel,
    rightPanelMaximized,
    supportsPullRequests,
    pullRequestsSurfaceAvailable,
    subagentsSurfaceAvailable,
    gitCwd,
    activeProjectCwd,
    onDiffPanelOpen,
  } = input;
  const isPaneInputOwner = usePaneInputOwner();
  const view = useOwnerWindow();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const onToggleDiff = () => {
    if (!activeThreadRef) return false;
    const { byThreadKey, open, close } = useRightPanelStore.getState();
    const { surfaces } = selectThreadRightPanelState(byThreadKey, activeThreadRef);
    // Without a Git diff, only a retained tool-call diff still has something to show.
    const retainsToolCallDiff =
      surfaces.some((surface) => surface.kind === "diff") &&
      useDiffPanelStore.getState().byThreadKey[scopedThreadKey(activeThreadRef)]?.kind ===
        "tool-call";
    if (!diffAvailable && !diffOpen && !retainsToolCallDiff) return false;
    if (diffOpen) return close(activeThreadRef);
    onDiffPanelOpen?.();
    open(activeThreadRef, "diff");
  };

  const createBrowserSurface = (profileId?: string, duplicateFrom?: PreviewSessionSnapshot) => {
    if (!activeThreadRef || !canOperatePreview) return;
    void addBrowserSurface({
      threadRef: activeThreadRef,
      openPreview,
      ...(profileId === undefined ? {} : { profileId }),
      ...(duplicateFrom === undefined ? {} : { duplicateFrom }),
    }).then((result) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      if (isBrowserSettingsReadError(error)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Unable to open browser")),
            description: error.message,
          }),
        );
      }
    });
  };
  const duplicateBrowserSurface = (surface: RightPanelSurface) => {
    if (!activeThreadRef || surface.kind !== "preview" || !surface.resourceId) return;
    const snapshot = readThreadPreviewState(activeThreadRef).sessions[surface.resourceId];
    if (snapshot) createBrowserSurface(undefined, snapshot);
  };
  const duplicateBrowserSurfaceStable = useStableCallback(duplicateBrowserSurface);
  const createBrowserSurfaceStable = useStableCallback(createBrowserSurface);
  const addDiffSurface = () => {
    if (!activeThreadRef || !diffAvailable) return;
    useDiffPanelStore.getState().selectDefaultScope(activeThreadRef);
    useRightPanelStore.getState().open(activeThreadRef, "diff");
    onDiffPanelOpen?.();
  };
  const addDiffSurfaceStable = useStableCallback(addDiffSurface);
  const openChangesFromThreadPanel = (
    repositoryPath: string | null,
    scope: "branch" | "unstaged",
  ) => {
    if (!activeThreadRef) return;
    const diff = useDiffPanelStore.getState();
    if (repositoryPath === null) diff.selectDefaultScope(activeThreadRef, null);
    else diff.selectGitScope(activeThreadRef, scope, repositoryPath);
    useRightPanelStore.getState().open(activeThreadRef, "diff");
    onDiffPanelOpen?.();
  };
  const openChangesFromThreadPanelStable = useStableCallback(openChangesFromThreadPanel);
  const addFilesSurface = () => {
    if (!activeThreadRef || !activeProject) return;
    useRightPanelStore.getState().open(activeThreadRef, "files");
  };
  const addFilesSurfaceStable = useStableCallback(addFilesSurface);

  const addPullRequestsSurface = () => {
    if (!activeThreadRef || !pullRequestsSurfaceAvailable) return;
    useRightPanelStore.getState().open(activeThreadRef, "pull-requests");
  };
  const addPullRequestsSurfaceStable = useStableCallback(addPullRequestsSurface);
  const addArtifactsSurfaceStable = useStableCallback(() => {
    if (activeThreadRef) useRightPanelStore.getState().open(activeThreadRef, "artifacts");
  });
  const addSubagentsSurface = () => {
    if (!activeThreadRef || !subagentsSurfaceAvailable) return;
    useRightPanelStore.getState().open(activeThreadRef, "subagents");
  };
  const addSubagentsSurfaceStable = useStableCallback(addSubagentsSurface);

  const addDeviceSurface = () => {
    if (!activeThreadRef) return;
    if (needsDeviceSetup(readLoadedDeviceState(activeThreadRef.environmentId), serverSettings)) {
      openDeviceSetupDialog(scopedThreadKey(activeThreadRef));
      return;
    }
    useRightPanelStore.getState().open(activeThreadRef, "device");
  };
  const addDeviceSurfaceStable = useStableCallback(addDeviceSurface);

  const openFileSurface = (relativePath: string, tabMode?: FileTabMode) => {
    if (!activeThreadRef || !activeProject) return;
    useRightPanelStore.getState().openFile(activeThreadRef, relativePath, undefined, tabMode);
  };
  const openFileSurfaceStable = useStableCallback(openFileSurface);
  const keepFileSurface = (relativePath: string) => {
    if (!activeThreadRef) return;
    useRightPanelStore.getState().keepFile(activeThreadRef, relativePath);
  };
  const keepFileSurfaceStable = useStableCallback(keepFileSurface);

  const closePreviewPanel = () => {
    if (!activeThreadRef) return;
    // A desktop page stays mounted and focused after the panel closes, so no focus loss is seen.
    const focusedTabId = view.document.activeElement?.getAttribute("data-preview-server-tab");
    if (
      focusedTabId &&
      activeRightPanelSurface?.kind === "preview" &&
      activeRightPanelSurface.resourceId === focusedTabId
    )
      requestWorkspaceContentFocus(view.document);
    closeRightPanel(activeThreadRef, activeRightPanelSurface);
  };
  const closePreviewPanelStable = useStableCallback(closePreviewPanel);
  const togglePreviewPanel = () => {
    if (!activeThreadRef || !browserAvailable) return;
    if (previewPanelOpen) {
      closePreviewPanel();
      return;
    }
    if (!canOperatePreview) return;
    const panelSurface = selectSelectedRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      activeThreadRef,
    );
    const tabId = panelBrowserTabId(
      readThreadPreviewState(activeThreadRef),
      panelSurface?.kind === "preview" ? panelSurface.resourceId : null,
    );
    if (tabId) {
      useRightPanelStore.getState().openBrowser(activeThreadRef, tabId);
      dockFloatingPreviewInPanel(activeThreadRef);
    } else {
      createBrowserSurface();
    }
  };
  const togglePreviewPanelStable = useStableCallback(togglePreviewPanel);

  const activateRightPanelSurface = (surface: RightPanelSurface) => {
    if (!activeThreadRef) return;
    useRightPanelStore.getState().activateSurface(activeThreadRef, surface.id);
    dockFloatingPreviewInPanel(activeThreadRef);
    if (surface.kind === "preview" && surface.resourceId) {
      setActivePreviewTab(activeThreadRef, surface.resourceId);
    }
    if (surface.kind === "terminal") {
      focusTerminal(activeThreadRef, surface.activeTerminalId);
    }
    if (surface.kind === "diff" && !diffOpen) {
      onDiffPanelOpen?.();
    }
  };
  const activateRightPanelSurfaceStable = useStableCallback(activateRightPanelSurface);
  const toggleRightPanel = () => {
    if (!activeThreadRef) return;
    if (rightPanelOpen) {
      closePreviewPanel();
      return;
    }
    if (view === window) useRightPanelStore.getState().show(activeThreadRef);
    else useRightPanelStore.getState().toggleVisibility(activeThreadRef, true);
    dockFloatingPreviewInPanel(activeThreadRef);
    focusActivePanelTerminal(activeThreadRef);
  };
  const toggleRightPanelStable = useStableCallback(toggleRightPanel);
  const toggleThreadPanel = () => {
    if (!activeThreadRef || routeKind === "draft") return;
    if (threadPanelPresentation === "popover") {
      useRightPanelStore.getState().toggleThreadPanelPopover(activeThreadRef);
      return;
    }
    const open = readThreadDetailsOpen();
    if (!open) requestWorkspaceFocus({ area: "details" }, view.document);
    else if (view.document.activeElement?.closest('[data-workspace-area="details"]'))
      requestWorkspaceContentFocus(view.document);
    setThreadDetailsOpen(!open);
  };
  const toggleThreadPanelStable = useStableCallback(toggleThreadPanel);

  const toggleRightPanelMaximized = () => {
    if (!activeThreadRef) return;
    if (!rightPanelOpen) {
      // A closed panel opens straight into maximized.
      requestWorkspaceFocus({ area: "panel" }, view.document);
      useRightPanelStore.getState().requestMaximize(activeThreadRef);
      toggleRightPanel();
      return;
    }
    if (!canMaximizeRightPanel) return;
    if (!rightPanelMaximized) requestWorkspaceFocus({ area: "panel" }, view.document);
    useRightPanelStore.getState().setMaximized(activeThreadRef, !rightPanelMaximized);
  };
  const toggleRightPanelMaximizedStable = useStableCallback(toggleRightPanelMaximized);

  const copyRightPanelFilePath = (relativePath: string) => {
    const cwd = gitCwd ?? activeProjectCwd;
    const clipboardPath = formatFilePathForClipboard(
      cwd ? resolveWorkspaceFilePath(relativePath, cwd) : relativePath,
    );
    void writeTextToClipboard(clipboardPath).then(undefined, (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to copy path")),
          description: error instanceof Error ? error.message : m(msg("An error occurred.")),
        }),
      );
    });
  };
  const copyRightPanelFilePathStable = useStableCallback(copyRightPanelFilePath);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to the preview action bus to toggle the preview panel
  useEffect(
    () =>
      subscribePreviewAction((action) => {
        if (action === "toggle-panel" && isPaneInputOwner()) togglePreviewPanelStable();
      }, view),
    [isPaneInputOwner, togglePreviewPanelStable, view],
  );

  const addPullRequestSurface = () => {
    if (!supportsPullRequests || activeThreadRef === null || pullRequestPanelTarget === null)
      return;
    useRightPanelStore.getState().openPullRequest(activeThreadRef, pullRequestPanelTarget);
  };
  const addPullRequestSurfaceStable = useStableCallback(addPullRequestSurface);
  const onOpenToolDiffStable = useStableCallback((target: ToolCallDiffTarget) => {
    if (!isServerThread || !activeThreadRef) return;
    useDiffPanelStore.getState().selectToolCall(activeThreadRef, target);
    useRightPanelStore.getState().open(activeThreadRef, "diff");
    onDiffPanelOpen?.();
  });

  const shortcuts = {
    "rightPanel.toggle": () => toggleRightPanel(),
    "rightPanel.toggleMaximized": ({ repeat }) => {
      if (!repeat) toggleRightPanelMaximized();
    },
    "threadPanel.toggle": () => toggleThreadPanel(),
    "diff.toggle": () => onToggleDiff(),
  } satisfies ChatShortcutCommands;

  return {
    shortcuts,
    activateRightPanelSurfaceStable,
    addDeviceSurfaceStable,
    addDiffSurfaceStable,
    addFilesSurfaceStable,
    addPullRequestSurfaceStable,
    addPullRequestsSurfaceStable,
    addArtifactsSurfaceStable,
    addSubagentsSurfaceStable,
    closePreviewPanelStable,
    copyRightPanelFilePathStable,
    createBrowserSurface,
    createBrowserSurfaceStable,
    duplicateBrowserSurfaceStable,
    keepFileSurfaceStable,
    onOpenToolDiffStable,
    openChangesFromThreadPanelStable,
    openFileSurfaceStable,
    toggleRightPanelMaximizedStable,
    toggleRightPanelStable,
    toggleThreadPanelStable,
  };
}
