import { enabledEnvironmentIds } from "@supaterm/client-runtime/state/connections";
import type { EnvironmentId } from "@supaterm/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";
import { createLogger, type Logger } from "react-native-nitro-loggerkit";
import { createSystemTransport } from "react-native-nitro-loggerkit/system";
import { environmentCatalog } from "../../connection/catalog";
import { configureDiagnosticLog, defaultLogSettings, logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentShell } from "../../state/shell";
import { refreshLogs, writeLogs } from "./logFiles";

export const defaults = defaultLogSettings(Constants.expoConfig?.extra?.appVariant);
let logger: Logger | undefined;

function makeLogger() {
  const transports = [{ transport: { name: "files", write: writeLogs } }];
  try {
    return createLogger({
      level: "trace",
      transports: [
        ...transports,
        { transport: createSystemTransport({ category: "Diagnostics" }) },
      ],
    });
  } catch {
    return createLogger({ level: "trace", transports });
  }
}

export async function flushLogs() {
  await logger?.flush();
}

function observeConnections() {
  const subscriptions = new Map<EnvironmentId, () => void>();
  let nextId = 0;
  const stop = appAtomRegistry.subscribe(
    environmentCatalog.catalogValueAtom,
    (catalog) => {
      const ids = new Set(enabledEnvironmentIds(catalog));
      for (const [id, dispose] of subscriptions) {
        if (!ids.has(id)) {
          dispose();
          subscriptions.delete(id);
        }
      }
      for (const id of ids) {
        if (subscriptions.has(id)) continue;
        const environment = ++nextId;
        let started: number | undefined;
        const connection = appAtomRegistry.subscribe(
          environmentCatalog.stateAtom(id),
          (result) => {
            if (!AsyncResult.isSuccess(result)) return;
            const { phase, stage, network, attempt, generation, retryAt, lastFailure } =
              result.value;
            const now = Date.now();
            if (phase === "connecting") started ??= now;
            const durationMs = started === undefined ? undefined : now - started;
            if (phase !== "connecting") started = undefined;
            const failure = phase === "blocked" || phase === "backoff" ? lastFailure : null;
            const event =
              phase === "blocked"
                ? "connection.blocked"
                : phase === "backoff"
                  ? "connection.failed"
                  : stage && stage !== "preparing"
                    ? "connection.stage"
                    : "connection.state";
            logDiagnostic(event, {
              environment,
              phase,
              stage,
              network,
              attempt,
              generation,
              durationMs,
              retryMs: retryAt === null ? undefined : Math.max(0, retryAt - now),
              reason: failure?.reason,
              cause: failure?.failureCause,
              hop: failure?.hop,
              route: failure?.via,
              code: failure?.httpStatus,
            });
          },
          { immediate: true },
        );
        const sync = appAtomRegistry.subscribe(
          environmentShell.statusAtom(id),
          (status) => {
            if (status === "live") logDiagnostic("sync.subscribed", { environment });
          },
          { immediate: true },
        );
        subscriptions.set(id, () => {
          connection();
          sync();
        });
      }
    },
    { immediate: true },
  );
  return () => {
    stop();
    for (const dispose of subscriptions.values()) dispose();
  };
}

function installErrorDiagnostics() {
  const { ErrorUtils, HermesInternal } = globalThis as typeof globalThis & {
    ErrorUtils?: {
      getGlobalHandler(): (error: unknown, fatal?: boolean) => void;
      setGlobalHandler(handler: (error: unknown, fatal?: boolean) => void): void;
    };
    HermesInternal?: {
      disablePromiseRejectionTracker?: () => void;
      enablePromiseRejectionTracker?: (options: {
        allRejections: boolean;
        onUnhandled: () => void;
      }) => void;
    };
  };
  const previous = ErrorUtils?.getGlobalHandler();
  const handler = (error: unknown, fatal?: boolean) => {
    logDiagnostic("runtime.exception");
    previous?.(error, fatal);
  };
  if (previous) ErrorUtils?.setGlobalHandler(handler);
  if (!__DEV__)
    HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: () => logDiagnostic("runtime.rejection"),
    });
  return () => {
    if (!__DEV__) HermesInternal?.disablePromiseRejectionTracker?.();
    if (previous && ErrorUtils?.getGlobalHandler() === handler)
      ErrorUtils.setGlobalHandler(previous);
  };
}

export function installDiagnosticLogging() {
  let removeErrors: (() => void) | undefined;
  let backgrounded: number | undefined;
  const { rnStartupTiming } = performance as Performance & {
    rnStartupTiming?: { startTime: number | null };
  };
  const started = rnStartupTiming?.startTime ?? performance.now();
  let current: typeof defaults | undefined;
  let stopConnections: (() => void) | undefined;
  void refreshLogs(true).catch(() => {});
  const stopPreferences = appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const next = result.value.diagnosticLogging ?? defaults;
      if (current?.enabled === next.enabled && current.level === next.level) return;
      const previous = current;
      current = next;
      if (next.enabled) logger ??= makeLogger();
      configureDiagnosticLog(next.enabled ? logger : undefined, next.level);
      if (!next.enabled) {
        removeErrors?.();
        removeErrors = undefined;
        stopConnections?.();
        stopConnections = undefined;
        return;
      }
      removeErrors ??= installErrorDiagnostics();
      if (!previous) {
        logDiagnostic("app.started", {
          platform: Platform.OS === "ios" ? "ios" : "android",
          build: Number(Application.nativeBuildVersion),
          threshold: next.level,
          durationMs: Math.round(performance.now() - started),
        });
      } else {
        logDiagnostic(previous.enabled ? "logging.level" : "logging.enabled", {
          threshold: next.level,
        });
      }
      stopConnections ??= observeConnections();
    },
    { immediate: true },
  );
  const lifecycle = AppState.addEventListener("change", (state) => {
    if (state === "background") {
      backgrounded = Date.now();
      logDiagnostic("app.background");
      void flushLogs();
    } else if (state === "active") {
      void refreshLogs().catch(() => {});
      logDiagnostic("app.active", {
        durationMs: backgrounded === undefined ? undefined : Date.now() - backgrounded,
      });
      backgrounded = undefined;
    }
  });
  return () => {
    removeErrors?.();
    lifecycle.remove();
    stopPreferences();
    stopConnections?.();
    configureDiagnosticLog(undefined, "info");
    void logger?.close();
    logger = undefined;
  };
}
