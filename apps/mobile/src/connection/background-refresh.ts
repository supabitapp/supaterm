import {
  BACKGROUND_REFRESH_INTERVAL_MINUTES,
  refreshInBackground,
} from "@supaterm/client-runtime/state/client-state";
import { provideAtomRuntime } from "@supaterm/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { requireOptionalNativeModule } from "expo";
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { AppState, Platform } from "react-native";

import { logDiagnostic } from "../lib/diagnosticLog";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { canReadProtectedData } from "../lib/protectedData";
import { runtime } from "../lib/runtime";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentCatalog } from "./catalog";
import { connectionAtomRuntime } from "./runtime";

const name = "supaterm.background-refresh";
const relay = requireOptionalNativeModule<{
  setBackgroundRefresh(active: boolean): Promise<void>;
}>("SupatermIroh");

const disabled =
  process.env.EXPO_PUBLIC_SHOWCASE === "1" ||
  process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE === "1";
let running = false;

TaskManager.defineTask(name, async ({ error }) => {
  const { Success, Failed } = BackgroundTask.BackgroundTaskResult;
  if (error) return Failed;
  if (disabled || running || AppState.currentState !== "background") return Success;
  running = true;
  const finishHandoff = beginForegroundHandoff();
  let relayStarted = false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const lifecycle = AppState.addEventListener("change", cancel);
  const expiration =
    Platform.OS === "ios" ? BackgroundTask.addExpirationListener(cancel) : undefined;
  try {
    if (!runtime.cachedContext && !(await canReadProtectedData())) {
      logDiagnostic("sync.backgroundLocked");
      return Success;
    }
    if (controller.signal.aborted) return Success;
    const result = await Effect.runPromise(
      refreshInBackground(
        appAtomRegistry,
        Effect.promise(async () => {
          relayStarted = true;
          await relay?.setBackgroundRefresh(true);
        }),
      ).pipe(
        provideAtomRuntime(appAtomRegistry, connectionAtomRuntime),
        Effect.timeoutOption("20 seconds"),
      ),
      { signal: controller.signal },
    );
    if (Option.isSome(result)) logDiagnostic("sync.backgroundFinished", result.value);
    else logDiagnostic("sync.backgroundTimeout");
    return Success;
  } catch {
    if (controller.signal.aborted) return Success;
    logDiagnostic("sync.backgroundFailed");
    return Failed;
  } finally {
    lifecycle.remove();
    expiration?.remove();
    if (relayStarted)
      await relay?.setBackgroundRefresh(false).catch(() => logDiagnostic("sync.backgroundFailed"));
    finishHandoff();
    running = false;
  }
});

export function installBackgroundRefresh() {
  if (disabled) return () => {};
  let enabled: boolean | undefined;
  let pending = Promise.resolve();
  const catalog = environmentCatalog.catalogValueAtom;
  const update = () => {
    const current = appAtomRegistry.get(catalog);
    if (!current.isReady) return;
    const next = Array.from(current.entries.values()).some((entry) => entry.enabled);
    if (next === enabled) return;
    enabled = next;
    pending = pending
      .then(async () => {
        if (
          (await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available
        )
          return;
        if (next)
          await BackgroundTask.registerTaskAsync(name, {
            minimumInterval: BACKGROUND_REFRESH_INTERVAL_MINUTES,
          });
        else await BackgroundTask.unregisterTaskAsync(name);
      })
      .catch(() => {
        enabled = undefined;
        logDiagnostic("sync.backgroundFailed");
      });
  };
  return appAtomRegistry.subscribe(catalog, update, { immediate: true });
}
