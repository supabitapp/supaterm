import { letFibersGoFirst, runWhenFibersWait } from "@supaterm/client-runtime/platform";
import { enabledEnvironmentIds } from "@supaterm/client-runtime/state/connections";
import {
  holdUpdateGroupsForLaunch,
  pauseUpdateGroups,
} from "@supaterm/client-runtime/state/grouped-updates";
import { createFirstListReadAtom } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as SplashScreen from "expo-splash-screen";
import { setLocale } from "gt-react-native";
import { AppState, Dimensions, Platform } from "react-native";

import { appState } from "./connection/background-activity";
import { environmentCatalog } from "./connection/catalog";
import { expectHomeShells, readHomeShells } from "./connection/environment-cache-store";
import { installDiagnosticLogging } from "./features/diagnostics/diagnosticLogging";
import { watchLaunchNotification } from "./features/push/launchNotification";
import { savedLanguageLocales } from "./i18n/savedLanguage";
import { logDiagnostic } from "./lib/diagnosticLog";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import {
  openLaunchPaintGate,
  openLaunchPaintGateInBackground,
  shutLaunchPaintGate,
} from "./lib/launchPaintGate";
import { whenLaunchSplashHidden } from "./lib/launch-splash";
import { readLaunchURL } from "./lib/launchURL";
import { readLaunchThreadRowSync } from "./persistence/mobile-database";
import { prepareCredentialKeychain } from "./persistence/secureStore";
import { appAtomRegistry } from "./state/atom-registry";
import { mobilePreferencesAtom } from "./state/preferences";
import { serverEnvironment } from "./state/server";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { showStartupShells } from "./state/startup-shells";

declare const module: { readonly hot?: FoundationHotModule } | undefined;

// Bound how long App evaluation waits for the saved catalog and initial native I/O kickoff so a
// locked keychain or slow storage never delays rendering the shell.
const EARLY_STARTUP_CAP_MS = 25;
// Brief yield after catalog hydration so supervisor fibers read credentials and dispatch their
// first native HTTP request before App's module graph occupies the JS thread.
const CONNECTION_KICKOFF_YIELD_MS = 4;

void SplashScreen.preventAutoHideAsync().catch(() => {});
prepareCredentialKeychain();

/**
 * On wide iOS layouts (iPad / unfolded columns), starts reading the remembered thread's cached
 * snapshot and registers its opening-session subscription as soon as preferences and the saved
 * catalog resolve, instead of waiting for navigation to mount and run `launchWorkspaceURL`.
 */
function startRememberedThreadPreopen(): () => void {
  if (Platform.OS !== "ios") return () => {};
  if (!Platform.isPad && Dimensions.get("window").width < 600) return () => {};

  let done = false;
  let unsubPrefs: (() => void) | null = null;
  let unsubCatalog: (() => void) | null = null;

  const stop = () => {
    if (done) return;
    done = true;
    unsubPrefs?.();
    unsubCatalog?.();
    unsubPrefs = null;
    unsubCatalog = null;
  };

  const tryOpen = () => {
    if (done) return;
    const prefsResult = appAtomRegistry.get(mobilePreferencesAtom);
    if (AsyncResult.isInitial(prefsResult)) return;
    if (!AsyncResult.isSuccess(prefsResult)) {
      stop();
      return;
    }
    const thread = prefsResult.value.workspaceSelections?.threads;
    if (!thread) {
      stop();
      return;
    }
    const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return;
    stop();
    const environmentId = thread.environmentId as EnvironmentId;
    if (catalog.entries.get(environmentId)?.enabled !== true) return;
    const { startOpeningEnvironmentThread } =
      require("./state/threads") as typeof import("./state/threads");
    startOpeningEnvironmentThread(environmentId, thread.threadId as ThreadId);
  };

  unsubPrefs = appAtomRegistry.subscribe(mobilePreferencesAtom, tryOpen);
  unsubCatalog = appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, tryOpen);
  tryOpen();
  return stop;
}

/** A launch goes on without its head start: each screen loads what it shows by itself. */
function reportLaunchError(error: unknown): void {
  logDiagnostic("runtime.exception");
  console.warn("[launch] could not start loading what opens first", error);
}

// A launch that never hides its splash, as in the background, lets go of its thread after this.
const LAUNCH_THREAD_LIMIT_MS = 15_000;

/**
 * Starts loading the thread that a link or a notification tap launched the app into, once the
 * saved catalog knows its machine. Waiting for its screen puts that load behind the answers of
 * every machine. Reads the link and the tap without consuming them.
 */
function startLinkedThreadPreopen(): () => void {
  let looking = true;
  let unsubCatalog: (() => void) | null = null;
  let stopWatching = () => {};
  const guarded =
    <Args extends ReadonlyArray<unknown>>(step: (...args: Args) => void) =>
    (...args: Args) => {
      try {
        step(...args);
      } catch (error) {
        reportLaunchError(error);
      }
    };
  const stopLooking = guarded(() => {
    looking = false;
    stopWatching();
  });
  const stop = () => {
    stopLooking();
    unsubCatalog?.();
    unsubCatalog = null;
  };

  const open = guarded((thread: ScopedThreadRef | null) => {
    if (!looking || thread === null) return;
    stopLooking();
    const onCatalog = guarded(() => {
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (!catalog.isReady) return;
      stop();
      const entry = catalog.entries.get(thread.environmentId);
      if (entry?.enabled !== true || entry.unsupportedReason !== undefined) return;
      const dropRow = readLaunchThreadRowSync(thread.environmentId, thread.threadId);
      const screenCanOpen = new Promise<void>((resolve) => {
        const limit = setTimeout(resolve, LAUNCH_THREAD_LIMIT_MS);
        whenLaunchSplashHidden(() => {
          clearTimeout(limit);
          resolve();
        });
      });
      void Promise.resolve()
        .then(() => {
          const { startOpeningLaunchThread } =
            require("./state/threads") as typeof import("./state/threads");
          return startOpeningLaunchThread(thread, screenCanOpen);
        })
        .catch(reportLaunchError)
        .finally(dropRow);
    });
    unsubCatalog = appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, onCatalog);
    onCatalog();
  });

  guarded(() => {
    stopWatching = watchLaunchNotification(open);
  })();
  whenLaunchSplashHidden(stopLooking);
  readLaunchURL().then(
    guarded((url: string | null) => {
      // Every dev client launch has a URL of its own, which must not load the parser.
      if (!url?.includes("threads")) return;
      // iOS hands the same URL to a JS restart, which updates do in the background.
      if (Platform.OS === "ios" && AppState.currentState === "background") return;
      const { threadOfLaunchURL } =
        require("./lib/launchThreadLink") as typeof import("./lib/launchThreadLink");
      open(threadOfLaunchURL(url));
    }),
    () => {},
  );
  return stop;
}

/** Loads the saved language while App loads, which draws nothing until it is there. */
function startSavedLanguage(): () => void {
  let unsubscribe: (() => void) | null = null;
  const stop = () => {
    unsubscribe?.();
    unsubscribe = null;
  };
  const onPreferences = () => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    if (AsyncResult.isInitial(preferences)) return;
    stop();
    const language = AsyncResult.isSuccess(preferences) ? preferences.value.language : undefined;
    // I18nProvider tries again, and falls back to English.
    void setLocale(savedLanguageLocales(language).catalogLocale).catch(() => {});
  };
  unsubscribe = appAtomRegistry.subscribe(mobilePreferencesAtom, onPreferences);
  onPreferences();
  return stop;
}

/** Android stops JS timers in the background, where a queued message still waits to be sent. */
function pauseUpdateGroupsInBackground(): () => void {
  if (Platform.OS !== "android") return () => {};
  const onState = (state: string | null | undefined) => pauseUpdateGroups(state === "background");
  onState(AppState.currentState);
  const subscription = AppState.addEventListener("change", onState);
  return () => subscription.remove();
}

shutLaunchPaintGate();
// Before the mount below, which loads the caches that the home shells stand in for.
const provideHomeShells = expectHomeShells();

const startupDisposers = [
  pauseUpdateGroupsInBackground(),
  openLaunchPaintGateInBackground(appState),
  // Mounts the connection catalog and fans out to each enabled environment's cached shell
  // and opening-session sync before App's UI module graph evaluates.
  appAtomRegistry.mount(shellCachesReadAtom),
  appAtomRegistry.mount(mobilePreferencesAtom),
  startSavedLanguage(),
  installDiagnosticLogging(),
  startRememberedThreadPreopen(),
  startLinkedThreadPreopen(),
];

const releaseUpdateGroups = holdUpdateGroupsForLaunch(
  appAtomRegistry,
  createFirstListReadAtom({
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    cachedRowsAtom: environmentShell.cachedRowsAtom,
    configCacheReadAtom: serverEnvironment.configCacheReadAtom,
  }),
);
whenLaunchSplashHidden(() => {
  letFibersGoFirst();
  // In a turn of its own, so that the first frame is not behind the redraw. What the hosts sent
  // meanwhile goes first, and the one redraw then shows it.
  setTimeout(() => {
    openLaunchPaintGate();
    runWhenFibersWait(releaseUpdateGroups);
  }, 0);
});

disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of startupDisposers) dispose();
});

let earlyStartupReady: Promise<void> | null = null;

/**
 * Resolves once the connection catalog is hydrated and enabled environments have had a brief
 * window to start native storage and network I/O before App evaluates, or after a short cap so
 * offline or locked launches never stall.
 */
export function waitForEarlyStartup(): Promise<void> {
  earlyStartupReady ??= new Promise<void>((resolve) => {
    let unsubCatalog: (() => void) | null = null;
    let capTimer: ReturnType<typeof setTimeout> | null = null;

    const done = () => {
      if (capTimer !== null) clearTimeout(capTimer);
      capTimer = null;
      resolve();
    };

    // Outlives the cap: a catalog that loads after it still gets its rows on screen early.
    const onCatalog = () => {
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (!catalog.isReady) return;
      unsubCatalog?.();
      unsubCatalog = null;
      const environmentIds = [...enabledEnvironmentIds(catalog)];
      if (environmentIds.length === 0) {
        provideHomeShells(new Map());
        done();
        return;
      }
      // `runWhenFibersWait` has the limit from here. With many machines the kickoff can outlast
      // the cap, and one that has not started its reads by now waits for all of App to load.
      if (capTimer !== null) clearTimeout(capTimer);
      capTimer = null;
      setTimeout(
        () =>
          runWhenFibersWait(() => {
            // Blocks the JS thread, so it runs once the connections have had their turn to send
            // their first requests, and before App's UI graph holds the thread.
            const shells = readHomeShells(environmentIds);
            provideHomeShells(shells);
            try {
              showStartupShells(shells);
            } catch (error) {
              // The limit has ended, so only `done` loads App. Its own reads bring the rows.
              reportLaunchError(error);
            }
            done();
          }),
        CONNECTION_KICKOFF_YIELD_MS,
      );
    };

    capTimer = setTimeout(done, EARLY_STARTUP_CAP_MS);
    unsubCatalog = appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, onCatalog);
    onCatalog();
  });
  return earlyStartupReady;
}
