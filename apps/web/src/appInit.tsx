import { scopedThreadKey, scopeProjectRef } from "@supaterm/client-runtime/environment";
import type { ScopedThreadRef } from "@supaterm/contracts";
import type { ClientSettings } from "@supaterm/contracts/settings";
import { createBrowserHistory, createHashHistory } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { msg, getMessages, onLocaleChange } from "gt-react";

import { applyAppearanceContrast } from "./appearanceContrast";
import { applyAppearanceFontVariables, TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "./appearanceFonts";
import { startElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { startThreadOverlayRetention } from "./components/chat/threadOverlayRetention";
import { startBrowserProfileReporting } from "./browser/BrowserProfileReporter";
import { startPreviewTitleRecording } from "./browserHistoryStore";
import { resolveWindowTitleThreadStatus } from "./components/Sidebar.logic";
import { startSshPasswordPromptQueue } from "./components/desktop/SshPasswordPromptDialog";
import { startKeybindingsUpdateToasts } from "./components/KeybindingsUpdateToast";
import { startThreadNotifications } from "./components/ThreadNotificationCoordinator";
import { startAgentOpenedPreviews } from "./components/preview/agentOpenedPreviews";
import { startMainAppLocationTracking } from "./components/sidebar/mainAppLocation";
import { APP_DISPLAY_NAME, resolveWindowTitle } from "./branding";
import { isElectron } from "./env";
import { setCachedOpenRejectedHandler } from "./environments/primary";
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
import { readLocalStorageValue, subscribeLocalStorageKey } from "./hooks/useLocalStorage";
import { startHostEnvironmentLookup } from "./state/primaryEnvironment";
import { startOfflineEnvironmentMemory, startPrimaryEnvironmentMemory } from "./state/presentation";
import {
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

/** Writes appearance settings onto the document, touching only the groups that changed. */
function startClientAppearance(): void {
  const root = document.documentElement;
  let applied: ClientSettings | null = null;
  let appliedSeparateFonts: boolean | null = null;
  const apply = () => {
    const settings = getClientSettings();
    const previous = applied;
    applied = settings;
    const separateFonts = readLocalStorageValue(
      TYPOGRAPHY_ADVANCED_STORAGE_KEY,
      false,
      Schema.Boolean,
    );
    const previousSeparateFonts = appliedSeparateFonts;
    appliedSeparateFonts = separateFonts;
    if (previous?.diffColorScheme !== settings.diffColorScheme) {
      root.dataset.diffColorScheme = settings.diffColorScheme;
    }
    if (previous?.chatWidth !== settings.chatWidth) {
      root.dataset.chatWidth = settings.chatWidth;
    }
    if (previous?.htmlPreviewWidth !== settings.htmlPreviewWidth) {
      root.dataset.htmlPreviewWidth = settings.htmlPreviewWidth;
    }
    if (previous?.appearanceContrast !== settings.appearanceContrast) {
      applyAppearanceContrast(root, settings.appearanceContrast);
    }
    if (previous?.glassOpacity !== settings.glassOpacity) {
      root.style.setProperty("--glass-opacity", `${settings.glassOpacity}%`);
      if (settings.glassOpacity === 100) {
        root.style.setProperty("--glass-blur", "0px");
        root.style.setProperty("--glass-backdrop-filter", "none");
      } else {
        root.style.removeProperty("--glass-blur");
        root.style.removeProperty("--glass-backdrop-filter");
      }
    }
    if (
      previous?.fontFamilySans !== settings.fontFamilySans ||
      previous.fontFamilyCode !== settings.fontFamilyCode ||
      previous.fontFamilyComposer !== settings.fontFamilyComposer ||
      previous.fontSizeInterface !== settings.fontSizeInterface ||
      previous.fontSizePrompt !== settings.fontSizePrompt ||
      previous.fontSizeCode !== settings.fontSizeCode ||
      previous.fontSmoothing !== settings.fontSmoothing ||
      previousSeparateFonts !== separateFonts
    ) {
      applyAppearanceFontVariables(root, {
        sans: settings.fontFamilySans,
        code: settings.fontFamilyCode,
        composer: settings.fontFamilyComposer,
        sizeInterface: settings.fontSizeInterface,
        sizePrompt: settings.fontSizePrompt,
        sizeCode: settings.fontSizeCode,
        smoothing: settings.fontSmoothing,
        separate: separateFonts,
      });
    }
  };
  subscribeClientSettings(apply);
  subscribeLocalStorageKey(TYPOGRAPHY_ADVANCED_STORAGE_KEY, apply);
  apply();
}

function readOpenThreadRef(router: AppRouter): ScopedThreadRef | null {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const draft =
    target?.kind === "draft"
      ? useComposerDraftStore.getState().getDraftSession(target.draftId)
      : null;
  return resolveActiveThreadRouteRef(target, draft);
}

/**
 * Names the open thread and its project in the window title, or the app when none is open.
 * Screen readers read it on Alt+Tab, so it can lead with the thread and what it's doing.
 */
function startDocumentTitle(router: AppRouter): void {
  const readOnGuestPage = () => router.state.matches.some((match) => match.routeId === "/guest");
  let openThreadRef = readOpenThreadRef(router);
  let onGuestPage = readOnGuestPage();
  const write = async () => {
    if (!isClientSettingsHydrated() || getClientSettings().broadcastMode) {
      if (document.title !== APP_DISPLAY_NAME) document.title = APP_DISPLAY_NAME;
      return;
    }
    const m = await getMessages();
    // GuestPage titles the tab after the shared thread.
    if (onGuestPage || getClientSettings().broadcastMode) return;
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
      projectTitle: project?.isScratch ? m(msg("No project")) : (project?.title ?? null),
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
    const nextOnGuestPage = readOnGuestPage();
    if (
      nextOnGuestPage === onGuestPage &&
      (next && scopedThreadKey(next)) === (openThreadRef && scopedThreadKey(openThreadRef))
    ) {
      return;
    }
    openThreadRef = next;
    onGuestPage = nextOnGuestPage;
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
  const router = getRouter(isElectron ? createHashHistory() : createBrowserHistory());

  syncPlatformClasses();
  if (isElectron) syncDocumentWindowControlsOverlayClass();
  syncOverlayScrollbarsClass();

  syncDocumentPinchZoomAttribute();
  installDesktopPasteAsText(window.desktopBridge, window);
  guardDomAgainstPageTranslation();

  startClientAppearance();
  startI18n();
  void whenLocaleReady().then(() => startDocumentTitle(router));
  startKeybindingsUpdateToasts();
  startThreadNotifications(appAtomRegistry, router);
  startHostEnvironmentLookup();
  startOfflineEnvironmentMemory();
  if (isElectron) {
    startPrimaryEnvironmentMemory();
    setCachedOpenRejectedHandler(() => void router.invalidate());
  }
  startEnvironmentThemeRepaint();
  startThemeBackground();
  startBrowserChromeThemeSync(router);
  startDefaultThemeAdoption();
  startAgentOpenedPreviews();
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
  startSshPasswordPromptQueue();

  return router;
}
