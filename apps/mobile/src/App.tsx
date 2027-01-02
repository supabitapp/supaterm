import { perfProbe } from "./features/development/perf-probe-hooks";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import { installThreadRequestDraftCleanup } from "./state/use-selected-thread-requests";
import { installOfflineEnvironmentMemory } from "./state/presentation";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import {
  installActivitySends,
  installPushTaps,
  PushCoordinator,
} from "./features/push/PushCoordinator";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, processColor, StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context";
import {
  CommonActions,
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getActionFromState,
  getStateFromPath,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import * as Function from "effect/Function";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { scopedThreadKey } from "@supaterm/client-runtime/environment";
import { subscribeMovedThreadDrafts } from "@supaterm/client-runtime/state/peerLinks";
import { prepareNativeShowcaseCapture } from "./features/showcase/nativeShowcaseScene";
import { installShowcaseCapture } from "./features/showcase/ShowcaseCaptureCoordinator";
import {
  presentPendingIncomingShare,
  pruneIncomingShareImports,
  startIncomingShareInbox,
} from "./features/sharing/IncomingShareProvider";
import {
  installAppShortcuts,
  recordAppShortcutNavigationState,
} from "./features/shortcuts/appShortcutsRuntime";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
  useAppearancePreferences,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import { installAgentThreadRowLayout } from "./features/threads/agentThreadRowLayout";
import { I18nProvider } from "./i18n/I18nProvider";
import { RootStack, rootPathnameFromState } from "./Stack";
import { appAtomRegistry } from "./state/atom-registry";
import {
  installComposerAttachmentDraftCleanup,
  moveComposerDraftContent,
  unsentComposerDraftKeysAtom,
  subscribeComposerDraftModelReconciliation,
} from "./state/use-composer-drafts";
import {
  environmentThreadShells,
  appOpenedAtAtom,
  foregroundReturnsAtom,
  installIdleThreadPages,
  threadEnvironment,
} from "./state/threads";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import {
  APP_LINK_PREFIXES,
  appSchemeURL,
  consumeInitialAppURL,
  restoreDraftLinkState,
  takeCachedAndroidNotificationPath,
  shouldHandleAppLink,
} from "./lib/appLinking";
import { disarmInlineConfirmsOnTouch } from "./lib/useInlineConfirm";
import { consumeAndroidLaunchIntent } from "./native/androidLaunchIntent";
import { consumeIosLaunchURL } from "./native/iosLaunchURL";
import { takeScheduledTaskNewLink } from "./features/settings/scheduled-task-editor-state";
import {
  pairingFormLinkAction,
  startDevAutoConnect,
  withoutPairingTarget,
} from "./features/connection/devAutoConnect";
import {
  resolvePendingNewTaskPromptLink,
  takeNewTaskPromptLink,
} from "./features/prompt-links/newTaskPromptLink";
import { turnOnLinkedFleetComputer } from "./state/fleet";
import {
  resolvePendingThreadPromptLink,
  takeThreadPromptLink,
} from "./features/prompt-links/threadPromptLink";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { AgentActivityCoordinator } from "./widgets/AgentActivityCoordinator";
import { SubscriptionUsageCoordinator } from "./widgets/SubscriptionUsageCoordinator";
import { installSubscriptionUsageRefresh } from "./widgets/useSubscriptionUsage";
import { installUsageSpendingRefresh } from "./widgets/usageSpendingRefresh";
import { UsageSpendingCoordinator } from "./widgets/UsageSpendingCoordinator";
import { GlobalVoiceInputControl } from "./features/voice-input/GlobalVoiceInputControl";
import {
  launchSplashHomeRowsPending,
  coverLaunchSplashHome,
  settleLaunchSplashHomeRows,
  splashCanHide,
  useLaunchSplashHomeRowsPending,
} from "./features/home/home-launch-splash";
import {
  restoreSettingsLinkState,
  settingsLinkAction,
} from "./features/settings/settings-navigation";
import {
  hydrateWorkspaceSelections,
  launchOpensOnList,
  launchWorkspaceURL,
  markWorkspaceThreadReopened,
  recordWorkspaceSelections,
  settingsLinkPage,
} from "./features/layout/workspace/workspace-selection-store";
import { workspaceDetailLinkAction } from "./features/layout/workspace/workspace-detail-selection";
import { NativeLayoutMetricsProvider } from "./native/native-layout-metrics";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  linkToRootPath,
  rootNavigationRef,
  useRootNavigationReady,
  whenRootNavigationReady,
} from "./lib/rootNavigation";
import {
  holdLaunchSplashForWelcome,
  launchSplashPhase,
  markLaunchSplashHidden,
  releaseLaunchSplashForWelcome,
  useLaunchSplashPhase,
} from "./lib/launch-splash";
import { preloadWelcomeArt } from "./features/welcome/WelcomeIntro";
import { environmentCatalog } from "./connection/catalog";
import { pruneNewTaskFlowStates } from "./features/threads/new-task-flow-state";
import { pruneNewTaskBranchCheckouts } from "./features/threads/NewTaskDraftRouteScreen";
import { installAppUpdateChecks } from "./features/updates/app-updates";
import { installStoreUpdateChecks } from "./features/app-store/storeUpdate";
import { enableIdleFrames } from "./lib/idleFrames";
import { openLaunchPaintGate } from "./lib/launchPaintGate";
import { knownLaunchURL } from "./lib/launchURL";
import { markLaunchSettled, whenLaunchQuiet, whenLaunchSettled } from "./lib/launchSettled";

import "../global.css";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  prepareNativeShowcaseCapture();
}

void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
} as const;

function getAppStateFromPath(path: string, options: Parameters<typeof getStateFromPath>[1]) {
  return Function.pipe(
    getStateFromPath(path, options),
    (state) => restoreDraftLinkState(state, path),
    (state) => restoreSettingsLinkState(state, settingsLinkPage()),
    takeThreadPromptLink,
    takeNewTaskPromptLink,
    withoutPairingTarget,
    startDevAutoConnect,
    takeScheduledTaskNewLink,
    turnOnLinkedFleetComputer,
  );
}

const launchOpensHome = (url: string | null) =>
  url === null ? launchOpensOnList() : !shouldHandleAppLink(url);

async function readInitialURL(): Promise<string | null> {
  const url = await consumeInitialAppURL({
    getInitialURL: () => Linking.getInitialURL(),
    clearInitialURL: () => Linking.clearInitialURL(),
    consumeNativeLaunchIntent: (launchURL) =>
      Platform.OS === "ios" ? consumeIosLaunchURL(launchURL) : consumeAndroidLaunchIntent("url"),
    isAndroid: Platform.OS === "android",
  });
  return url === null ? await launchWorkspaceURL() : appSchemeURL(url);
}

const appLinking = {
  prefixes: [Linking.createURL("/"), ...APP_LINK_PREFIXES],
  config: { initialRouteName: "Home" },
  filter: shouldHandleAppLink,
  subscribe(listener: (url: string) => void) {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (Platform.OS === "android" && rootNavigationRef.isReady()) {
        takeCachedAndroidNotificationPath(Linking, url);
      }
      listener(appSchemeURL(url));
    });
    return () => subscription.remove();
  },
  // Not async: React Navigation renders nothing until a promise resolves.
  getInitialURL: () => {
    const launch = knownLaunchURL();
    // A link that came after the launch URL was read shows up in the second one.
    return launch !== undefined &&
      launch.url === Linking.getLinkingURL() &&
      launchOpensHome(launch.url)
      ? launch.url
      : readInitialURL();
  },
  getActionFromState: (
    state: Parameters<typeof getActionFromState>[0],
    options: Parameters<typeof getActionFromState>[1],
  ): ReturnType<typeof getActionFromState> => {
    const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
    const selection = workspaceDetailLinkAction(state);
    // A link to a chat is a choice of that chat, also when the app had reopened that same chat.
    if (selection?.payload.detail.name === "Thread") markWorkspaceThreadReopened(undefined);
    return (
      // Our router handles the selection; React Navigation's type only lists its own actions.
      (selection as ReturnType<typeof getActionFromState>) ??
      pairingFormLinkAction(state, current) ??
      settingsLinkAction(state, current) ??
      getActionFromState(state, options)
    );
  },
  getStateFromPath: getAppStateFromPath,
};

function appLinkAction(href: string): NavigationAction {
  const state = getAppStateFromPath(href, linkingConfig);
  if (!state) throw new Error(`Failed to parse the href to a navigation state (${href}).`);
  return appLinking.getActionFromState(state, linkingConfig) ?? CommonActions.reset(state);
}

function linkToAppPath(href: string): void {
  linkToRootPath(href, appLinkAction);
}

const Navigation = createStaticNavigation(RootStack);

function handleNavigationStateChange(state: NavigationState | undefined): void {
  recordWorkspaceSelections(state);
  presentPendingIncomingShare();
  resolvePendingNewTaskPromptLink(state);
  resolvePendingThreadPromptLink(state);
  if (!state) return;
  // A launch that opens another route has no Home rows for the splash to wait for.
  if (state.routes[state.index]?.name !== "Home") {
    coverLaunchSplashHome();
    openLaunchPaintGate();
  }
  recordAppShortcutNavigationState(state);
  pruneNewTaskFlowStates(state);
  pruneNewTaskBranchCheckouts(state);
  pruneIncomingShareImports(state);
}

function handleNavigationReady(): void {
  perfProbe?.startup("navigation-ready");
  handleNavigationStateChange(rootNavigationRef.getRootState());
  flushRootNavigationQueue();
  if (Platform.OS === "android") {
    // Expo caches a tap even when the URL event arrives before navigation mounts.
    const path = takeCachedAndroidNotificationPath(Linking);
    if (path) linkToAppPath(path);
  }
}

declare const module: { readonly hot?: FoundationHotModule } | undefined;

/** Counts returns from the background, not Control Center or the app switcher. */
function installForegroundReturns(): () => void {
  let backgrounded = AppState.currentState === "background";
  appAtomRegistry.set(appOpenedAtAtom, backgrounded ? null : 0);
  const subscription = AppState.addEventListener("change", (state) => {
    appAtomRegistry.update(appOpenedAtAtom, (openedAt) =>
      state === "background" ? null : (openedAt ?? Date.now()),
    );
    if (state === "background") backgrounded = true;
    if (state !== "active" || !backgrounded) return;
    backgrounded = false;
    appAtomRegistry.update(foregroundReturnsAtom, (count) => count + 1);
  });
  return () => subscription.remove();
}

const appServiceDisposers = [
  installUiRuntimeMemoryWarningGc(),
  installForegroundReturns(),
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  }),
  subscribeMovedThreadDrafts({
    registry: appAtomRegistry,
    draftKeysAtom: unsentComposerDraftKeysAtom,
    threadShellAtom: environmentThreadShells.quietThreadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    move: (from, to) => moveComposerDraftContent(scopedThreadKey(from), scopedThreadKey(to)),
  }),
  installAppearanceRuntime(),
  installAgentThreadRowLayout(),
  installSubscriptionUsageRefresh(),
  installUsageSpendingRefresh(),
  installThreadOutboxDelivery(),
  installOfflineEnvironmentMemory(),
  installIdleThreadPages(),
  installComposerAttachmentUploads(),
  installThreadRequestDraftCleanup(),
  installComposerAttachmentDraftCleanup(),
  startIncomingShareInbox(),
  installAppShortcuts(linkToAppPath),
  installPushTaps(linkToAppPath),
  installActivitySends(),
  installAppUpdateChecks(),
  installStoreUpdateChecks(),
  installShowcaseCapture(rootPathnameFromState),
];
disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of appServiceDisposers) dispose();
});

// The Markdown parser behind thread links is the one slow module that only an open thread uses. Load
// it once Home is at rest, or the first thread to open waits for it.
void whenLaunchSettled().then(() => {
  setTimeout(() => void require("@supaterm/shared/threadLinks"), 1_000);
});

// Cached shells are local reads that end in a fraction of this time; the limit keeps a failed
// read, or a list that does not lay out, from holding the splash screen.
const SPLASH_WAIT_MS = 1_500;
// The bundled art decodes in a few frames; Welcome must open before the splash hold ends.
const WELCOME_PRELOAD_MS = 1_500;

const noSavedEnvironments = () =>
  appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.size === 0;

/**
 * Hides the native splash once the first screen can draw. A launch with no saved environment
 * opens Welcome over Home first, under the splash.
 */
function SplashScreenCoordinator() {
  const { isReady } = useAppearancePreferences();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const navigationReady = useRootNavigationReady();
  const [waitEnded, setWaitEnded] = useState(false);
  const catalogReady = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.isReady,
  );
  const splashPhase = useLaunchSplashPhase();
  const welcomeDecided = useRef(false);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts the limit on how long the native splash screen waits for cached shells and their rows
  useEffect(() => {
    const timer = setTimeout(() => setWaitEnded(true), SPLASH_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- chooses the first route once, when the saved environments are read
  useLayoutEffect(() => {
    if (welcomeDecided.current || !catalogReady) return;
    welcomeDecided.current = true;
    if (!noSavedEnvironments()) return;
    // Held from this commit: the splash would otherwise hide before navigation is ready.
    holdLaunchSplashForWelcome();
    openLaunchPaintGate();
    // Welcome opens over the splash, so its first frame must already hold the decoded art.
    const preloaded = Promise.race([
      preloadWelcomeArt().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, WELCOME_PRELOAD_MS)),
    ]);
    whenRootNavigationReady(() => {
      void preloaded.then(() => {
        // A link may have chosen its own destination, or paired, while the art decoded.
        const routes = rootNavigationRef.getRootState()?.routes;
        if (noSavedEnvironments() && routes?.length === 1 && routes[0]?.name === "Home") {
          rootNavigationRef.navigate("Welcome");
        } else {
          releaseLaunchSplashForWelcome();
        }
      });
    });
  }, [catalogReady]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- hides the native splash screen once preferences have loaded, the first route has mounted and the cached rows are laid out
  useEffect(() => {
    const canHide = splashCanHide({
      preferencesReady: isReady,
      navigationReady,
      shellCachesRead,
      // Home holds the splash in a layout effect of the commit that gives it rows. That can be
      // this commit, after this render read the store.
      homeRowsPending: homeRowsPending || launchSplashHomeRowsPending(),
      waitEnded,
    });
    // Welcome's hold can also start in a layout effect of this commit.
    if (!canHide || splashPhase !== "showing" || launchSplashPhase() !== "showing") return;
    settleLaunchSplashHomeRows();
    void SplashScreen.hide();
    markLaunchSplashHidden();
    // hide() lets Android draw. Give the first frame a chance to paint before other startup work.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        markLaunchSettled();
        enableIdleFrames();
      }),
    );
  }, [isReady, navigationReady, shellCachesRead, homeRowsPending, waitEnded, splashPhase]);

  return null;
}

/** For what draws nothing and follows every machine: it mounts once they had time to connect. */
function AfterLaunch(props: { readonly children: ReactNode }) {
  const [ready, setReady] = useState(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the launch ends outside React, with the native splash and a timer
  useEffect(() => void whenLaunchQuiet().then(() => setReady(true)), []);
  return ready ? props.children : null;
}

export default function App() {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <AppearancePreferencesProvider>
        <I18nProvider>
          <AppContent />
        </I18nProvider>
      </AppearancePreferencesProvider>
    </RegistryContext.Provider>
  );
}

function AppContent() {
  const { themeAppearance, themeMode, isReady } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme();

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Android draws the next launch splash before JS can restore the saved theme.
  useEffect(() => {
    if (Platform.OS !== "android" || !isReady) return;
    void requireNativeModule<{ setApplicationNightMode(mode: string): Promise<void> }>(
      "SupatermNativeControls",
    ).setApplicationNightMode(themeMode);
  }, [isReady, themeMode]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- matches the Android navigation bar to the app theme, as StatusBar does for the status bar
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const backgroundColor = processColor(navigationTheme.colors.background);
    void requireNativeModule<{
      setNavigationBarStyle(light: boolean, backgroundColor: number | null): Promise<void>;
    }>("SupatermNativeControls").setNavigationBarStyle(
      themeAppearance === "light",
      typeof backgroundColor === "number" ? backgroundColor : null,
    );
  }, [navigationTheme.colors.background, themeAppearance]);

  return (
    <>
      <SplashScreenCoordinator />
      <AfterLaunch>
        <PushCoordinator />
        <SubscriptionUsageCoordinator />
        <UsageSpendingCoordinator />
        <AgentActivityCoordinator />
      </AfterLaunch>
      <GestureHandlerRootView
        className="flex-1"
        onTouchStart={disarmInlineConfirmsOnTouch}
        style={
          Platform.OS === "android"
            ? { flex: 1, backgroundColor: navigationTheme.colors.background }
            : undefined
        }
        onTouchStartCapture={perfProbe?.touchStart}
        onTouchEndCapture={perfProbe?.touchEnd}
        onTouchCancelCapture={perfProbe?.touchEnd}
      >
        <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
          <SafeAreaProvider initialMetrics={initialWindowMetrics}>
            {Platform.OS === "android" ? (
              <StatusBar barStyle={themeAppearance === "dark" ? "light-content" : "dark-content"} />
            ) : null}
            {/* native-stack forwards the navigation theme's `dark` as the nav bar's
                overrideUserInterfaceStyle; without it every native header is forced light
                even in system dark mode. */}
            <GlobalVoiceInputControl>
              <NativeLayoutMetricsProvider>
                <Navigation
                  ref={attachRootNavigation}
                  linking={appLinking}
                  onReady={handleNavigationReady}
                  theme={navigationTheme}
                  onStateChange={handleNavigationStateChange}
                />
                <Dialog.Host />
                <ThreadArrangementHost />
                <ProjectChipIconRasterizer />
              </NativeLayoutMetricsProvider>
            </GlobalVoiceInputControl>
            {/* Anchored-menu overlays render here — in-window, so the
                keyboard stays up while a dropdown is open. */}
            <OverlayPortalHost />
          </SafeAreaProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </>
  );
}
