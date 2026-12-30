import push from "@supaterm/mobile-push";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";
import { createLogger } from "react-native-nitro-loggerkit";
import { createSystemTransport } from "react-native-nitro-loggerkit/system";
import { observeConnections } from "../../connection/diagnosticState";
import { configureDiagnosticLog, defaultLogSettings, logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { refreshLogs, writeLogs } from "./logFiles";

export const defaults = defaultLogSettings(Constants.expoConfig?.extra?.appVariant);
let session: ReturnType<typeof startSession> | undefined;
let closing = Promise.resolve();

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
  await Promise.all([closing, session?.logger.flush()]);
}

function startSession(settings: typeof defaults) {
  const logger = makeLogger();
  configureDiagnosticLog(logger, settings.level);
  const removeErrors = installErrorDiagnostics();
  const stopConnections = observeConnections();
  return {
    logger,
    stop() {
      configureDiagnosticLog(undefined, settings.level);
      removeErrors();
      stopConnections();
      closing = Promise.all([closing, logger.close()]).then(() => {});
    },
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
  let backgrounded: number | undefined;
  const { rnStartupTiming } = performance as Performance & {
    rnStartupTiming?: { startTime: number | null };
  };
  const started = rnStartupTiming?.startTime ?? performance.now();
  let current: typeof defaults | undefined;
  void refreshLogs().catch(() => {});
  const stopPreferences = appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const next = result.value.diagnosticLogging ?? defaults;
      if (current?.enabled === next.enabled && current.level === next.level) return;
      const previous = current;
      current = next;
      void push?.configurePushDiagnostics?.(next.enabled && next.level !== "error").catch(() => {});
      if (!next.enabled) {
        session?.stop();
        session = undefined;
        return;
      }
      if (session) configureDiagnosticLog(session.logger, next.level);
      else session = startSession(next);
      if (!previous) {
        logDiagnostic("app.started", {
          platform: Platform.OS === "ios" ? "ios" : "android",
          build: Application.nativeBuildVersion
            ? Number(Application.nativeBuildVersion)
            : undefined,
          threshold: next.level,
          durationMs: Math.round(performance.now() - started),
        });
      } else {
        logDiagnostic(previous.enabled ? "logging.level" : "logging.enabled", {
          threshold: next.level,
        });
      }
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
    lifecycle.remove();
    stopPreferences();
    session?.stop();
    session = undefined;
  };
}
