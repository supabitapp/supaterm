import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import { installOfflineEnvironmentMemory } from "./state/presentation";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import { useEffect, useState } from "react";
import { AppState, Platform, StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { useReducedMotion, useSharedValue } from "react-native-reanimated";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  CommonActions,
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getActionFromState,
  getStateFromPath,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import { pipe } from "effect/Function";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { LaunchBounce } from "./components/LaunchBounce";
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
import { I18nProvider } from "./i18n/I18nProvider";
import { RootStack, rootPathnameFromState } from "./Stack";
import { appAtomRegistry } from "./state/atom-registry";
import { environmentCatalog } from "./connection/catalog";
import { subscribeComposerDraftModelReconciliation } from "./state/use-composer-drafts";
import { environmentThreadShells, foregroundReturnsAtom, threadEnvironment } from "./state/threads";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { consumeInitialAppURL, restoreDraftLinkState, shouldHandleAppLink } from "./lib/appLinking";
import { disarmInlineConfirmsOnTouch } from "./lib/useInlineConfirm";
import { consumeAndroidLaunchIntent } from "./native/androidLaunchIntent";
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
import {
  resolvePendingThreadPromptLink,
  takeThreadPromptLink,
} from "./features/prompt-links/threadPromptLink";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { SubscriptionUsageCoordinator } from "./widgets/SubscriptionUsageCoordinator";
import { installSubscriptionUsageRefresh } from "./widgets/useSubscriptionUsage";
import { installUsageSpendingRefresh } from "./widgets/usageSpendingRefresh";
import { UsageSpendingCoordinator } from "./widgets/UsageSpendingCoordinator";
import { GlobalVoiceInputControl } from "./features/voice-input/GlobalVoiceInputControl";
import {
  launchSplashHomeRowsPending,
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
} from "./lib/rootNavigation";
import { pruneNewTaskFlowStates } from "./features/threads/new-task-flow-state";
import { pruneNewTaskBranchCheckouts } from "./features/threads/NewTaskDraftRouteScreen";
import { installAppUpdateChecks } from "./features/updates/app-updates";

import "../global.css";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  prepareNativeShowcaseCapture();
}

void SplashScreen.preventAutoHideAsync().catch(() => {});
void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
} as const;

function getAppStateFromPath(path: string, options: Parameters<typeof getStateFromPath>[1]) {
  return pipe(
    getStateFromPath(path, options),
    (state) => restoreDraftLinkState(state, path),
    (state) => restoreSettingsLinkState(state, settingsLinkPage()),
    takeThreadPromptLink,
    takeNewTaskPromptLink,
    withoutPairingTarget,
    startDevAutoConnect,
    takeScheduledTaskNewLink,
  );
}

const appLinking = {
  prefixes: [Linking.createURL("/"), "supaterm://", "supaterm-dev://", "supaterm-preview://"],
  config: { initialRouteName: "Home" },
  filter: shouldHandleAppLink,
  getInitialURL: async () =>
    (await consumeInitialAppURL({
      getInitialURL: () => Linking.getInitialURL(),
      clearInitialURL: () => Linking.clearInitialURL(),
      consumeNativeLaunchIntent: () => consumeAndroidLaunchIntent("url"),
      isAndroid: Platform.OS === "android",
    })) ?? (await launchWorkspaceURL()),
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
  if (state.routes[state.index]?.name !== "Home") settleLaunchSplashHomeRows();
  recordAppShortcutNavigationState(state);
  pruneNewTaskFlowStates(state);
  pruneNewTaskBranchCheckouts(state);
  pruneIncomingShareImports(state);
}

function handleNavigationReady(): void {
  handleNavigationStateChange(rootNavigationRef.getRootState());
  flushRootNavigationQueue();
}

declare const module: { readonly hot?: FoundationHotModule } | undefined;

/** Counts returns from the background, not Control Center or the app switcher. */
function installForegroundReturns(): () => void {
  let backgrounded = AppState.currentState === "background";
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") backgrounded = true;
    if (state !== "active" || !backgrounded) return;
    backgrounded = false;
    appAtomRegistry.update(foregroundReturnsAtom, (count) => count + 1);
  });
  return () => subscription.remove();
}

const appServiceDisposers = [
  // Building the connection runtime connects every saved environment. Starting here rather than at
  // the first screen read lets the handshakes, several round trips on a slow network, overlap the
  // first render instead of following it.
  appAtomRegistry.mount(environmentCatalog.catalogValueAtom),
  installUiRuntimeMemoryWarningGc(),
  installForegroundReturns(),
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  }),
  installAppearanceRuntime(),
  installSubscriptionUsageRefresh(),
  installUsageSpendingRefresh(),
  installThreadOutboxDelivery(),
  installOfflineEnvironmentMemory(),
  installComposerAttachmentUploads(),
  startIncomingShareInbox(),
  installAppShortcuts(linkToAppPath),
  installAppUpdateChecks(),
  installShowcaseCapture(rootPathnameFromState),
];
disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of appServiceDisposers) dispose();
});

// Cached shells are local reads that end in a fraction of this time; the limit keeps a failed
// read, or a list that does not lay out, from holding the splash screen.
const SPLASH_WAIT_MS = 1_500;

type LaunchCover = "native" | "bouncing" | "gone";

function SplashScreenCoordinator() {
  const { isReady } = useAppearancePreferences();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const reduceMotion = useReducedMotion();
  const [waitEnded, setWaitEnded] = useState(false);
  const [cover, setCover] = useState<LaunchCover>("native");
  const ready = useSharedValue(false);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts the limit on how long the native splash screen waits for cached shells and their rows
  useEffect(() => {
    const timer = setTimeout(() => setWaitEnded(true), SPLASH_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  const canHide = splashCanHide({
    preferencesReady: isReady,
    shellCachesRead,
    homeRowsPending,
    waitEnded,
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- hides the native splash screen once preferences have loaded and the cached rows are laid out
  useEffect(() => {
    const canHideNow = splashCanHide({
      preferencesReady: isReady,
      shellCachesRead,
      // Home holds the splash in a layout effect of the commit that gives it rows. That can be
      // this commit, after this render read the store.
      homeRowsPending: homeRowsPending || launchSplashHomeRowsPending(),
      waitEnded,
    });
    if (!canHideNow || ready.get()) return;
    ready.set(true);
    settleLaunchSplashHomeRows();
    void SplashScreen.hide();
  }, [isReady, shellCachesRead, homeRowsPending, waitEnded, ready]);

  const bouncing = cover === "bouncing" || (cover === "native" && !canHide);
  if (Platform.OS !== "ios" || reduceMotion || !bouncing) return null;
  return (
    <LaunchBounce
      ready={ready}
      onShown={() => {
        void SplashScreen.hide();
        setCover("bouncing");
      }}
      onGone={() => setCover("gone")}
    />
  );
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
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme();

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- matches the Android navigation bar to the app theme, as StatusBar does for the status bar
  useEffect(() => {
    if (Platform.OS !== "android") return;
    void requireNativeModule<{ setNavigationBarStyle(light: boolean): Promise<void> }>(
      "SupatermNativeControls",
    ).setNavigationBarStyle(themeAppearance === "light");
  }, [themeAppearance]);

  return (
    <>
      <SubscriptionUsageCoordinator />
      <UsageSpendingCoordinator />
      <GestureHandlerRootView className="flex-1" onTouchStart={disarmInlineConfirmsOnTouch}>
        <KeyboardProvider statusBarTranslucent>
          <SafeAreaProvider>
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
      <SplashScreenCoordinator />
    </>
  );
}
