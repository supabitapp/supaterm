import { AuthPreviewOperateScope, type EnvironmentId } from "@supaterm/contracts";
import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import type { AnyRouter } from "@tanstack/react-router";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { dispatchPreviewAction, type PreviewAction } from "../components/preview/previewActionBus";
import { resolveScopedNewThreadProjectRef } from "../components/Sidebar.logic";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { isBrowserSurfaceFocused, isPanelFindAvailable } from "../lib/previewFocus";
import {
  createNewThreadHandler,
  readRouteThreadContext,
  startNewThreadInCurrentProject,
} from "../hooks/useHandleNewThread";
import { createScratchProjectActions } from "../hooks/useScratchProject";
import { getClientSettings } from "../hooks/useSettings";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { buildSidebarProjectSnapshots, resolveSidebarScope } from "../sidebarProjectGrouping";
import { readProjects } from "../state/entities";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { readEnvironmentScope } from "../state/session";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { type CommandHandler, type CommandHandlers, registerCommands } from "./dispatcher";
import { m } from "~/i18n/messages";
import { msg } from "gt-react";

const CHAT_ROUTE_ID = "/_chat";

function leavePullRequestsPage(router: AnyRouter) {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) activeElement.blur();
  if (router.state.location.state.__TSR_index !== 0) window.history.back();
  else void router.navigate({ to: "/" });
}

/**
 * New-thread, project picker and preview commands, live while a chat route shows
 * without a modal page over it. Everything is read at event time, so the scope
 * registers once; the route and the focused-pane DOM name the split pane to act on.
 */
export function installChatRouteCommands(router: AnyRouter): () => void {
  const handleNewThread = createNewThreadHandler(router);
  const primaryEnvironmentId = () => appAtomRegistry.get(primaryEnvironmentIdAtom);
  const scratch = createScratchProjectActions({
    environments: () =>
      [...appAtomRegistry.get(environmentPresentations.presentationsAtom)].map(
        ([environmentId, presentation]) => ({ ...presentation, environmentId }),
      ),
    primaryEnvironmentId,
    projects: readProjects,
    registry: appAtomRegistry,
    handleNewThread,
  });

  const readRouteTarget = () => resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const readRouteThreadRef = () => {
    const target = readRouteTarget();
    return target?.kind === "server" ? target.threadRef : null;
  };
  const readRouteEnvironmentId = () => {
    const target = readRouteTarget();
    if (!target || target.kind === "linked") return null;
    return target.kind === "server"
      ? target.threadRef.environmentId
      : (useComposerDraftStore.getState().getDraftSession(target.draftId)?.environmentId ?? null);
  };
  const readPreviewOpen = () => {
    const threadRef = readRouteThreadRef();
    // Store-only on purpose: the URL-aware arbitration lives in ChatView's
    // preview toggle, which the action bus reaches.
    return threadRef
      ? selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef) === "preview"
      : false;
  };
  const canOperatePreview = (environmentId: EnvironmentId) =>
    readEnvironmentScope(environmentId, AuthPreviewOperateScope);

  const startNewThread = () => {
    void startNewThreadInCurrentProject(router, handleNewThread).then((started) => {
      if (!started) openCommandPalette({ open: "new-thread-in" });
    });
  };
  const readSidebarScopedProjectRef = () => {
    const settings = selectProjectGroupingSettings(getClientSettings());
    const { sidebarProjectScopeKeys, sidebarEnvironmentScopeId } = useUiStateStore.getState();
    const { groups } = resolveSidebarScope({
      groups: buildSidebarProjectSnapshots({
        projects: readProjects(),
        groupScratchProjects: true,
        settings,
        primaryEnvironmentId: primaryEnvironmentId(),
        resolveEnvironmentLabel: () => null,
      }),
      keys: sidebarProjectScopeKeys,
      environmentId: sidebarEnvironmentScopeId,
      settings,
    });
    const { activeThread, activeDraftThread } = readRouteThreadContext(router);
    return resolveScopedNewThreadProjectRef({
      shiftKey: false,
      scopedProjectGroups: groups,
      viewed: activeThread ?? activeDraftThread,
    });
  };

  const previewCommand =
    (action: PreviewAction): CommandHandler =>
    ({ source }) => {
      if (source === "keyboard" && !isBrowserSurfaceFocused()) return false;
      const environmentId = readRouteEnvironmentId();
      if (environmentId && canOperatePreview(environmentId)) dispatchPreviewAction(action);
    };

  const commands: CommandHandlers = {
    "chat.new": () => {
      const scopedProjectRef = readSidebarScopedProjectRef();
      if (scopedProjectRef) void handleNewThread(scopedProjectRef);
      else startNewThread();
    },
    "chat.newLocal": startNewThread,
    "chat.newWithoutProject": () => {
      const { activeThread, activeDraftThread } = readRouteThreadContext(router);
      const environmentId = scratch.scratchEnvironmentId(
        activeThread?.environmentId ?? activeDraftThread?.environmentId ?? primaryEnvironmentId(),
      );
      if (environmentId === null) return false;
      void scratch.startScratchThread(environmentId);
    },
    "projectPicker.toggle": ({ repeat }) => {
      if (repeat) return;
      const projectTrigger =
        document.querySelector<HTMLButtonElement>(
          '[data-chat-pane][data-focused="true"] [data-draft-project-trigger]',
        ) ?? document.querySelector<HTMLButtonElement>("[data-draft-project-trigger]");
      if (projectTrigger) {
        projectTrigger.focus({ preventScroll: true });
        projectTrigger.click();
      } else {
        openCommandPalette({ open: "new-thread-in" });
      }
    },
    "preview.toggle": () => {
      const threadRef = readRouteThreadRef();
      if (!threadRef || (!canOperatePreview(threadRef.environmentId) && !readPreviewOpen())) {
        return;
      }
      if (!isPreviewAvailableFor(threadRef.environmentId)) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: m(msg("Preview is desktop-only")),
            description: m(msg("Open Supaterm in the desktop app to use the in-app preview.")),
          }),
        );
        return;
      }
      dispatchPreviewAction("toggle-panel");
    },
    "preview.refresh": previewCommand("refresh"),
    "preview.focusUrl": previewCommand("focus-url"),
    "preview.zoomIn": previewCommand("zoom-in"),
    "preview.zoomOut": previewCommand("zoom-out"),
    "preview.resetZoom": previewCommand("reset-zoom"),
    "preview.find": ({ source }) => {
      if (source === "keyboard" && !isPanelFindAvailable()) return false;
      const environmentId = readRouteEnvironmentId();
      if (!environmentId || !canOperatePreview(environmentId)) return false;
      dispatchPreviewAction("find");
    },
  };

  const when = () =>
    router.state.matches.some((match) => match.routeId === CHAT_ROUTE_ID) &&
    !router.state.matches.some((match) => isAppModalPage(match.pathname)) &&
    !isCommandPaletteOpen();

  return registerCommands(commands, {
    when,
    context: () => {
      const threadRef = readRouteThreadRef();
      return {
        terminalOpen: threadRef
          ? selectThreadTerminalUiState(
              useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
              threadRef,
            ).terminalOpen
          : false,
        rightPanelOpen: isRightPanelOpen(threadRef),
        previewOpen: readPreviewOpen(),
        draftThreadRoute: readRouteTarget()?.kind === "draft",
      };
    },
    // The oldest Escape scope on chat routes, so a dialog, a drag or the
    // pull request list claims the key first.
    onKeyDown: (event) => {
      if (event.key !== "Escape") return false;
      const selection = useThreadSelectionStore.getState();
      if (selection.selectedThreadKeys.size > 0) {
        event.preventDefault();
        selection.clearSelection();
        return;
      }
      if (event.repeat || event.isComposing) return false;
      if (router.state.location.pathname !== "/pull-requests") return false;
      event.preventDefault();
      leavePullRequestsPage(router);
    },
  });
}
