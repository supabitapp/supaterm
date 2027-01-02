import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { unwrapBracketedIpv6Host } from "@supaterm/shared/Net";

import {
  desktopDir,
  resolveDevProtocolClient,
  resolveElectronLaunchCommand,
} from "./electron-launcher.mjs";
import { waitForResources } from "./wait-for-resources.mjs";

const devServerUrl = process.env.VITE_DEV_SERVER_URL?.trim();
if (!devServerUrl) {
  throw new Error("VITE_DEV_SERVER_URL is required for desktop development.");
}

const devServer = new URL(devServerUrl);
const port = Number.parseInt(devServer.port, 10);
if (!Number.isInteger(port) || port <= 0) {
  throw new Error(`VITE_DEV_SERVER_URL must include an explicit port: ${devServerUrl}`);
}

const requiredFiles = [
  "dist-electron/main.cjs",
  "dist-electron/backend/DesktopBackendRecoveryWorker.cjs",
  "dist-electron/preload.cjs",
  "../server/dist/bin.mjs",
];
const watchedDirectories = [
  { directory: "dist-electron", files: new Set(["main.cjs", "preload.cjs"]) },
  { directory: "dist-electron/backend", files: new Set(["DesktopBackendRecoveryWorker.cjs"]) },
  { directory: "../server/dist", files: new Set(["bin.mjs"]) },
];
const forcedShutdownTimeoutMs = 1_500;
const restartDebounceMs = 120;
const quickExitWindowMs = 10_000;
const maxQuickExits = 3;
const quickExitBackoffMs = 1_000;
const devRelaunchExitCode = 75;
const remoteDebuggingPort = process.env.SUPATERM_DESKTOP_REMOTE_DEBUGGING_PORT?.trim();
// oxlint-disable-next-line supaterm/no-global-process-runtime -- Standalone dev script has no Effect runtime.
const hostPlatform = NodeOS.platform();
const parentPid = process.ppid;
const parentWatchIntervalMs = 1_000;

NodeChildProcess.execFileSync(
  process.execPath,
  [NodePath.join(desktopDir, "scripts/build-browser-secret.mjs")],
  { stdio: "inherit" },
);
NodeChildProcess.execFileSync(
  process.execPath,
  [NodePath.join(desktopDir, "scripts/build-mac-helpers.mjs")],
  { stdio: "inherit" },
);
NodeChildProcess.execFileSync(
  process.execPath,
  [NodePath.join(desktopDir, "scripts/build-apple-speech.mjs")],
  { stdio: "inherit" },
);

await waitForResources({
  baseDir: desktopDir,
  files: requiredFiles,
  tcpHost: unwrapBracketedIpv6Host(devServer.hostname),
  tcpPort: port,
});

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
const devProtocolClient = resolveDevProtocolClient();
if (devProtocolClient) {
  childEnv.SUPATERM_DESKTOP_APP_USER_MODEL_ID = devProtocolClient.appBundleId;
  childEnv.SUPATERM_DESKTOP_PROTOCOL_REGISTRATION_MANAGED = "1";
}

let shuttingDown = false;
let restartTimer = null;
let currentApp = null;
let quickExits = 0;
let restartQueue = Promise.resolve();
const watchers = [];

function signalApp(app, signal) {
  if (hostPlatform === "win32") {
    app.kill(signal);
    return;
  }
  if (typeof app.pid !== "number") return;
  try {
    process.kill(-app.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

function startApp() {
  if (shuttingDown || currentApp !== null) {
    return;
  }

  const electronArgs = [
    "--use-mock-keychain",
    "--supaterm-dev-supervised",
    ...(remoteDebuggingPort ? [`--remote-debugging-port=${remoteDebuggingPort}`] : []),
    // e.g. --use-mock-keychain, so a test instance never touches the login keychain.
    ...(process.env.SUPATERM_DESKTOP_EXTRA_ELECTRON_ARGS?.trim().split(/\s+/).filter(Boolean) ??
      []),
  ];
  const launchArgs = devProtocolClient
    ? electronArgs
    : [...electronArgs, `--supaterm-dev-root=${desktopDir}`, "dist-electron/main.cjs"];
  const electronCommand = resolveElectronLaunchCommand(launchArgs);
  const app = NodeChildProcess.spawn(electronCommand.electronPath, electronCommand.args, {
    cwd: desktopDir,
    env: childEnv,
    stdio: "inherit",
    detached: hostPlatform !== "win32",
  });

  currentApp = app;

  const stableTimer = setTimeout(() => {
    quickExits = 0;
  }, quickExitWindowMs);

  const onEnd = (reason, relaunch = false) => {
    clearTimeout(stableTimer);
    if (currentApp !== app) return;
    currentApp = null;
    if (shuttingDown) return;
    if (relaunch) {
      quickExits = 0;
      scheduleRestart();
      return;
    }
    if (!reason) return;
    quickExits += 1;
    if (quickExits >= maxQuickExits) {
      console.error(
        `[dev-electron] Supaterm (Dev) ${reason} ${quickExits} times within ${quickExitWindowMs / 1000}s of starting. Waiting for the next rebuild.`,
      );
      return;
    }
    const delay = quickExitBackoffMs * 2 ** (quickExits - 1);
    console.error(`[dev-electron] Supaterm (Dev) ${reason}. Relaunching in ${delay / 1000}s.`);
    scheduleRestart(delay);
  };

  app.once("error", (error) => onEnd(`failed to start (${error.message})`));
  app.once("exit", (code, signal) => {
    signalApp(app, "SIGKILL");
    onEnd(
      signal !== null || code !== 0 ? `exited (${signal ?? `code ${code}`})` : null,
      code === devRelaunchExitCode,
    );
  });
}

async function stopApp() {
  const app = currentApp;
  if (!app) {
    return;
  }

  currentApp = null;

  await new Promise((resolve) => {
    let settled = false;

    const finish = () => {
      if (settled) {
        return;
      }

      settled = true;
      resolve();
    };

    app.once("exit", finish);
    signalApp(app, "SIGTERM");

    setTimeout(() => {
      if (settled) {
        return;
      }

      signalApp(app, "SIGKILL");
      finish();
    }, forcedShutdownTimeoutMs).unref();
  });
}

function scheduleRestart(delayMs = restartDebounceMs) {
  if (shuttingDown) {
    return;
  }

  if (restartTimer) {
    clearTimeout(restartTimer);
  }

  restartTimer = setTimeout(() => {
    restartTimer = null;
    restartQueue = restartQueue
      .catch(() => undefined)
      .then(async () => {
        await stopApp();
        if (!shuttingDown) {
          startApp();
        }
      });
  }, delayMs);
}

function startWatchers() {
  for (const { directory, files } of watchedDirectories) {
    const watcher = NodeFS.watch(
      NodePath.join(desktopDir, directory),
      { persistent: true },
      (_eventType, filename) => {
        if (typeof filename !== "string" || !files.has(filename)) {
          return;
        }

        quickExits = 0;
        scheduleRestart();
      },
    );

    watchers.push(watcher);
  }
}

async function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  for (const watcher of watchers) {
    watcher.close();
  }

  await stopApp();

  process.exit(exitCode);
}

startWatchers();
startApp();

process.once("SIGINT", () => {
  void shutdown(130);
});
process.once("SIGTERM", () => {
  void shutdown(143);
});
process.once("SIGHUP", () => {
  void shutdown(129);
});
// A parent killed without forwarding a signal leaves us reparented (to a subreaper on Linux, not
// necessarily PID 1), and nothing else would ever stop the restart loop. This only notices the
// death of our direct parent, so vite.config.ts launches us without a shell in between. Windows
// never reparents, and reading process.ppid there snapshots the process table.
if (hostPlatform !== "win32") {
  setInterval(() => {
    if (process.ppid !== parentPid) {
      void shutdown(129);
    }
  }, parentWatchIntervalMs).unref();
}
