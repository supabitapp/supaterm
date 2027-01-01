import type { KeybindingCommand } from "@supaterm/contracts/keybindings";
import { navigateHistory } from "../navigationHistory";
import { AuthPreviewOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { selectProjectGroupingSettings } from "@supaterm/client-runtime/state/project-grouping";
import type { AnyRouter } from "@tanstack/react-router";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { dispatchPreviewAction, type PreviewAction } from "../components/preview/previewActionBus";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { isImeComposing } from "../lib/imeComposition";
import { isKeyForDialog } from "../lib/openModal";
import { isBrowserSurfaceFocused, isPanelFindAvailable } from "../lib/previewFocus";
import {
  createNewThreadHandler,
  readRouteThreadContext,
  startNewThread,
} from "../hooks/useHandleNewThread";
import { createScratchProjectActions } from "../hooks/useScratchProject";
import { getClientSettings } from "../hooks/useSettings";
import { readNewThreadEnvironmentScope } from "../lib/newThreadProject";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { buildSidebarProjectSnapshots, resolveSidebarScope } from "../sidebarProjectGrouping";
import { readProjects } from "../state/entities";
import { readPagePanelRef } from "../state/pagePanel";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentProjects } from "../state/projects";
import { readEnvironmentScope } from "../state/session";
import { allEnvironmentProjectSnapshotsReadyAtom, knownEnvironmentsAtom } from "../state/shell";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { type CommandHandler, type CommandHandlers, registerCommands } from "./dispatcher";
import { msg, mSource, type M } from "gt-react";

const CHAT_ROUTE_ID = "/_chat";

function leavePullRequestsPage(router: AnyRouter) {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) activeElement.blur();
  if (router.state.location.state.__TSR_index !== 0) navigateHistory("back");
  else void router.navigate({ to: "/" });
}

const canOperatePreview = (environmentId: EnvironmentId) =>
  readEnvironmentScope(environmentId, AuthPreviewOperateScope);

export function previewCommandAvailable(
  view: Window,
  environmentId: () => EnvironmentId | null,
  command: KeybindingCommand,
) {
  if (command === "preview.find") {
    if (!isPanelFindAvailable(view.document)) return false;
    const id = environmentId();
    return id !== null && canOperatePreview(id);
  }
  return isBrowserSurfaceFocused(view.document);
}

export function previewSurfaceCommands(
  view: Window,
  readEnvironmentId: () => EnvironmentId | null,
): CommandHandlers {
  const previewCommand =
    (action: PreviewAction): CommandHandler =>
    ({ source }) => {
      if (source === "keyboard" && !isBrowserSurfaceFocused(view.document)) return false;
      const environmentId = readEnvironmentId();
      if (environmentId && canOperatePreview(environmentId)) dispatchPreviewAction(action, view);
    };

  return {
    "preview.refresh": previewCommand("refresh"),
    "preview.focusUrl": previewCommand("focus-url"),
    "preview.zoomIn": previewCommand("zoom-in"),
    "preview.zoomOut": previewCommand("zoom-out"),
    "preview.resetZoom": previewCommand("reset-zoom"),
    "preview.find": ({ source }) => {
      if (source === "keyboard" && !isPanelFindAvailable(view.document)) return false;
      const environmentId = readEnvironmentId();
      if (!environmentId || !canOperatePreview(environmentId)) return false;
      dispatchPreviewAction("find", view);
    },
  };
}

/**
 * New-thread, project picker and preview commands, live while a chat route shows
 * without a modal page over it. Everything is read at event time, so the scope
 * registers once; the route and the focused-pane DOM name the split pane to act on.
 */
export function installChatRouteCommands(router: AnyRouter, m: M = mSource): () => void {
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
  const readNewThreadOptions = (local = false) => {
    const settings = selectProjectGroupingSettings(getClientSettings());
    const { sidebarProjectScopeKeys, sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds } =
      useUiStateStore.getState();
    if (local && sidebarExcludedEnvironmentIds.length === 0 && sidebarEnvironmentScopeId === null)
      return undefined;
    const excludedEnvironmentIds = new Set(sidebarExcludedEnvironmentIds);
    const projectGroups = buildSidebarProjectSnapshots(
      {
        projects: readProjects(),
        excludedEnvironmentIds,
        groupScratchProjects: true,
        settings,
        primaryEnvironmentId: primaryEnvironmentId(),
        resolveEnvironmentLabel: () => null,
      },
      m,
    );
    const scope = resolveSidebarScope({
      groups: projectGroups,
      keys: local ? [] : sidebarProjectScopeKeys,
      environmentId: sidebarEnvironmentScopeId,
      environments: appAtomRegistry.get(knownEnvironmentsAtom),
      canClearMissingScope:
        sidebarEnvironmentScopeId !== null &&
        appAtomRegistry.get(allEnvironmentProjectSnapshotsReadyAtom) &&
        appAtomRegistry.get(environmentProjects.projectConfigsReadyAtom),
      settings,
    });
    return { scope: { ...scope, excludedEnvironmentIds }, projectGroups };
  };

  const browserCommands = previewSurfaceCommands(window, readRouteEnvironmentId);
  const commands: CommandHandlers = {
    "chat.new": () => void startNewThread(router, handleNewThread, readNewThreadOptions()),
    "chat.newLocal": () => void startNewThread(router, handleNewThread, readNewThreadOptions(true)),
    "chat.newWithoutProject": () => {
      const { activeThread, activeDraftThread } = readRouteThreadContext(router);
      const { sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds } =
        useUiStateStore.getState();
      const environmentId = scratch.scratchEnvironmentId(
        activeThread?.environmentId ?? activeDraftThread?.environmentId ?? null,
        readNewThreadEnvironmentScope(sidebarEnvironmentScopeId, sidebarExcludedEnvironmentIds),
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
    ...browserCommands,
  };

  const when = () =>
    router.state.matches.some((match) => match.routeId === CHAT_ROUTE_ID) &&
    !router.state.matches.some((match) => isAppModalPage(match.pathname)) &&
    !isCommandPaletteOpen();

  return registerCommands(commands, {
    when,
    available: (command) =>
      !(command in browserCommands) ||
      previewCommandAvailable(window, readRouteEnvironmentId, command),
    context: () => {
      const threadRef = readRouteThreadRef();
      return {
        terminalOpen: threadRef
          ? selectThreadTerminalUiState(
              useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
              threadRef,
            ).terminalOpen
          : false,
        rightPanelOpen: isRightPanelOpen(
          threadRef ?? readPagePanelRef(router.state.location.pathname),
        ),
        previewOpen: readPreviewOpen(),
        draftThreadRoute: readRouteTarget()?.kind === "draft",
      };
    },
    // The oldest Escape scope on chat routes, so a dialog, a drag or the
    // pull request list claims the key first.
    onKeyDown: (event) => {
      if (event.key !== "Escape" || isImeComposing(event)) return false;
      const selection = useThreadSelectionStore.getState();
      if (selection.selectedThreadKeys.size > 0) {
        event.preventDefault();
        selection.clearSelection();
        return;
      }
      if (event.repeat) return false;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
      if (router.state.location.pathname !== "/pull-requests" || isKeyForDialog(event)) {
        return false;
      }
      event.preventDefault();
      leavePullRequestsPage(router);
    },
  });
}
