import { startReferenceDrag } from "./components/chat/referenceDrag";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { createBrowserHistory, createHashHistory } from "@tanstack/react-router";
import { scratchProjectDefaultLabel } from "@supaterm/client-runtime/state/scratch-project-title";
import { getMessages, msg, onLocaleChange } from "gt-react";

import { startElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { readShownThreadKeys } from "./chatPanes/shownThreads";
import { startClientAppearance } from "./clientAppearance";
import { startThreadOverlayRetention } from "./components/chat/threadOverlayRetention";
import { startBrowserProfileReporting } from "./browser/BrowserProfileReporter";
import { startPreviewTitleRecording } from "./browserHistoryStore";
import { startFollowingWorkspaceDefaults } from "./lib/followWorkspaceDefaults";
import { resolveWindowTitleThreadStatus } from "./components/Sidebar.logic";
import { startSshPasswordPromptQueue } from "./components/desktop/SshPasswordPromptDialog";
import { startKeybindingsUpdateToasts } from "./components/KeybindingsUpdateToast";
import { startThreadNotifications } from "./components/ThreadNotificationCoordinator";
import { startAgentOpenedPreviews } from "./components/preview/agentOpenedPreviews";
import {
  getAppModalReturnThreadTarget,
  isAppModalPage,
  startMainAppLocationTracking,
} from "./components/sidebar/mainAppLocation";
import { APP_DISPLAY_NAME, resolveWindowTitle } from "./branding";
import { isElectron } from "./env";
import { navigateHistory, skipEmbeddedPages } from "./navigationHistory";
import { registerMenuAction } from "./shortcuts/dispatcher";
import {
  subscribeComposerDraftModelReconciliation,
  subscribeDraftThreadPromotion,
  subscribeMovedComposerDrafts,
  useComposerDraftStore,
} from "./composerDraftStore";
import { environmentCatalog } from "./connection/catalog";
import { startDefaultThemeAdoption } from "./hooks/useDefaultTheme";
import { startEnvironmentThemeRepaint } from "./hooks/useEnvironmentTheme";
import { startThemeBackground } from "./themeBackground";
import { startHostEnvironmentLookup } from "./state/primaryEnvironment";
import { startOfflineEnvironmentMemory } from "./state/presentation";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettingsHydration,
  subscribeClientSettings,
} from "./hooks/useSettings";
import { syncBrowserChromeTheme } from "./hooks/useTheme";
import { installDesktopPasteAsText } from "./lib/desktopPasteAsText";
import { observeResize } from "./lib/observeResize";
import { isMacPlatform, isWindowsPlatform } from "./lib/utils";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { syncDocumentPinchZoomAttribute } from "./lib/pinchZoom";
import { syncDocumentWindowControlsOverlayClass } from "./lib/windowControlsOverlay";
import { isLocalEnvironmentDisabled } from "./localEnvironment";
import { startProviderAuthDelivery } from "./providerAuthDelivery";
import { getRouter, type AppRouter } from "./router";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentProjects } from "./state/projects";
import { environmentShell } from "./state/shell";
import { readHandoffFile } from "./state/threadHandoff";
import { startWorkspaceFocus } from "./lib/workspaceFocus";
import { guardDomAgainstPageTranslation } from "./lib/pageTranslationGuard";
import { registerOpenFavoriteEditorCommand } from "./components/chat/OpenInPickerShortcut";
import {
  environmentThreadShells,
  installIdleThreadPages,
  threadEnvironment,
} from "./state/threads";
import { resolveActiveThreadRouteRef, resolveThreadRouteTarget } from "./threadRoutes";

function readOpenThreadRef(router: AppRouter): ScopedThreadRef | null {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  return resolveActiveThreadRouteRef(target, draft);
}

function readMountedThreadRef(router: AppRouter): ScopedThreadRef | null {
  const { matches } = router.state;
  const target = matches.some((match) => isAppModalPage(match.pathname))
    ? getAppModalReturnThreadTarget()
    : resolveThreadRouteTarget(matches.at(-1)?.params ?? {});
  if (target?.kind !== "draft") return target?.kind === "server" ? target.threadRef : null;
  const drafts = useComposerDraftStore.getState();
  const draft = drafts.getDraftSession(target.draftId);
  return draft
    ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId))
    : drafts.getPromotedDraftRedirect(target.draftId);
}

/**
 * Names the open thread and its project in the window title, or the app when none is open.
 * Screen readers read it on Alt+Tab, so it can lead with the thread and what it's doing.
 */
function startDocumentTitle(router: AppRouter): void {
  let openThreadRef = readOpenThreadRef(router);
  const write = async () => {
    if (!isClientSettingsHydrated() || getClientSettings().broadcastMode) {
      if (document.title !== APP_DISPLAY_NAME) document.title = APP_DISPLAY_NAME;
      return;
    }
    const m = await getMessages();
    if (getClientSettings().broadcastMode) return;
    const thread =
      openThreadRef === null
        ? null
        : appAtomRegistry.get(environmentThreadShells.quietThreadShellAtom(openThreadRef));
    const project =
      thread === null
        ? null
        : appAtomRegistry.get(
            environmentProjects.projectAtom(
              scopeProjectRef(thread.environmentId, thread.projectId),
            ),
          );
    const title = resolveWindowTitle({
      appDisplayName: APP_DISPLAY_NAME,
      projectTitle: project ? (scratchProjectDefaultLabel(project, m) ?? project.title) : null,
      threadTitle: thread?.title ?? null,
      ...(getClientSettings().screenReaderWindowTitle && {
        screenReader: {
          threadStatus: thread === null ? null : resolveWindowTitleThreadStatus(thread, m),
        },
      }),
      desktop: isElectron,
    });
    // Projects change whenever any project does; most changes leave the title alone.
    if (document.title !== title) document.title = title;
  };
  let unsubscribeOpenThread = () => {};
  const watchOpenThread = () => {
    unsubscribeOpenThread();
    unsubscribeOpenThread =
      openThreadRef === null
        ? () => {}
        : appAtomRegistry.subscribe(
            environmentThreadShells.quietThreadShellAtom(openThreadRef),
            write,
          );
  };
  // The draft store changes on every keystroke; only a new open thread matters here.
  const updateOpenThread = () => {
    const next = readOpenThreadRef(router);
    if ((next && scopedThreadKey(next)) === (openThreadRef && scopedThreadKey(openThreadRef))) {
      return;
    }
    openThreadRef = next;
    watchOpenThread();
    write();
  };
  watchOpenThread();
  write();
  appAtomRegistry.subscribe(environmentProjects.projectsAtom, write);
  subscribeClientSettings(write);
  subscribeClientSettingsHydration(write);
  onLocaleChange(write);
  router.subscribe("onResolved", updateOpenThread);
  useComposerDraftStore.subscribe(updateOpenThread);
}

/**
 * Each route paints its own surface, which the browser chrome samples once it is on screen.
 * onRendered only fires for a new href; onResolved also covers `router.invalidate()`, which
 * can swap the root between the bare outlet and the shell at the same address.
 */
function startBrowserChromeThemeSync(router: AppRouter): void {
  const resync = () => window.requestAnimationFrame(syncBrowserChromeTheme);
  router.subscribe("onRendered", resync);
  router.subscribe("onResolved", resync);
}

function platformClassNames(platform: string): readonly string[] {
  const mac = isMacPlatform(platform);
  if (!isElectron) return mac ? ["macos-browser"] : [];
  if (isWindowsPlatform(platform)) return ["electron", "electron-windows"];
  return mac ? ["electron", "electron-macos"] : ["electron"];
}

function syncPlatformClasses(): void {
  document.documentElement.classList.add(...platformClassNames(navigator.platform));
}

function syncOverlayScrollbarsClass(): void {
  const probe = document.createElement("div");
  probe.toggleAttribute("data-scrollbar-probe");
  probe.style.cssText = "position:fixed;visibility:hidden;width:50px;height:50px;overflow:scroll";
  document.body.append(probe);
  // macOS switches between overlay and classic scrollbars when a mouse connects or disconnects.
  observeResize(probe, () => {
    document.documentElement.classList.toggle(
      "overlay-scrollbars",
      probe.offsetWidth === probe.clientWidth,
    );
  });
}

/**
 * Starts every app-lifetime service once, before the first render, and returns the router.
 * They run for the life of the page, so their disposers are dropped here.
 */
export function startAppServices(): AppRouter {
  // Ahead of the history: the provider auth code must leave the address before anything reads it.
  startProviderAuthDelivery();

  // Electron loads the app from a file-backed shell, so hash history avoids path resolution issues.
  const router = getRouter(
    skipEmbeddedPages(isElectron ? createHashHistory() : createBrowserHistory()),
  );
  // The desktop app sends these for macOS swipe gestures.
  registerMenuAction("navigation.back", () => navigateHistory("back"));
  registerMenuAction("navigation.forward", () => navigateHistory("forward"));

  syncPlatformClasses();
  if (isElectron) syncDocumentWindowControlsOverlayClass();
  syncOverlayScrollbarsClass();

  syncDocumentPinchZoomAttribute();
  installDesktopPasteAsText(window.desktopBridge, window);
  guardDomAgainstPageTranslation();

  startClientAppearance();
  startI18n();
  if (isElectron && !isLocalEnvironmentDisabled()) {
    const writeConnectionLabel = async () => {
      await whenLocaleReady();
      const panel = document.getElementById("boot-shell-progress");
      if (!panel) return;
      const m = await getMessages();
      panel.dataset.connecting = m(msg("Connecting to environment"));
    };
    void writeConnectionLabel();
    void ensureClientSettingsHydrated().then(writeConnectionLabel, () => undefined);
  }
  void whenLocaleReady().then(() => startDocumentTitle(router));
  startKeybindingsUpdateToasts(router);
  startThreadNotifications(appAtomRegistry, router);
  startHostEnvironmentLookup();
  startOfflineEnvironmentMemory();
  startEnvironmentThemeRepaint();
  startThemeBackground();
  startBrowserChromeThemeSync(router);
  startDefaultThemeAdoption();
  startFollowingWorkspaceDefaults();
  startAgentOpenedPreviews((host) => {
    if (router.state.status !== "idle") return false;
    const key = scopedThreadKey(host);
    if (readShownThreadKeys(router).has(key)) return false;
    const mounted = readMountedThreadRef(router);
    return mounted === null || scopedThreadKey(mounted) !== key;
  });
  if (isElectron) startElectronBrowserHost();
  startPreviewTitleRecording();
  startBrowserProfileReporting();
  registerOpenFavoriteEditorCommand();
  startThreadOverlayRetention(router);
  // Drafts promote as their server threads arrive, wherever the user is.
  subscribeDraftThreadPromotion({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.quietThreadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
  });
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  });
  subscribeMovedComposerDrafts({
    registry: appAtomRegistry,
    readFile: (file, signal) => readHandoffFile(appAtomRegistry, file, signal),
    threadShellAtom: environmentThreadShells.quietThreadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    catalogValueAtom: environmentCatalog.catalogValueAtom,
  });
  installIdleThreadPages();
  startMainAppLocationTracking(router);
  startWorkspaceFocus(router);
  startReferenceDrag(document);
  startSshPasswordPromptQueue();

  return router;
}
