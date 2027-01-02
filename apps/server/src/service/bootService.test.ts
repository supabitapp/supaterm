// oxlint-disable-next-line effecttsgo/node-builtin-import -- Cross-process launcher contention uses real filesystem leases and IPC barriers.
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as CliError from "effect/cli/CliError";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { vi } from "vite-plus/test";

import * as ProcessRunner from "../processRunner.ts";
import { restoreMarkerPath, serviceLauncherLockPath } from "../serviceLauncher.ts";
import * as BootService from "./bootService.ts";
import { pinnedRuntimePaths } from "./pinnedRuntime.ts";
import { macServiceSigningChanged, preflightServiceUpgrade } from "./servicePreflight.ts";
import { RESTORE_OOMD_WATCH_SCRIPT } from "./userManagerOom.ts";
import {
  decodeServiceUnit,
  disabledServiceTask,
  LIST_SCHEDULED_TASKS_SCRIPT,
  parseServiceState,
  serviceTaskIsDisabled,
  SERVICE_ENV_FILE,
  SERVICE_LAUNCHER_PROTOCOL,
  SERVICE_RESTART_PENDING_FILE,
  serviceStateHasPendingUpdate,
  serviceUnitLogPathOf,
} from "./serviceProtocol.ts";

const linuxRuntime = "/home/theo/.supaterm/runtime/versions/1.2.3/supaterm";
const linuxPlan = {
  program: [linuxRuntime, "__service-launcher"],
  baseDir: "/home/theo/.supaterm",
  logPath: "/home/theo/.supaterm/userdata/logs/boot-service.log",
  unitPath: "/home/theo/.config/systemd/user/supaterm.service",
};

const leaseObserver = vi.hoisted(() => ({ contended: (_destination: string) => {} }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      try {
        return actual.renameSync(...args);
      } catch (error) {
        if (["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) {
          leaseObserver.contended(String(args[1]));
        }
        throw error;
      }
    },
  };
});

const windowsTaskOptions = {
  userId: "PC\\theo",
  homeDir: "C:\\Users\\theo",
  conhostPath: "C:\\Windows\\System32\\conhost.exe",
};

it("reads the served Supaterm home and log back out of a rendered unit, plist, or task", () => {
  const plan = (baseDir: string) => ({
    program: [`${baseDir}/runtime/versions/1.2.3/supaterm`, "__service-launcher"],
    baseDir,
    logPath: `${baseDir}/userdata/logs/boot-service.log`,
    unitPath: "/home/theo/.config/systemd/user/supaterm.service",
  });

  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServiceUnit(plan("/home/theo/.supaterm")),
    ),
  ).toBe("/home/theo/.supaterm");
  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServiceUnit(plan("/home/theo/supaterm Data/100%")),
    ),
  ).toBe("/home/theo/supaterm Data/100%");
  expect(
    serviceUnitLogPathOf(BootService.renderBootServiceUnit(plan("/home/theo/Supaterm Data/100%"))),
  ).toBe("/home/theo/Supaterm Data/100%/userdata/logs/boot-service.log");
  expect(
    serviceUnitLogPathOf(
      BootService.renderBootServicePlist(plan("/Users/theo/a&b"), {
        homeDir: "/Users/theo",
        environmentPath: "/usr/bin",
      }),
    ),
  ).toBe("/Users/theo/a&b/userdata/logs/boot-service.log");
  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServicePlist(plan("/Users/theo/a&b"), {
        homeDir: "/Users/theo",
        environmentPath: "/usr/bin",
      }),
    ),
  ).toBe("/Users/theo/a&b");
  expect(
    BootService.bootServiceBaseDirOf(
      BootService.renderBootServiceTask(
        plan("C:\\Users\\theo\\Supaterm a&b\\"),
        windowsTaskOptions,
      ),
    ),
  ).toBe("C:\\Users\\theo\\Supaterm a&b\\");
  expect(BootService.bootServiceBaseDirOf("[Service]\nExecStart=/x\n")).toBeUndefined();
});

it("protects the server unit from agents under CPU and memory pressure", () => {
  const unit = BootService.renderBootServiceUnit({
    program: ["/home/theo/.supaterm/runtime/versions/1.2.3/supaterm", "__service-launcher"],
    baseDir: "/home/theo/.supaterm",
    logPath: "/home/theo/.supaterm/userdata/logs/boot-service.log",
    unitPath: "/home/theo/.config/systemd/user/supaterm.service",
  });
  const service = unit.slice(unit.indexOf("[Service]"), unit.indexOf("[Install]"));
  for (const line of [
    "CPUWeight=1000",
    "IOWeight=1000",
    "MemoryLow=1536M",
    "OOMScoreAdjust=100",
    "OOMPolicy=continue",
  ]) {
    expect(service.split("\n")).toContain(line);
  }
});

it.each([
  ["a unit", "/home/theo/Supaterm Data/100%$x", BootService.renderBootServiceUnit],
  [
    "a plist",
    "/Users/theo/a&b <c>",
    (plan: BootService.BootServicePlan) =>
      BootService.renderBootServicePlist(plan, { homeDir: "/Users/theo", environmentPath: "" }),
  ],
  [
    "a task",
    "C:\\Users\\theo\\Supaterm a&b <c>",
    (plan: BootService.BootServicePlan) =>
      BootService.renderBootServiceTask(plan, windowsTaskOptions),
  ],
] as const)("reads the launcher back out of %s", (_, baseDir, render) => {
  const program = `${baseDir}/runtime/versions/1.2.3/supaterm`;
  expect(
    BootService.bootServiceProgramOf(
      render({ program: [program, "__service-launcher"], baseDir, logPath: "/log", unitPath: "" }),
    ),
  ).toBe(program);
});

it("outweighs the agents slice for CPU and disk", () => {
  const unit = BootService.renderBootServiceUnit(linuxPlan);

  expect(unit).toContain("CPUWeight=1000");
  expect(unit).toContain("IOWeight=1000");
});

// systemd rejects a unit whose executable has a control character, quote or backslash, even quoted.
it.each([
  ["a double quote", '/home/theo/Supaterm "Data"'],
  ["a single quote", "/home/theo/Theo's Supaterm"],
  ["a backslash", "/home/theo/Supaterm\\Data"],
  ["a newline", "/home/theo/Supaterm\nData"],
])("renders a loadable unit, or refuses, for a Supaterm home with %s", (_, baseDir) => {
  let unit: string;
  try {
    unit = BootService.renderBootServiceUnit({
      program: [`${baseDir}/runtime/versions/1.2.3/supaterm`, "__service-launcher"],
      baseDir,
      logPath: `${baseDir}/userdata/logs/boot-service.log`,
      unitPath: "/home/theo/.config/systemd/user/supaterm.service",
    });
  } catch {
    return;
  }
  for (const line of unit.split("\n")) {
    expect(line === "" || line.startsWith("[") || line.includes("=")).toBe(true);
  }
  const execStart = unit.split("\n").find((line) => line.startsWith("ExecStart="));
  const executable = execStart
    ?.slice("ExecStart=".length)
    .match(/^"((?:\\.|[^"\\])*)"|^(\S+)/)
    ?.slice(1)
    .find((group) => group !== undefined)
    ?.replace(/\\(.)/g, "$1");
  expect(executable).toBeDefined();
  const unsafe = [...(executable ?? "")].filter(
    (char) => char.charCodeAt(0) < 0x20 || `"'\\`.includes(char),
  );
  expect(unsafe).toEqual([]);
});

const macInstallerPath =
  "/opt/homebrew/bin:/Users/theo/.npm-global/bin:/Users/theo/.nvm/versions/node/v22.16.0/bin:/usr/bin:/bin";

const SCHTASKS = "D:\\WinNT\\System32\\schtasks.exe";
const TASKKILL = "D:\\WinNT\\System32\\taskkill.exe";
const POWERSHELL = "D:\\WinNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

const makeHarness = Effect.fn("test.make_boot_service_harness")(function* (
  platform: NodeJS.Platform = "linux",
  installerPath = macInstallerPath,
  xdgConfigHome?: string,
  managerXdgConfigHome = xdgConfigHome,
  installBinDir?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-boot-service-test-" });
  const managerUnitDir = path.join(
    managerXdgConfigHome !== undefined && path.isAbsolute(managerXdgConfigHome)
      ? managerXdgConfigHome
      : path.join(home, ".config"),
    "systemd",
    "user",
  );
  const baseDir = path.join(home, ".supaterm");
  const statePath = path.join(baseDir, "runtime", "service-state.json");
  const runtime = pinnedRuntimePaths(path, baseDir, "1.2.3", platform);
  yield* fs.makeDirectory(path.dirname(runtime.entryPath), { recursive: true });
  yield* fs.writeFileString(runtime.entryPath, "#!/bin/sh\n", { mode: 0o755 });
  yield* fs.writeFileString(runtime.sentinelPath, "1.2.3\n");

  const commands: string[] = [];
  const invocations: ProcessRunner.ProcessRunInput[] = [];
  const timeouts = new Map<string, unknown>();
  const control: {
    failCommand: string | undefined;
    interruptCommand?: string;
    stateAfterStop?: string;
    /** `undefined` makes `loginctl show-user` fail, as when logind does not know the user. */
    linger: string | undefined;
    managerReachable: boolean;
    /** The user bus is found only through `XDG_RUNTIME_DIR`, as without a login session. */
    busNeedsRuntimeDir: boolean;
    lingerStartsManager: boolean;
    enabled: boolean;
    active: boolean;
    /** systemd refuses starts until `reset-failed`, as after `StartLimitBurst` trips. */
    startLimitHit: boolean;
    /** A Windows launcher: it holds its lock until its task ends. */
    launcher?: { readonly close: () => void };
    /** Task Scheduler's own copy of the task. */
    task?: { xml: string; enabled: boolean };
    /** A task whose record is damaged reads as missing, yet fails `/Create /F` until `/Delete`. */
    taskUnloadable?: boolean;
    userDomain?: string;
    /**
     * The name the task was registered under. Windows finds it by `/Query` in any case, but refuses
     * to change it when a non-ASCII letter differs, and echoes back the name `/TN` asked for.
     */
    registeredTaskName?: string;
    /** What Win32_Process lists for the launcher query. */
    processes?: ReadonlyArray<object>;
  } = {
    failCommand: undefined,
    linger: "yes",
    managerReachable: true,
    busNeedsRuntimeDir: false,
    lingerStartsManager: true,
    enabled: true,
    active: true,
    startLimitHit: false,
  };
  const runner = ProcessRunner.ProcessRunner.of({
    run: Effect.fn("test.run_boot_service_command")(function* (
      input: ProcessRunner.ProcessRunInput,
    ) {
      const command = `${input.command} ${input.args.join(" ")}`;
      commands.push(command);
      if (command === control.interruptCommand) return yield* Effect.interrupt;
      invocations.push(input);
      timeouts.set(command, input.timeout);
      if (command === "systemctl --user reset-failed supaterm.service")
        control.startLimitHit = false;
      const refusedStart = control.startLimitHit && command.startsWith("systemctl --user restart ");
      // `--no-block` only queues the job, so systemd reports success even when it refuses it.
      const taskName = input.args[input.args.indexOf("/TN") + 1] ?? "";
      const taskNameRefused =
        input.command === SCHTASKS &&
        input.args[0] !== "/Query" &&
        control.registeredTaskName !== undefined &&
        taskName !== control.registeredTaskName &&
        taskName.toLowerCase() === control.registeredTaskName.toLowerCase();
      const failed =
        command === control.failCommand ||
        taskNameRefused ||
        (refusedStart && command === "systemctl --user restart supaterm.service");
      if (!failed && command.startsWith("loginctl enable-linger --no-ask-password ")) {
        control.linger = "yes";
        control.managerReachable ||= control.lingerStartsManager;
      }
      if (
        !failed &&
        (command === "systemctl --user enable supaterm.service" ||
          command.startsWith("launchctl enable "))
      ) {
        control.enabled = true;
      }
      const taskMissing =
        input.command === SCHTASKS &&
        input.args[0] !== "/Create" &&
        control.task === undefined &&
        !(input.args[0] === "/Delete" && control.taskUnloadable === true);
      if (input.command === SCHTASKS && !failed) {
        if (input.args[0] === "/Create") {
          // schtasks reads a file without a BOM in the ANSI code page, not as UTF-8.
          const bytes = yield* fs.readFile(input.args[2] ?? "");
          const xml =
            bytes[0] === 0xff ? decodeServiceUnit(bytes) : Buffer.from(bytes).toString("latin1");
          control.task = { xml, enabled: !serviceTaskIsDisabled(xml) };
        }
        if (control.task !== undefined && input.args[0] === "/Change") {
          control.task.enabled = input.args.includes("/ENABLE");
        }
        if (input.args[0] === "/Delete") {
          delete control.task;
          control.taskUnloadable = false;
        }
        // Ending a task that is not registered does not reach a launcher it started.
        if (input.args[0] === "/End" && !taskMissing) control.launcher?.close();
      }
      if (command === `${TASKKILL} /PID 4242 /F`) control.launcher?.close();
      if (
        !refusedStart &&
        !failed &&
        (command.startsWith("systemctl --user restart ") ||
          command.startsWith("launchctl bootstrap "))
      ) {
        control.active = true;
      }
      // The manager loads units only from its own unit directory.
      const unitOutsideManager =
        command === "systemctl --user enable supaterm.service" &&
        !(yield* fs.exists(path.join(managerUnitDir, "supaterm.service")));
      // A stop that fails (a timeout, say) has still stopped the service.
      if (
        command === "systemctl --user stop supaterm.service" ||
        command.startsWith("launchctl bootout --wait ")
      ) {
        control.active = false;
      }
      if (
        control.stateAfterStop !== undefined &&
        (command === "systemctl --user stop supaterm.service" ||
          command.startsWith("launchctl bootout --wait "))
      ) {
        yield* fs.writeFileString(statePath, control.stateAfterStop);
      }
      return {
        stdout:
          input.command === POWERSHELL
            ? input.args.includes(LIST_SCHEDULED_TASKS_SCRIPT)
              ? `${control.registeredTaskName ?? ""}\r\n`
              : JSON.stringify(control.processes ?? [])
            : input.command === "busctl"
              ? JSON.stringify({
                  type: "as",
                  data: [
                    "/usr/lib/systemd/user",
                    `${managerUnitDir}.control`,
                    "/run/user/501/systemd/transient",
                    managerUnitDir,
                    "/etc/systemd/user",
                  ],
                })
              : input.args[0] === "__service-preflight"
                ? JSON.stringify(
                    yield* preflightServiceUpgrade({
                      version: /versions[\\/]([^\\/]+)[\\/]/.exec(input.command)?.[1] ?? "1.2.3",
                      databasePath: input.args[2]!,
                      launcherProtocol: Number(input.args[4]),
                    }).pipe(
                      Effect.provideService(HostProcess.HomeDirectory, home),
                      Effect.provideService(HostProcess.Platform, platform),
                      Effect.provide(
                        ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer)),
                      ),
                    ),
                  )
                : input.command === SCHTASKS && input.args.includes("/XML")
                  ? control.task?.enabled === false
                    ? disabledServiceTask(control.task.xml)
                    : (control.task?.xml ?? "")
                  : input.command === "loginctl" && input.args[0] === "show-user"
                    ? `${control.linger ?? ""}\n`
                    : input.command === "launchctl" && input.args[0] === "print-disabled"
                      ? `disabled services = {\n\t"${BootService.BOOT_SERVICE_LAUNCHD_LABEL}" => ${control.enabled ? "enabled" : "disabled"}\n}\n`
                      : input.args[1] === "is-enabled"
                        ? control.enabled
                          ? "enabled\n"
                          : "disabled\n"
                        : "",
        stderr: "",
        code: ChildProcessSpawner.ExitCode(
          taskMissing && input.args.includes("/HRESULT")
            ? 0x80070002
            : failed ||
                taskMissing ||
                unitOutsideManager ||
                ((command === "systemctl --user show-environment" || input.command === "busctl") &&
                  (!control.managerReachable ||
                    (control.busNeedsRuntimeDir && input.env?.XDG_RUNTIME_DIR === undefined))) ||
                (input.command === "loginctl" &&
                  input.args[0] === "show-user" &&
                  control.linger === undefined) ||
                (input.args[1] === "is-active" && !control.active) ||
                (input.args[1] === "is-enabled" && !control.enabled)
              ? 1
              : input.command === "launchctl" && input.args[0] === "print" && !control.active
                ? 113
                : 0,
        ),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      };
    }, Effect.orDie),
  });
  const makeService = (
    environmentPath: string | undefined = installerPath,
    cliVersion = "1.2.3",
    serviceBaseDir = baseDir,
    insideService = false,
    hostExecPath = "/usr/bin/supaterm",
    underSudo = false,
    serviceInstallBinDir: string | null | undefined = installBinDir,
  ) =>
    Effect.gen(function* () {
      const paths = pinnedRuntimePaths(path, serviceBaseDir, cliVersion, platform);
      yield* fs.makeDirectory(path.dirname(paths.entryPath), { recursive: true });
      yield* fs.writeFileString(paths.entryPath, "#!/bin/sh\n", { mode: 0o755 });
      yield* fs.writeFileString(paths.sentinelPath, `${cliVersion}\n`);
      return yield* BootService.make({
        baseDir: serviceBaseDir,
        logsDir: path.join(serviceBaseDir, "userdata", "logs"),
        cliVersion,
        host: { execPath: hostExecPath },
      });
    }).pipe(
      Effect.provideService(ProcessRunner.ProcessRunner, runner),
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, platform),
          Layer.succeed(HostProcess.UserId, underSudo ? 0 : 501),
          Layer.succeed(HostProcess.ExecutablePath, hostExecPath),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no release download expected")),
          ),
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: {
                HOME: home,
                ...(serviceInstallBinDir === undefined || serviceInstallBinDir === null
                  ? {}
                  : { SUPATERM_INSTALL_BIN_DIR: serviceInstallBinDir }),
                ...(xdgConfigHome === undefined ? {} : { XDG_CONFIG_HOME: xdgConfigHome }),
                USERPROFILE: home,
                LOCALAPPDATA: path.join(home, "AppData", "Local"),
                USERDOMAIN: control.userDomain ?? "PC",
                windir: "D:\\WinNT",
                USERNAME: "theo",
                ...(environmentPath === undefined || environmentPath === ""
                  ? {}
                  : { PATH: environmentPath }),
                ...(insideService
                  ? {
                      SUPATERM_BOOT_SERVICE_UNIT:
                        platform === "win32"
                          ? "supaterm-task.xml"
                          : platform === "darwin"
                            ? BootService.BOOT_SERVICE_PLIST_FILE
                            : "supaterm.service",
                    }
                  : {}),
                ...(underSudo ? { SUDO_USER: "julius" } : {}),
              },
            }),
          ),
        ),
      ),
    );
  const service = yield* makeService();
  return {
    service,
    makeService,
    signingChanged: (version: string) =>
      macServiceSigningChanged(baseDir, version).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(ProcessRunner.ProcessRunner, runner),
      ),
    fs,
    home,
    baseDir,
    statePath,
    commands,
    invocations,
    timeouts,
    control,
    runtime,
  };
});

it.layer(NodeServices.layer)("boot service install", (it) => {
  it.effect("refuses an incompatible runtime before stopping or replacing the service", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, statePath, commands } = yield* makeHarness();
      yield* service.install();
      commands.length = 0;
      const state = yield* fs.readFileString(statePath);
      const path = yield* Path.Path;
      const db = new NodeSqlite.DatabaseSync(path.join(baseDir, "userdata", "statev2.sqlite"));
      db.exec(
        "CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, name TEXT); INSERT INTO effect_sql_migrations VALUES (9999, 'FutureLayout')",
      );
      db.close();

      const failure = yield* Effect.flip(service.install({ allowDowngrade: true }));
      expect(failure.message).toContain("FutureLayout");
      expect(commands).not.toContain("systemctl --user stop supaterm.service");
      expect(CliError.getUserMessage(failure)).toBe(failure.message);
      expect(yield* fs.readFileString(statePath)).toBe(state);
    }),
  );

  it.effect(
    "fails before installing files or validating a runtime when lingering needs an administrator",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control, runtime } = yield* makeHarness();
        const before = yield* service.status;
        control.linger = "no";
        control.failCommand = "loginctl enable-linger --no-ask-password 501";
        yield* fs.remove(runtime.sentinelPath);

        const error = yield* service.install().pipe(Effect.flip);

        expect(error).toMatchObject({
          _tag: "BootServicePrerequisiteError",
          problem: "linger-disabled",
        });
        expect(error.message).toContain('sudo loginctl enable-linger "$(id -un)"');
        expect(error.message).toContain("last login session ends");
        expect(CliError.getUserMessage(error)).toBe(error.message);
        expect(yield* fs.exists(before.unitPath)).toBe(false);
        expect(yield* fs.exists(statePath)).toBe(false);
        expect(commands.some((command) => command.includes("__service-preflight"))).toBe(false);
        expect(
          commands.some(
            (command) => command.includes("daemon-reload") || command.includes("restart"),
          ),
        ).toBe(false);
        expect(yield* fs.readFileString(before.logPath)).toContain("[linger-disabled]");
      }),
  );

  it.effect(
    "detects a partial install and preserves the running service when repair lacks permission",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control } = yield* makeHarness();
        const plan = yield* service.install();
        const before = yield* fs.readFileString(statePath);
        const unit = yield* fs.readFileString(plan.unitPath);
        control.linger = "no";
        control.failCommand = "loginctl enable-linger --no-ask-password 501";

        expect(yield* service.status).toMatchObject({
          current: false,
          problems: ["linger-disabled"],
        });
        commands.length = 0;
        expect((yield* service.install().pipe(Effect.flip))._tag).toBe(
          "BootServicePrerequisiteError",
        );
        expect(yield* fs.readFileString(statePath)).toBe(before);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
        expect(commands).not.toContain("systemctl --user stop supaterm.service");
      }),
  );

  it.effect("enables lingering before installing and repairs stopped or disabled services", () =>
    Effect.gen(function* () {
      const { service, commands, control } = yield* makeHarness();
      control.linger = "no";
      yield* service.install();
      expect(control.linger).toBe("yes");
      expect(commands.indexOf("loginctl enable-linger --no-ask-password 501")).toBeLessThan(
        commands.indexOf("systemctl --user daemon-reload"),
      );

      control.enabled = false;
      control.active = false;
      expect(yield* service.status).toMatchObject({
        current: false,
        problems: ["service-disabled", "service-stopped"],
      });
      yield* service.install();
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("reports pinned runtime install progress to the caller", () =>
    Effect.gen(function* () {
      const { service } = yield* makeHarness();
      const stages: Array<string> = [];
      yield* service.install({ onProgress: (progress) => stages.push(progress.stage) });
      expect(stages).toEqual(["cached"]);
    }),
  );

  // regression: #29881
  it.effect.each([
    { logind: "has lingering disabled", linger: "no" },
    { logind: "does not know the user", linger: undefined },
  ])(
    "enables lingering to bring up an unreachable user manager when logind $logind",
    ({ linger }) =>
      Effect.gen(function* () {
        const { service, commands, control } = yield* makeHarness();
        control.linger = linger;
        control.managerReachable = false;

        yield* service.install();

        expect(commands).toContain("loginctl enable-linger --no-ask-password 501");
        expect((yield* service.status).current).toBe(true);
      }),
  );

  it.effect("does not reach a running root user manager under sudo", () =>
    Effect.gen(function* () {
      const { makeService, commands, control } = yield* makeHarness();
      control.busNeedsRuntimeDir = true;
      const service = yield* makeService(undefined, "1.2.3", undefined, false, undefined, true);

      expect(yield* service.install().pipe(Effect.flip)).toMatchObject({
        _tag: "BootServicePrerequisiteError",
        problem: "user-manager-unavailable",
      });
      expect(commands).not.toContain("systemctl --user enable supaterm.service");
    }),
  );

  it.effect("does not enable lingering for root under sudo", () =>
    Effect.gen(function* () {
      const { makeService, commands, control } = yield* makeHarness();
      control.linger = undefined;
      control.managerReachable = false;
      const service = yield* makeService(undefined, "1.2.3", undefined, false, undefined, true);

      expect(yield* service.install().pipe(Effect.flip)).toMatchObject({
        _tag: "BootServicePrerequisiteError",
        problem: "user-manager-unavailable",
      });
      expect(commands.filter((command) => command.includes("enable-linger"))).toEqual([]);
    }),
  );

  // regression: #29881
  it.effect("installs into the unit directory of the user manager that lingering starts", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const shellConfigHome = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-xdg-config-" });
      const { makeService, home, control } = yield* makeHarness(
        "linux",
        undefined,
        shellConfigHome,
        "",
      );
      control.linger = "no";
      control.managerReachable = false;
      const service = yield* makeService();

      const plan = yield* service.install();

      const unitPath = path.join(home, ".config", "systemd", "user", "supaterm.service");
      expect(plan.unitPath).toBe(unitPath);
      expect(yield* service.status).toMatchObject({ current: true, unitPath });
    }),
  );

  // regression: #29881
  it.effect.each([
    { manager: "starts after three probes", upAfterPauses: 3, pauses: 3 },
    { manager: "never starts", upAfterPauses: undefined, pauses: 10 },
  ])(
    "waits a bounded time for the user manager lingering starts when it $manager",
    ({ upAfterPauses, pauses }) =>
      Effect.gen(function* () {
        const { service, fs, control } = yield* makeHarness();
        const { unitPath } = yield* service.status;
        control.linger = "no";
        control.managerReachable = false;
        control.lingerStartsManager = false;
        const clock = yield* Clock.Clock;
        const waited: number[] = [];

        const result = yield* service.install().pipe(
          Effect.provideService(Clock.Clock, {
            ...clock,
            sleep: (duration) =>
              Effect.sync(() => {
                if (waited.push(Duration.toMillis(duration)) === upAfterPauses) {
                  control.managerReachable = true;
                }
              }),
          }),
          Effect.result,
        );

        expect(waited).toEqual(Array.from({ length: pauses }, () => 500));
        if (upAfterPauses === undefined) {
          expect(result).toMatchObject({
            failure: { _tag: "BootServicePrerequisiteError", problem: "user-manager-unavailable" },
          });
          expect(yield* fs.exists(unitPath)).toBe(false);
        } else {
          expect(result._tag).toBe("Success");
          expect((yield* service.status).current).toBe(true);
        }
      }),
  );

  // regression: #29881
  it.effect("points systemd user commands at the user's runtime directory when none is set", () =>
    Effect.gen(function* () {
      const { service, invocations, makeService } = yield* makeHarness();
      yield* service.install();
      const inside = yield* makeService(undefined, "1.2.4", undefined, true);
      yield* inside.install({ allowDowngrade: true });

      const systemdCalls = invocations.filter(({ command }) =>
        ["systemctl", "busctl", "systemd-run", "loginctl"].includes(command),
      );
      expect(new Set(systemdCalls.map(({ command }) => command)).size).toBe(4);
      expect(
        systemdCalls
          .filter(({ env }) => env?.XDG_RUNTIME_DIR !== "/run/user/501")
          .map(({ command, args }) => `${command} ${args.join(" ")}`),
      ).toEqual([]);
    }),
  );

  it.effect.each([
    { command: "systemctl --user show-environment", problem: "user-manager-unavailable" },
    { command: "loginctl show-user 501 --property=Linger --value", problem: "linger-unavailable" },
  ])("reports failed prerequisite probes without installing: $command", ({ command, problem }) =>
    Effect.gen(function* () {
      const { service, fs, statePath, control } = yield* makeHarness();
      control.failCommand = command;
      expect(yield* service.install().pipe(Effect.flip)).toMatchObject({
        _tag: "BootServicePrerequisiteError",
        problem,
      });
      expect(yield* fs.exists(statePath)).toBe(false);
    }),
  );

  it.effect.each(["linux", "darwin"] as const)(
    "preserves the custom install bin directory in the installed service on %s",
    (platform) =>
      Effect.gen(function* () {
        const installBinDir = '/custom/Supaterm\t& <100%>/"quoted"\\bin';
        const { service, makeService, fs } = yield* makeHarness(
          platform,
          "",
          undefined,
          undefined,
          installBinDir,
        );
        const plan = yield* service.install();
        const unit = yield* fs.readFileString(plan.unitPath);
        expect(unit).toContain(
          platform === "linux"
            ? 'Environment=SUPATERM_INSTALL_BIN_DIR="/custom/Supaterm\t& <100%%>/\\"quoted\\"\\\\bin"'
            : '<key>SUPATERM_INSTALL_BIN_DIR</key>\n    <string>/custom/Supaterm\t&amp; &lt;100%&gt;/"quoted"\\bin</string>',
        );
        expect((yield* service.status).current).toBe(true);

        const ordinaryCli = yield* makeService(
          "",
          "1.2.3",
          undefined,
          false,
          undefined,
          false,
          null,
        );
        expect((yield* ordinaryCli.status).current).toBe(true);
        expect((yield* ordinaryCli.install()).installBinDir).toBe(installBinDir);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);

        const updatedCli = yield* makeService(
          "",
          "1.2.4",
          undefined,
          false,
          undefined,
          false,
          null,
        );
        expect((yield* updatedCli.install({ start: false })).installBinDir).toBe(installBinDir);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit.replaceAll("1.2.3", "1.2.4"));

        const replacementCli = yield* makeService(
          "",
          "1.2.4",
          undefined,
          false,
          undefined,
          false,
          "/replacement/bin",
        );
        expect((yield* replacementCli.status).current).toBe(false);
        expect((yield* replacementCli.install()).installBinDir).toBe("/replacement/bin");
        const laterCli = yield* makeService("", "1.2.4", undefined, false, undefined, false, "");
        expect((yield* laterCli.status).current).toBe(true);
        expect((yield* laterCli.install()).installBinDir).toBe("/replacement/bin");
      }),
  );

  it.effect.each([
    "unset",
    "empty",
    "relative",
    "relocated",
    "shell-only",
    "manager-only",
    "manager-unavailable",
  ] as const)("installs, discovers, restarts, and uninstalls with $XDG_CONFIG_HOME %s", (setting) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const configRoot = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-xdg-config-" });
      const xdgConfigHome = {
        unset: undefined,
        empty: "",
        relative: "relative-config",
        relocated: path.join(configRoot, "config root"),
        "shell-only": path.join(configRoot, "config root"),
        "manager-only": undefined,
        "manager-unavailable": path.join(configRoot, "config root"),
      }[setting];
      const managerXdgConfigHome =
        setting === "shell-only"
          ? ""
          : setting === "manager-only"
            ? path.join(configRoot, "config root")
            : undefined;
      const { service, makeService, home, statePath, timeouts, runtime, control } =
        yield* makeHarness("linux", undefined, xdgConfigHome, managerXdgConfigHome);
      const unitPath = path.join(
        setting === "relocated" || setting === "manager-only" || setting === "manager-unavailable"
          ? path.join(configRoot, "config root")
          : path.join(home, ".config"),
        "systemd",
        "user",
        "supaterm.service",
      );
      expect(yield* service.status).toMatchObject({ installed: false, unitPath });
      const plan = yield* service.install();
      expect(plan.unitPath).toBe(unitPath);
      if (setting === "manager-unavailable") {
        control.failCommand =
          "busctl --user --json=short get-property org.freedesktop.systemd1 /org/freedesktop/systemd1 org.freedesktop.systemd1.Manager UnitPath";
      }
      const discoveredService = yield* makeService();

      expect(plan.logPath).toBe(path.join(plan.baseDir, "userdata", "logs", "boot-service.log"));
      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect(plan.program).toEqual([runtime.entryPath, "__service-launcher"]);
      expect(yield* fs.readFileString(plan.unitPath)).not.toContain("SUPATERM_INSTALL_BIN_DIR");
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `ExecStart=${runtime.entryPath} __service-launcher`,
      );
      expect(yield* service.status).toMatchObject({
        current: true,
        installedVersion: "1.2.3",
      });
      expect(yield* discoveredService.status).toMatchObject({
        installed: true,
        current: true,
        unitPath,
      });
      expect(yield* discoveredService.restart).toBe("restarted");
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
        update: {
          id: "u",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          dbPath: "/tmp/state.sqlite",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      expect((yield* service.status).current).toBe(false);
      expect(yield* discoveredService.uninstall).toBe(true);
      expect(yield* fs.exists(unitPath)).toBe(false);
      expect((yield* discoveredService.status).installed).toBe(false);
      // The stop can block up to systemd's 90s TimeoutStopSec; the runner's
      // 60s default would cancel it mid-shutdown.
      expect(timeouts.get("systemctl --user disable --now supaterm.service")).toEqual(
        Duration.seconds(120),
      );
    }),
  );

  it.effect.each(["linux", "darwin"] as const)(
    "reports the installed version across launcher protocols on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, statePath } = yield* makeHarness(platform);
        yield* service.install();

        for (const protocol of [SERVICE_LAUNCHER_PROTOCOL - 1, SERVICE_LAUNCHER_PROTOCOL + 1]) {
          yield* fs.writeFileString(
            statePath,
            `{"protocol":${protocol},"activeVersion":"1.2.4-nightly.1","update":{"status":"unknown"}}`,
          );
          expect(yield* service.status).toMatchObject({
            current: false,
            installedVersion: "1.2.4-nightly.1",
          });
          yield* service.install({ allowDowngrade: true });
          expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
            protocol: SERVICE_LAUNCHER_PROTOCOL,
            activeVersion: "1.2.3",
          });
        }
      }),
  );

  it.effect("reports an unknown version for invalid service state", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();

      for (const stateText of [
        "{",
        '{"activeVersion":"latest"}',
        '{"activeVersion":"1.2"}',
        '{"activeVersion":123}',
      ]) {
        yield* fs.writeFileString(statePath, stateText);
        const status = yield* service.status;
        expect(status.current).toBe(false);
        expect(status.installedVersion).toBeUndefined();
      }
    }),
  );

  it.effect.each(["linux", "darwin"] as const)(
    "preserves a newer version that finishes updating during stop on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control } = yield* makeHarness(platform);
        const plan = yield* service.install();
        const unit = yield* fs.readFileString(plan.unitPath);
        control.stateAfterStop = `{"protocol":${SERVICE_LAUNCHER_PROTOCOL + 1},"activeVersion":"1.2.4"}`;
        commands.length = 0;

        const error = yield* service.install().pipe(Effect.flip);

        expect(error).toMatchObject({
          _tag: "BootServiceDowngradeRefusedError",
          installedVersion: "1.2.4",
          targetVersion: "1.2.3",
        });
        expect(yield* fs.readFileString(statePath)).toBe(control.stateAfterStop);
        expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
        expect(
          commands.filter(
            (command) =>
              command.startsWith(platform === "linux" ? "systemctl " : "launchctl ") &&
              !command.includes("show-environment"),
          ),
        ).toEqual(
          platform === "linux"
            ? [
                "systemctl --user stop supaterm.service",
                "systemctl --user reset-failed supaterm.service",
                "systemctl --user restart supaterm.service",
              ]
            : [
                "launchctl bootout --wait gui/501/com.supaterm.desktop.service",
                `launchctl bootstrap gui/501 ${plan.unitPath}`,
              ],
        );
      }),
  );

  it.effect.each(["linux", "darwin"] as const)(
    "installs again after the service was uninstalled during a pending update on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, statePath } = yield* makeHarness(platform);
        yield* service.install();
        yield* fs.writeFileString(
          statePath,
          JSON.stringify({
            protocol: SERVICE_LAUNCHER_PROTOCOL,
            activeVersion: "1.2.3",
            update: {
              id: "interrupted-update",
              fromVersion: "1.2.3",
              targetVersion: "1.2.4",
              dbPath: "/state.sqlite",
              status: "pending",
            },
          }),
        );
        expect(yield* service.uninstall).toBe(true);

        yield* service.install();

        expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
          protocol: SERVICE_LAUNCHER_PROTOCOL,
          activeVersion: "1.2.3",
        });
        expect((yield* service.status).installed).toBe(true);
      }),
  );

  it.effect("keeps an interrupted rollback for the old launcher after uninstall on linux", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, statePath } = yield* makeHarness();
      const path = yield* Path.Path;
      yield* service.install();
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
        update: {
          id: "interrupted-rollback",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          dbPath: "/state.sqlite",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      const marker = restoreMarkerPath(baseDir, "interrupted-rollback");
      yield* fs.makeDirectory(path.dirname(marker), { recursive: true });
      yield* fs.writeFileString(marker, "");
      expect(yield* service.uninstall).toBe(true);

      const error = yield* service.install().pipe(Effect.flip);

      expect(error).toMatchObject({
        _tag: "BootServiceUpdatePendingError",
        recoveryCommand: expect.stringContaining(
          "/runtime/versions/1.2.3/supaterm' __service-launcher",
        ),
      });
      expect(CliError.getUserMessage(error)).toBe(error.message);
      expect(yield* fs.readFileString(statePath)).toBe(pendingState);
    }),
  );

  it.effect("allows an explicit downgrade", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      yield* fs.writeFileString(
        statePath,
        `{"protocol":${SERVICE_LAUNCHER_PROTOCOL},"activeVersion":"1.2.4"}`,
      );

      yield* service.install({ allowDowngrade: true });

      expect(parseServiceState(yield* fs.readFileString(statePath))?.activeVersion).toBe("1.2.3");
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("repairs versions with equal SemVer precedence without an override", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      yield* fs.writeFileString(
        statePath,
        `{"protocol":${SERVICE_LAUNCHER_PROTOCOL},"activeVersion":"1.2.3+previous-build"}`,
      );

      yield* service.install();

      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect.each(["linux", "darwin"] as const)(
    "install with start=false rewrites files, preserves service.env, and marks a restart pending on %s",
    (platform) =>
      Effect.gen(function* () {
        const { service, fs, baseDir, statePath, commands, makeService } =
          yield* makeHarness(platform);
        const path = yield* Path.Path;
        const envPath = path.join(baseDir, SERVICE_ENV_FILE);
        const expectRunsVersion = Effect.fnUntraced(function* (unitPath: string, version: string) {
          if (platform === "darwin") {
            expect(
              yield* fs.readFileString(
                path.join(baseDir, "runtime", "launcher", ".install-complete"),
              ),
            ).toBe(`${version}\n`);
          } else {
            expect(yield* fs.readFileString(unitPath)).toContain(`versions/${version}/supaterm`);
          }
        });
        const envBytes = new TextEncoder().encode(
          '# user configuration\r\nSUPATERM_TOKEN="literal $HOME # token"',
        );
        yield* fs.writeFile(envPath, envBytes);
        yield* service.install();
        expect(new Uint8Array(yield* fs.readFile(envPath))).toEqual(envBytes);
        yield* service.install();
        expect(new Uint8Array(yield* fs.readFile(envPath))).toEqual(envBytes);
        commands.length = 0;

        const newer = yield* makeService(undefined, "1.2.4");
        const plan = yield* newer.install({ start: false });
        expect(new Uint8Array(yield* fs.readFile(envPath))).toEqual(envBytes);

        expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
          protocol: SERVICE_LAUNCHER_PROTOCOL,
          activeVersion: "1.2.4",
        });
        yield* expectRunsVersion(plan.unitPath, "1.2.4");
        expect(
          commands.filter(
            (command) =>
              /^(systemctl|launchctl) /.test(command) && !command.includes("show-environment"),
          ),
        ).toEqual([]);
        const status = yield* newer.status;
        expect(status.current).toBe(false);
        expect(status.problems).toContain("restart-pending");

        commands.length = 0;
        expect(yield* newer.restart).toBe("restarted");
        expect((yield* newer.status).problems).not.toContain("restart-pending");
        expect((yield* newer.status).current).toBe(true);

        const latest = yield* makeService(undefined, "1.2.5");
        yield* latest.install({ start: true });
        expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
          protocol: SERVICE_LAUNCHER_PROTOCOL,
          activeVersion: "1.2.5",
        });
        yield* expectRunsVersion(plan.unitPath, "1.2.5");
        expect((yield* latest.status).current).toBe(true);
        expect(
          yield* fs.exists(path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE)),
        ).toBe(false);
      }),
  );

  it.effect(
    "serializes a local install with another process reconciling an older unit snapshot",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, makeService, runtime } = yield* makeHarness();
        const path = yield* Path.Path;
        const plan = yield* service.install();
        const unit = yield* fs.readFileString(plan.unitPath);
        yield* fs.writeFileString(
          plan.unitPath,
          unit.replace("versions/1.2.3/supaterm", "versions/1.2.2/supaterm"),
        );
        yield* fs.writeFileString(
          statePath,
          JSON.stringify({
            protocol: SERVICE_LAUNCHER_PROTOCOL,
            activeVersion: "1.2.3",
            update: {
              id: "committed",
              fromVersion: "1.2.2",
              targetVersion: "1.2.3",
              status: "committed",
            },
          }),
        );
        const rejection = path.join(plan.baseDir, "rejected-update");
        const databasePath = path.join(plan.baseDir, "state.sqlite");
        yield* fs.writeFileString(databasePath, "database");
        yield* fs.writeFileString(
          runtime.entryPath,
          `#!${process.execPath}
import { writeFileSync } from "node:fs";
process.on("message", message => {
  if (message === "request-update") process.send({ type: "request-update", targetVersion: "1.2.5", dbPath: ${JSON.stringify(databasePath)} });
  if (message.type === "update-rejected") {
    writeFileSync(${JSON.stringify(rejection)}, message.reason);
    process.exit(0);
  }
});
`,
        );
        yield* fs.chmod(runtime.entryPath, 0o755);
        const newer = yield* makeService(undefined, "1.2.4");
        yield* makeService(undefined, "1.2.5");
        const snapshot = Promise.withResolvers<void>();
        const milestone = Promise.withResolvers<void>();
        const script = path.join(plan.baseDir, "launcher-contention.mjs");
        yield* fs.writeFileString(
          script,
          `
import fs from "node:fs/promises";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const server = Promise.withResolvers();
const originalSpawn = cp.spawn;
cp.spawn = (...args) => { const child = originalSpawn(...args); server.resolve(child); return child; };
process.on("message", async message => {
  if (message === "installed") (await server.promise).send("request-update");
});
const originalRead = fs.readFile;
fs.readFile = async (...args) => {
  const contents = await originalRead(...args);
  if (args[0] === ${JSON.stringify(plan.unitPath)}) {
    fs.readFile = originalRead;
    syncBuiltinESMExports();
    const resume = new Promise(resolve => process.once("message", resolve));
    process.send("snapshot");
    await resume;
  }
  return contents;
};
syncBuiltinESMExports();
const { Launcher, readServiceState } = await import(${JSON.stringify(import.meta.resolve("../serviceLauncher.ts"))});
const launcher = new Launcher(${JSON.stringify(plan.baseDir)}, await readServiceState(${JSON.stringify(statePath)}), {
  serviceUnit: { path: ${JSON.stringify(plan.unitPath)}, reload: async () => {} },
});
try { await launcher.run(); throw Error("unexpected completion"); }
catch (error) {
  if (!error.message.includes("Active child exited unexpectedly (0)")) throw error;
}
const { acquireServiceSelectionLock } = await import(${JSON.stringify(import.meta.resolve("./serviceSelectionLock.ts"))});
// Exit owning the real lease, as a crashed process would.
await acquireServiceSelectionLock(${JSON.stringify(plan.unitPath)});
process.disconnect();
`,
        );
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            NodeChildProcess.fork(script, [], {
              execArgv: [],
              stdio: ["ignore", "inherit", "inherit", "ipc"],
            }),
          ),
          (child) =>
            Effect.sync(() => {
              if (child.exitCode === null && child.signalCode === null) child.kill();
            }),
        );
        const exited = new Promise<void>((resolve, reject) => {
          child.once("error", reject);
          child.once("exit", (code) =>
            code === 0 ? resolve() : reject(new Error(`launcher exited ${code}`)),
          );
        });
        child.on("message", (message) => {
          if (message === "snapshot") snapshot.resolve();
        });
        yield* Effect.promise(() =>
          Promise.race([
            snapshot.promise,
            exited.then(() => {
              throw new Error("launcher exited before snapshot");
            }),
          ]),
        );
        leaseObserver.contended = (destination) => {
          if (destination === plan.unitPath + ".selection-lock") milestone.resolve();
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            leaseObserver.contended = () => {};
          }),
        );
        const installing = yield* newer
          .install({ start: false })
          .pipe(Effect.ensuring(Effect.sync(() => milestone.resolve())), Effect.forkChild);
        // Resume the launcher once the installer contends for the unit lease, or once an
        // uncoordinated installer has finished, which makes the stale snapshot win.
        yield* Effect.promise(() => milestone.promise);
        child.send("resume");
        yield* Fiber.join(installing);
        child.send("installed");
        yield* Effect.promise(() => exited);
        expect(yield* fs.readFileString(rejection)).toContain("Service selection changed");
        expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
          protocol: SERVICE_LAUNCHER_PROTOCOL,
          activeVersion: "1.2.4",
        });
        expect(yield* fs.readFileString(plan.unitPath)).toContain("versions/1.2.4/supaterm");
        expect(
          yield* fs.readFileString(
            path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE),
          ),
        ).toBe("1.2.4\n");
        // The next installer reclaims the dead owner and releases its own lease.
        yield* newer.install({ start: false });
        expect(yield* fs.exists(plan.unitPath + ".selection-lock")).toBe(false);
      }),
  );

  it.effect("install with start=false keeps the marker when a later write fails", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, makeService } = yield* makeHarness();
      const path = yield* Path.Path;
      yield* service.install();
      const newer = yield* makeService(undefined, "1.2.4");
      const unitPath = (yield* service.status).unitPath;
      yield* fs.remove(unitPath);
      yield* fs.makeDirectory(unitPath);
      yield* fs.writeFileString(path.join(unitPath, "occupied"), "");

      const error = yield* newer.install({ start: false }).pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceInstallError");
      expect(
        yield* fs.exists(path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE)),
      ).toBe(true);
    }),
  );

  it.effect("deferred install preserves a pending update until the unit is removed", () =>
    Effect.gen(function* () {
      const { service, fs, statePath } = yield* makeHarness();
      yield* service.install();
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
        update: {
          id: "u",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          dbPath: "/tmp/state.sqlite",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);

      const error = yield* service.install({ start: false }).pipe(Effect.flip);
      expect(error._tag).toBe("BootServiceUpdatePendingError");
      expect(yield* fs.readFileString(statePath)).toBe(pendingState);
      yield* fs.remove((yield* service.status).unitPath);
      yield* service.install({ start: false });
      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect((yield* service.status).installed).toBe(true);
    }),
  );

  it.effect("pauses only this home's running service for maintenance, even when it fails", () =>
    Effect.gen(function* () {
      const { service, commands, control, makeService } = yield* makeHarness();
      yield* service.install();
      const failure = yield* service
        .withStopped(Effect.failSync(() => (control.active ? "running" : "repair failed")))
        .pipe(Effect.flip);
      expect(failure).toBe("repair failed");
      expect(control.active).toBe(true);

      // A failed stop skips the operation but still starts the service again.
      control.failCommand = "systemctl --user stop supaterm.service";
      let ran = false;
      const stopFailure = yield* service
        .withStopped(
          Effect.sync(() => {
            ran = true;
          }),
        )
        .pipe(Effect.flip);
      expect(stopFailure).toMatchObject({
        _tag: "BootServiceCommandError",
        step: "stopping the installed service",
      });
      expect(ran).toBe(false);
      expect(control.active).toBe(true);
      control.failCommand = undefined;

      // An enabled unit that is not active (crash-looping in auto-restart, say)
      // is still stopped for the repair and started again afterwards.
      control.active = false;
      commands.length = 0;
      yield* service.withStopped(Effect.sync(() => commands.push("repair")));
      expect(commands).toEqual([
        "systemctl --user is-enabled supaterm.service",
        "systemctl --user is-active supaterm.service",
        "systemctl --user stop supaterm.service",
        "repair",
        "systemctl --user reset-failed supaterm.service",
        "systemctl --user restart supaterm.service",
      ]);
      expect(control.active).toBe(true);
      // A running unit the user disabled is started again but stays disabled.
      control.enabled = false;
      yield* service.withStopped(Effect.void);
      expect(control).toMatchObject({ active: true, enabled: false });
      // A unit that was neither enabled nor active stays stopped.
      control.active = false;
      control.enabled = false;
      commands.length = 0;
      yield* service.withStopped(Effect.sync(() => commands.push("repair")));
      expect(commands).toContain("systemctl --user stop supaterm.service");
      expect(commands).not.toContain("systemctl --user restart supaterm.service");
      expect(control.active).toBe(false);
      control.enabled = true;
      control.active = true;

      const fs = yield* FileSystem.FileSystem;
      const otherHome = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-doctor-other-" });
      const other = yield* makeService(undefined, "1.2.3", otherHome);
      commands.length = 0;
      expect(yield* other.withStopped(Effect.sync(() => control.active))).toBe(true);
      expect(commands).toEqual([]);
    }),
  );

  it.effect.each(["symlink", "directory"] as const)(
    "recognizes the same Linux service after installing through the %s",
    (installedThrough) =>
      Effect.gen(function* () {
        const { service, fs, home, baseDir, makeService } = yield* makeHarness();
        const path = yield* Path.Path;
        const link = path.join(home, "Supaterm Home");
        yield* fs.symlink(baseDir, link);
        const linked = yield* makeService(undefined, "1.2.3", link);
        const [installer, reader] =
          installedThrough === "symlink" ? [linked, service] : [service, linked];
        const plan = yield* installer.install();

        expect(yield* reader.status).toMatchObject({
          current: true,
          installedBaseDir: plan.baseDir,
          problems: [],
        });

        const unit = yield* fs.readFileString(plan.unitPath);
        yield* fs.writeFileString(plan.unitPath, unit.replace("Restart=always", "Restart=no"));
        expect((yield* reader.status).current).toBe(false);
      }),
  );

  it.effect("restart and install leave a service that serves another Supaterm home alone", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, commands, makeService } = yield* makeHarness();
      const plan = yield* service.install();
      const unit = yield* fs.readFileString(plan.unitPath);
      const path = yield* Path.Path;
      const otherHome = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-other-home-" });

      const other = yield* makeService(undefined, "1.2.3", path.join(otherHome, ".supaterm"));
      commands.length = 0;
      expect(yield* other.restart).toBe("skipped");
      const refused = yield* other.install().pipe(Effect.flip);
      expect(refused._tag).toBe("BootServiceOtherBaseDirError");
      // The CLI prints a user message without a stack trace.
      expect(CliError.getUserMessage(refused)).toBe(refused.message);
      expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
      expect(commands).toEqual([]);
      expect((yield* other.status).otherBaseDir).toBe(baseDir);

      const quoted = yield* makeService(
        undefined,
        "1.2.3",
        path.join(otherHome, 'Supaterm "Data"'),
      );
      commands.length = 0;
      const unloadable = yield* quoted.install().pipe(Effect.flip);
      expect(unloadable._tag).toBe("BootServiceBaseDirUnsupportedError");
      expect(CliError.getUserMessage(unloadable)).toBe(unloadable.message);
      expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
      expect(commands).toEqual([]);
    }),
  );

  it.effect("treats a symlinked Supaterm home path as the same home", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, commands, makeService } = yield* makeHarness();
      yield* service.install();
      const path = yield* Path.Path;
      const linkDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-symlink-home-" });
      const aliasDir = path.join(linkDir, "a$$b");
      yield* fs.symlink(baseDir, aliasDir);

      const alias = yield* makeService(undefined, "1.2.3", aliasDir);
      expect(yield* alias.status).toMatchObject({ current: true });
      expect((yield* alias.status).otherBaseDir).toBeUndefined();
      expect(yield* alias.restart).toBe("restarted");
      commands.length = 0;
      yield* alias.withStopped(Effect.void);
      expect(commands).toContain("systemctl --user stop supaterm.service");
      expect((yield* alias.install()).baseDir).toBe(aliasDir);
      expect(yield* service.status).toMatchObject({ current: true });
      expect((yield* service.status).otherBaseDir).toBeUndefined();
    }),
  );

  it.effect("hands the whole install to systemd without changing the running service", () =>
    Effect.gen(function* () {
      const { fs, commands, invocations, control, makeService } = yield* makeHarness();
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-handoff-" });
      const baseDir = path.join(home, "Supaterm Data 100%", "${UNSET}", "$literal");
      const outside = yield* makeService(undefined, "1.2.3", baseDir);
      const plan = yield* outside.install();
      const statePath = path.join(baseDir, "runtime", "service-state.json");
      const state = yield* fs.readFileString(statePath);
      const unit = yield* fs.readFileString(plan.unitPath);
      const inside = yield* makeService(undefined, "1.2.4", baseDir, true);
      commands.length = 0;
      invocations.length = 0;

      const result = yield* inside.install({ allowDowngrade: true });

      expect(yield* fs.readFileString(statePath)).toBe(state);
      expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
      expect(commands).not.toContain("systemctl --user stop supaterm.service");
      expect(result).toMatchObject({ handedOff: true, logPath: plan.logPath });
      const handoffs = invocations.filter(({ command }) => command === "systemd-run");
      expect(handoffs).toHaveLength(1);
      expect(handoffs[0]?.args).toEqual([
        "--user",
        "--collect",
        "--quiet",
        `--property=StandardOutput=append:${plan.logPath}`,
        `--property=StandardError=append:${plan.logPath}`,
        "--setenv=SUPATERM_BOOT_SERVICE_UNIT=",
        pinnedRuntimePaths(path, baseDir, "1.2.4", "linux").entryPath,
        "service",
        "install",
        "--base-dir",
        path.join(home, "Supaterm Data 100%", "$${UNSET}", "$$literal"),
        "--allow-downgrade",
      ]);

      const handoff = handoffs[0]!;
      control.failCommand = `${handoff.command} ${handoff.args.join(" ")}`;
      const error = yield* inside.install({ allowDowngrade: true }).pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "BootServiceCommandError", exitCode: 1 });
      expect(yield* fs.readFileString(statePath)).toBe(state);
      expect(yield* fs.readFileString(plan.unitPath)).toBe(unit);
      expect(control.active).toBe(true);
      expect(commands).not.toContain("systemctl --user stop supaterm.service");
    }),
  );

  it.effect(
    "queues an in-service restart without stopping the caller, even on handoff failure",
    () =>
      Effect.gen(function* () {
        const { service, fs, statePath, commands, control, makeService } = yield* makeHarness();
        const plan = yield* service.install();
        const state = yield* fs.readFileString(statePath);
        const marker = `${plan.baseDir}/runtime/${SERVICE_RESTART_PENDING_FILE}`;
        yield* fs.writeFileString(marker, "1.2.3\n");
        const inside = yield* makeService(undefined, "1.2.3", undefined, true);
        commands.length = 0;
        control.failCommand = "systemctl --user daemon-reload";

        const error = yield* inside.restart.pipe(Effect.flip);
        expect(error).toMatchObject({ _tag: "BootServiceCommandError", exitCode: 1 });
        expect(commands).toEqual(["systemctl --user daemon-reload"]);
        expect(control.active).toBe(true);

        control.failCommand = undefined;
        commands.length = 0;
        const outcome = yield* inside.restart;
        expect(commands).toEqual([
          "systemctl --user daemon-reload",
          `/bin/sh -c ${RESTORE_OOMD_WATCH_SCRIPT}`,
          "systemctl --user enable supaterm.service",
          "systemctl --user reset-failed supaterm.service",
          "systemctl --user restart --no-block supaterm.service",
        ]);
        expect(outcome).toBe("queued");
        expect(yield* fs.readFileString(statePath)).toBe(state);
        expect(yield* fs.readFileString(marker)).toBe("1.2.3\n");
      }),
  );

  // regression: #36319
  it.effect("starts a service whose systemd start limit tripped after repairing it", () =>
    Effect.gen(function* () {
      const { service, control, makeService } = yield* makeHarness();
      yield* service.install();
      control.active = false;
      control.startLimitHit = true;

      yield* service.install();
      expect(control.active).toBe(true);

      control.active = false;
      control.startLimitHit = true;
      const inside = yield* makeService(undefined, "1.2.3", undefined, true);
      expect(yield* inside.restart).toBe("queued");
      expect(control.active).toBe(true);
    }),
  );

  it.effect.each(["failCommand", "interruptCommand"] as const)(
    "restores the previous settings before restarting after %s",
    (failure) =>
      Effect.gen(function* () {
        const { service, commands, control } = yield* makeHarness();
        yield* service.install();
        commands.length = 0;
        control[failure] = "systemctl --user daemon-reload";

        const repair = service.install({
          beforeRecovery: Effect.sync(() => {
            commands.push("restore service.env");
          }),
        });
        if (failure === "interruptCommand")
          expect(Exit.hasInterrupts(yield* Effect.exit(repair))).toBe(true);
        else expect((yield* Effect.flip(repair))._tag).toBe("BootServiceCommandError");
        expect(
          commands.filter(
            (command) =>
              command === "restore service.env" ||
              (command.startsWith("systemctl ") && !command.includes("show-environment")),
          ),
        ).toEqual([
          "systemctl --user stop supaterm.service",
          "systemctl --user daemon-reload",
          "restore service.env",
          "systemctl --user reset-failed supaterm.service",
          "systemctl --user restart supaterm.service",
        ]);
      }),
  );

  it.effect("restarts without overwriting a pending remote update", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands } = yield* makeHarness();
      yield* service.install();
      const pendingState = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL - 1,
        activeVersion: "1.2.3",
        update: {
          id: "remote-update",
          fromVersion: "1.2.3",
          targetVersion: "1.2.4",
          status: "pending",
        },
      });
      yield* fs.writeFileString(statePath, pendingState);
      for (const allowDowngrade of [false, true]) {
        commands.length = 0;

        expect((yield* service.install({ allowDowngrade }).pipe(Effect.flip))._tag).toBe(
          "BootServiceUpdatePendingError",
        );
        expect(serviceStateHasPendingUpdate(yield* fs.readFileString(statePath))).toBe(true);
        expect(
          commands.filter(
            (command) => command.startsWith("systemctl ") && !command.includes("show-environment"),
          ),
        ).toEqual([
          "systemctl --user stop supaterm.service",
          "systemctl --user reset-failed supaterm.service",
          "systemctl --user restart supaterm.service",
        ]);
      }
    }),
  );

  it.effect("keeps macOS service logs in Library when the Supaterm home is elsewhere", () =>
    Effect.gen(function* () {
      const { makeService, fs, home } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const volume = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-external-home-" });
      const baseDir = path.join(volume, "Supaterm");
      const service = yield* makeService(undefined, "1.2.3", baseDir);

      const plan = yield* service.install();
      const logDir = path.join(home, "Library", "Logs", "Supaterm");
      const logPath = path.join(logDir, "boot-service.log");
      expect(plan.logPath).toBe(logPath);
      expect(yield* fs.exists(logDir)).toBe(true);
      const plist = yield* fs.readFileString(plan.unitPath);
      expect(plist).toContain(`<key>StandardOutPath</key>\n  <string>${logPath}</string>`);
      expect(plist).toContain(`<key>StandardErrorPath</key>\n  <string>${logPath}</string>`);
    }),
  );

  it.effect("repairs a macOS service whose logs are still in the Supaterm home", () =>
    Effect.gen(function* () {
      const { service, fs, home, baseDir } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const logPath = path.join(home, "Library", "Logs", "Supaterm", "boot-service.log");
      const plan = yield* service.install();
      const plist = yield* fs.readFileString(plan.unitPath);
      const legacyLogPath = path.join(baseDir, "userdata", "logs", "boot-service.log");
      yield* fs.writeFileString(plan.unitPath, plist.replaceAll(logPath, legacyLogPath));

      expect(yield* service.status).toMatchObject({ current: false, logPath: legacyLogPath });
      yield* service.install();
      expect(yield* fs.readFileString(plan.unitPath)).toBe(plist);
      expect(yield* service.status).toMatchObject({ current: true, logPath });
    }),
  );

  it.effect("warns only after an installed Mac service crosses the signing change", () =>
    Effect.gen(function* () {
      const { makeService, signingChanged, fs } = yield* makeHarness("darwin");
      const first = "27.1.8-nightly.20261229.471";
      const previous = "27.1.8-nightly.20261229.470";
      const current = yield* makeService(undefined, first);
      yield* current.install();
      expect(yield* signingChanged(first)).toBe(false);

      const old = yield* makeService(undefined, previous);
      const plan = yield* old.install({ allowDowngrade: true });
      yield* fs.remove(plan.unitPath);
      yield* current.install();
      expect(yield* signingChanged(previous)).toBe(false);
      expect(yield* signingChanged(first)).toBe(true);
      expect(yield* signingChanged("27.1.8")).toBe(true);
      yield* current.uninstall;
      expect(yield* signingChanged("27.1.8")).toBe(false);
    }),
  );

  it.effect("recovers a committed Mac signing change before repair replaces nightly history", () =>
    Effect.gen(function* () {
      const { makeService, signingChanged, fs, statePath } = yield* makeHarness("darwin");
      const nightly = "27.1.8-nightly.20261229.473";
      const installed = yield* makeService(undefined, nightly);
      yield* installed.install();
      const history = JSON.stringify({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: nightly,
        update: {
          id: "update",
          status: "committed",
          fromVersion: "27.1.7",
          targetVersion: nightly,
        },
      });
      yield* fs.writeFileString(statePath, history);
      const stable = yield* makeService(undefined, "27.1.8");
      yield* stable.install();
      expect(yield* signingChanged("27.1.8")).toBe(true);

      yield* stable.uninstall;
      yield* fs.writeFileString(statePath, history);
      yield* stable.install();
      expect(yield* signingChanged("27.1.8")).toBe(false);
    }),
  );

  it.effect("installs, reports current state, and uninstalls on macOS", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, statePath, commands, timeouts, control } =
        yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const launcherDir = path.join(baseDir, "runtime", "launcher");
      const plan = yield* service.install();

      expect(
        plan.unitPath.endsWith(
          path.join("Library", "LaunchAgents", "com.supaterm.desktop.service.plist"),
        ),
      ).toBe(true);
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <key>PATH</key>\n    <string>${macInstallerPath}:/usr/local/bin:/usr/sbin:/sbin</string>`,
      );
      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <string>${path.join(launcherDir, "supaterm")}</string>\n    <string>__service-launcher</string>`,
      );
      expect(yield* service.status).toMatchObject({
        current: true,
        installedVersion: "1.2.3",
        problems: [],
      });
      yield* fs.writeFileString(path.join(launcherDir, ".install-complete"), "1.2.2\n");
      expect((yield* service.status).current).toBe(false);
      yield* service.install();
      expect((yield* service.status).current).toBe(true);
      control.active = false;
      control.enabled = false;
      expect(yield* service.status).toMatchObject({
        current: false,
        problems: ["service-disabled", "service-stopped"],
      });
      expect(yield* service.uninstall).toBe(true);
      expect(yield* fs.exists(launcherDir)).toBe(false);
      expect((yield* service.status).installed).toBe(false);
      expect(commands.some((command) => command.startsWith("systemctl "))).toBe(false);
      // A bootout can block up to the plist's 90s ExitTimeOut; the runner's
      // 60s default would cancel it and let bootstrap race a loaded job.
      expect(timeouts.get("launchctl bootout --wait gui/501/com.supaterm.desktop.service")).toEqual(
        Duration.seconds(120),
      );
    }),
  );

  // regression: #17225 macOS privacy grants are keyed to the launch agent's program path
  it.effect("keeps the launch agent program at one path across version updates", () =>
    Effect.gen(function* () {
      const { service, makeService, fs } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      const program = BootService.bootServiceProgramOf(yield* fs.readFileString(plan.unitPath));
      const running = yield* fs.open(program ?? "", { flag: "r" });

      const newer = yield* makeService(undefined, "1.2.4");
      const newerEntry = path.join(plan.baseDir, "runtime", "versions", "1.2.4", "supaterm");
      yield* fs.writeFileString(newerEntry, "#!/bin/sh\n# 1.2.4\n");
      yield* newer.install();

      expect(BootService.bootServiceProgramOf(yield* fs.readFileString(plan.unitPath))).toBe(
        program,
      );
      expect(yield* fs.readFileString(program ?? "")).toBe("#!/bin/sh\n# 1.2.4\n");
      expect((yield* fs.stat(program ?? "")).mode & 0o111).toBe(0o111);
      // A running launcher keeps its own copy instead of being written into.
      const buffer = new Uint8Array(64);
      const read = yield* running.read(buffer);
      expect(new TextDecoder().decode(buffer.subarray(0, Number(read)))).toBe("#!/bin/sh\n");
      expect((yield* newer.status).current).toBe(true);
    }),
  );

  it.effect("installs, reports a stopped launcher, and uninstalls on Windows", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, control, runtime } = yield* makeHarness("win32");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      const task = decodeServiceUnit(yield* fs.readFile(plan.unitPath));

      expect(plan.unitPath).toBe(
        path.join(path.dirname(plan.baseDir), "AppData", "Local", "supaterm", "supaterm-task.xml"),
      );
      expect(BootService.bootServiceProgramOf(task)).toBe(runtime.entryPath);
      expect(BootService.bootServiceBaseDirOf(task)).toBe(plan.baseDir);
      expect(task).toContain("<UserId>PC\\theo</UserId>");
      expect(task).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
      // schtasks decodes undeclared UTF-8 with the ANSI code page; UTF-16LE with a BOM is read as is.
      expect([...(yield* fs.readFile(plan.unitPath)).subarray(0, 2)]).toEqual([0xff, 0xfe]);
      expect(parseServiceState(yield* fs.readFileString(statePath))).toEqual({
        protocol: SERVICE_LAUNCHER_PROTOCOL,
        activeVersion: "1.2.3",
      });
      expect(commands.filter((command) => command.startsWith(`${SCHTASKS} `))).toEqual([
        `${SCHTASKS} /Create /XML ${plan.unitPath} /TN supaterm-PC-theo /F`,
        `${SCHTASKS} /Run /TN supaterm-PC-theo`,
      ]);
      // No launcher holds the lock here.
      expect(yield* service.status).toMatchObject({
        installed: true,
        current: false,
        problems: ["service-stopped"],
      });

      // A task that Task Scheduler refuses to delete stays installed, so a retry finds it.
      control.failCommand = `${SCHTASKS} /Delete /TN supaterm-PC-theo /F`;
      expect((yield* service.uninstall.pipe(Effect.flip))._tag).toBe("BootServiceCommandError");
      expect((yield* service.status).installed).toBe(true);
      control.failCommand = undefined;

      commands.length = 0;
      expect(yield* service.uninstall).toBe(true);
      expect(commands).toEqual([
        `${SCHTASKS} /Change /TN supaterm-PC-theo /DISABLE`,
        `${SCHTASKS} /End /TN supaterm-PC-theo`,
        `${SCHTASKS} /Delete /TN supaterm-PC-theo /F`,
      ]);
      expect(control.task).toBeUndefined();
      expect((yield* service.status).installed).toBe(false);

      // One removed by hand leaves nothing to disable or delete.
      yield* service.install();
      delete control.task;
      expect(yield* service.uninstall).toBe(true);
    }),
  );

  it.effect("stops a Windows launcher by ending its task, and restarts one left disabled", () =>
    Effect.gen(function* () {
      const { service, commands, control, makeService } = yield* makeHarness("win32");
      const plan = yield* service.install();
      const launcher = new NodeSqlite.DatabaseSync(serviceLauncherLockPath(plan.baseDir));
      launcher.exec("BEGIN EXCLUSIVE");
      control.launcher = launcher;

      // Task Scheduler runs its own copy of the task, so a deferred restart registers the new one.
      const newer = yield* makeService(undefined, "1.2.4");
      yield* newer.install({ start: false });
      const newerRuntime = pinnedRuntimePaths(yield* Path.Path, plan.baseDir, "1.2.4", "win32");
      expect(BootService.bootServiceProgramOf(control.task?.xml ?? "")).toBe(
        newerRuntime.entryPath,
      );
      expect(control.task?.enabled).toBe(true);

      // An interrupted stop disables the task and leaves its launcher running.
      yield* service.install({ start: false, allowDowngrade: true });
      control.task = { xml: control.task?.xml ?? "", enabled: false };
      yield* newer.install({ start: false });
      expect(control.task).toMatchObject({ enabled: false });
      expect(BootService.bootServiceProgramOf(control.task.xml)).toBe(newerRuntime.entryPath);
      expect((yield* service.status).problems).toEqual(["service-disabled", "restart-pending"]);

      commands.length = 0;
      yield* service.withStopped(Effect.sync(() => commands.push("repair")));
      expect(commands.filter((command) => !command.includes("/Query"))).toEqual([
        `${SCHTASKS} /Change /TN supaterm-PC-theo /DISABLE`,
        `${SCHTASKS} /End /TN supaterm-PC-theo`,
        "repair",
        `${SCHTASKS} /Change /TN supaterm-PC-theo /ENABLE`,
        `${SCHTASKS} /Run /TN supaterm-PC-theo`,
      ]);
    }),
  );

  it.effect("restart registers a Windows task file that an older launcher saved as UTF-8", () =>
    Effect.gen(function* () {
      const { service, fs, control } = yield* makeHarness("win32");
      const { unitPath } = yield* service.install();
      const unit = decodeServiceUnit(yield* fs.readFile(unitPath));
      yield* fs.writeFileString(unitPath, unit.replaceAll("PC\\theo", "CÔTE\\theo"));

      expect(yield* service.restart).toBe("restarted");

      expect(control.task?.xml).toContain("<UserId>CÔTE\\theo</UserId>");
    }),
  );

  // regression: #70094
  it.effect("restarts a Windows task registered with an accented letter in another case", () =>
    Effect.gen(function* () {
      const { control, makeService } = yield* makeHarness("win32");
      control.userDomain = "CÔTE";
      const service = yield* makeService();
      yield* service.install();
      control.registeredTaskName = "supaterm-côte-theo";

      const exit = yield* service.restart.pipe(Effect.exit);

      expect(exit).toMatchObject({ _tag: "Success", value: "restarted" });
      expect(control.task).toMatchObject({ enabled: true });
    }),
  );

  it.effect("install stops a Windows launcher whose task was deleted while it ran", () =>
    Effect.gen(function* () {
      const { service, control, commands } = yield* makeHarness("win32");
      const plan = yield* service.install();
      const launcher = new NodeSqlite.DatabaseSync(serviceLauncherLockPath(plan.baseDir));
      launcher.exec("BEGIN EXCLUSIVE");
      control.launcher = launcher;
      // As Win32_Process reports them: conhost quotes only the launcher arguments that need it.
      const host = (baseDir: string) =>
        `C:\\Windows\\System32\\conhost.exe --headless "C:\\supaterm\\supaterm.exe" "__service-launcher" "--base-dir" "${baseDir}" "--log-file" "C:\\supaterm\\x.log"`;
      const launcherOf = (baseDir: string) =>
        `C:\\supaterm\\supaterm.exe __service-launcher --base-dir ${baseDir} --log-file C:\\supaterm\\x.log`;
      control.processes = [
        {
          ProcessId: 4242,
          ParentProcessId: 8,
          Name: "conhost.exe",
          CommandLine: host(plan.baseDir),
        },
        {
          ProcessId: 4243,
          ParentProcessId: 4242,
          Name: "supaterm.exe",
          CommandLine: launcherOf(plan.baseDir),
        },
        // Another home's launcher keeps running.
        {
          ProcessId: 5252,
          ParentProcessId: 8,
          Name: "conhost.exe",
          CommandLine: host(`${plan.baseDir}2`),
        },
        {
          ProcessId: 5253,
          ParentProcessId: 5252,
          Name: "supaterm.exe",
          CommandLine: launcherOf(`${plan.baseDir}2`),
        },
      ];
      delete control.task;

      const exit = yield* service.install().pipe(Effect.exit);
      if (launcher.isOpen) launcher.close();

      expect(exit).toMatchObject({ _tag: "Success" });
      expect(commands.filter((command) => command.startsWith(TASKKILL))).toEqual([
        `${TASKKILL} /PID 4242 /F`,
      ]);
    }),
  );

  it.effect("install replaces a Windows task that Task Scheduler cannot load", () =>
    Effect.gen(function* () {
      const { service, control } = yield* makeHarness("win32");
      yield* service.install();
      delete control.task;
      control.taskUnloadable = true;

      const exit = yield* service.install().pipe(Effect.exit);

      expect(exit).toMatchObject({ _tag: "Success" });
      expect(control.task).toMatchObject({ enabled: true });
    }),
  );

  it.effect("repair starts again a Windows launcher whose task was deleted while it ran", () =>
    Effect.gen(function* () {
      const { service, control, commands } = yield* makeHarness("win32");
      const plan = yield* service.install();
      const launcher = new NodeSqlite.DatabaseSync(serviceLauncherLockPath(plan.baseDir));
      launcher.exec("BEGIN EXCLUSIVE");
      control.launcher = launcher;
      control.processes = [
        {
          ProcessId: 4242,
          ParentProcessId: 8,
          Name: "conhost.exe",
          CommandLine: `C:\\Windows\\System32\\conhost.exe --headless "C:\\supaterm\\supaterm.exe" "__service-launcher" "--base-dir" "${plan.baseDir}"`,
        },
        { ProcessId: 4243, ParentProcessId: 4242, Name: "supaterm.exe", CommandLine: null },
      ];
      delete control.task;
      commands.length = 0;

      const repaired = yield* service.withStopped(Effect.succeed("repaired")).pipe(Effect.exit);
      if (launcher.isOpen) launcher.close();

      expect(repaired).toMatchObject({ _tag: "Success", value: "repaired" });
      expect(commands).toContain(`${TASKKILL} /PID 4242 /F`);
      expect(control.task).toMatchObject({ enabled: true });
      expect(commands.at(-1)).toBe(`${SCHTASKS} /Run /TN supaterm-PC-theo`);
    }),
  );

  it.effect("hands an in-service install and restart to Task Scheduler on Windows", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, makeService } = yield* makeHarness("win32");
      const plan = yield* service.install();
      const inside = yield* makeService(undefined, "1.2.4", undefined, true);
      const handoff = [
        `${SCHTASKS} /Create /XML ${plan.unitPath} /TN supaterm-PC-theo /F`,
        `${SCHTASKS} /End /TN supaterm-PC-theo`,
        `${SCHTASKS} /Run /TN supaterm-PC-theo`,
      ];
      commands.length = 0;

      expect(yield* inside.install()).toMatchObject({ handedOff: true, logPath: plan.logPath });
      expect(commands.filter((command) => command.startsWith(`${SCHTASKS} `))).toEqual(handoff);
      expect(parseServiceState(yield* fs.readFileString(statePath))?.activeVersion).toBe("1.2.4");
      expect(
        yield* fs.readFileString(`${plan.baseDir}/runtime/${SERVICE_RESTART_PENDING_FILE}`),
      ).toBe("1.2.4\n");

      commands.length = 0;
      expect(yield* inside.restart).toBe("queued");
      expect(commands).toEqual(handoff);
    }),
  );

  // regression: #8173 keep provider CLIs available in the macOS service
  it.effect("reconstructs a launch agent search path when the installer has no PATH", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness("darwin", "");
      const plan = yield* service.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        "    <key>PATH</key>\n    <string>/usr/bin:/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin</string>",
      );
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("adds missing provider directories to a minimal installer PATH", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness("darwin", "/usr/bin:/bin");
      const plan = yield* service.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        "    <key>PATH</key>\n    <string>/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin</string>",
      );
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("hands an in-service install and restart to launchd on macOS", () =>
    Effect.gen(function* () {
      const { service, fs, baseDir, statePath, commands, invocations, control, makeService } =
        yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      const state = yield* fs.readFileString(statePath);
      const inside = yield* makeService(undefined, "1.2.4", undefined, true);
      const target = `gui/501/${BootService.BOOT_SERVICE_LAUNCHD_LABEL}`;
      const bootout = `launchctl bootout --wait ${target}`;
      const readHandoff = Effect.gen(function* () {
        expect(commands).not.toContain(bootout);
        const plistPath = invocations.findLast(({ args }) => args[0] === "bootstrap")!.args[2]!;
        expect(plistPath).not.toBe(plan.unitPath);
        const plist = yield* fs.readFileString(plistPath);
        return Array.from(plist.matchAll(/<string>([^<]*)<\/string>/g), (match) => match[1]);
      });

      commands.length = 0;
      expect(yield* inside.install({ allowDowngrade: true })).toMatchObject({
        handedOff: true,
        logPath: plan.logPath,
      });
      expect(yield* fs.readFileString(statePath)).toBe(state);
      expect((yield* readHandoff).join(" ")).toContain(
        `${pinnedRuntimePaths(path, baseDir, "1.2.4", "darwin").entryPath} service install --base-dir ${baseDir} --allow-downgrade`,
      );

      // A probe that fails without saying "not loaded" must not stop the job from inside it.
      control.failCommand = `launchctl print ${target}`;
      commands.length = 0;
      expect(yield* inside.restart).toBe("queued");
      expect((yield* readHandoff).join(" ")).toContain(`${target} gui/501 ${plan.unitPath}`);
      control.failCommand = undefined;

      // A shell that outlived the service still carries its marker; nothing is left to protect.
      control.active = false;
      commands.length = 0;
      expect(yield* inside.restart).toBe("restarted");
      expect(commands).toContain(bootout);
      expect(control.active).toBe(true);
    }),
  );

  it.effect("keeps an installed launch agent current when the process PATH changes", () =>
    Effect.gen(function* () {
      const { service, makeService } = yield* makeHarness("darwin");
      yield* service.install();

      const restartedService = yield* makeService("/usr/local/bin:/usr/bin:/bin");
      expect((yield* restartedService.status).current).toBe(true);
    }),
  );

  // regression: #17532
  it.effect("puts the runtime an update installs on the launch agent PATH", () =>
    Effect.gen(function* () {
      const { makeService, fs, baseDir, runtime } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const previous = runtime.versionDir;
      const installed = pinnedRuntimePaths(path, baseDir, "1.2.4", "darwin").versionDir;
      // The 1.2.3 CLI, or the 1.2.3 service's own PATH, installs 1.2.4.
      const updated = yield* makeService(
        `/usr/bin:${previous}:/bin`,
        "1.2.4",
        undefined,
        false,
        runtime.entryPath,
      );
      const plan = yield* updated.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <key>PATH</key>\n    <string>/usr/bin:${installed}:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin</string>`,
      );
    }),
  );

  it.effect("puts the runtime an update installs on PATH through a symlinked Supaterm home", () =>
    Effect.gen(function* () {
      const { makeService, fs, home, baseDir, runtime } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const linkedBaseDir = path.join(home, "supaterm-link");
      yield* fs.symlink(baseDir, linkedBaseDir);
      const installed = pinnedRuntimePaths(path, linkedBaseDir, "1.2.4", "darwin").versionDir;
      // The update runs through the link while PATH still names 1.2.3 by its physical path.
      const updated = yield* makeService(
        `/usr/bin:${runtime.versionDir}:/bin`,
        "1.2.4",
        linkedBaseDir,
        false,
        pinnedRuntimePaths(path, linkedBaseDir, "1.2.3", "darwin").entryPath,
      );
      const plan = yield* updated.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <key>PATH</key>\n    <string>/usr/bin:${installed}:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin</string>`,
      );
    }),
  );

  it.effect("puts the custom home's runtime on PATH when the npm launcher installs it", () =>
    Effect.gen(function* () {
      const { makeService, fs, home, runtime } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const serviceBaseDir = path.join(home, "service-home");
      const installed = pinnedRuntimePaths(path, serviceBaseDir, "1.2.4", "darwin").versionDir;
      // npx runs the default home's pinned runtime, whatever base directory it installs for.
      const updated = yield* makeService(
        "/usr/bin:/bin",
        "1.2.4",
        serviceBaseDir,
        false,
        runtime.entryPath,
      );
      const plan = yield* updated.install();

      expect(yield* fs.readFileString(plan.unitPath)).toContain(
        `    <key>PATH</key>\n    <string>/usr/bin:/bin:${installed}:/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin</string>`,
      );
    }),
  );

  it.effect("drops PATH directories that cannot be represented in a launch agent plist", () =>
    Effect.gen(function* () {
      const { service, fs } = yield* makeHarness(
        "darwin",
        "/opt/homebrew/bin:/Users/theo/\u0001invalid:/usr/bin",
      );
      const plan = yield* service.install();
      const plist = yield* fs.readFileString(plan.unitPath);

      expect(plist).toContain(
        "    <key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin</string>",
      );
      expect(plist).not.toContain("\u0001");
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("ignores a bootout for an agent that is not loaded", () =>
    Effect.gen(function* () {
      const { service, control } = yield* makeHarness("darwin");
      yield* service.install();
      control.failCommand = "launchctl bootout --wait gui/501/com.supaterm.desktop.service";

      yield* service.install();
      expect((yield* service.status).current).toBe(true);
    }),
  );

  it.effect("keeps failed launch agent installs pending until activation succeeds", () =>
    Effect.gen(function* () {
      const { service, fs, statePath, commands, control } = yield* makeHarness("darwin");
      const path = yield* Path.Path;
      const plan = yield* service.install();
      const markerPath = path.join(path.dirname(statePath), SERVICE_RESTART_PENDING_FILE);
      const bootstrap = `launchctl bootstrap gui/501 ${plan.unitPath}`;
      control.failCommand = bootstrap;

      expect((yield* service.install().pipe(Effect.flip))._tag).toBe("BootServiceCommandError");
      expect(yield* service.status).toMatchObject({
        current: false,
        problems: ["service-stopped", "restart-pending"],
      });
      expect(yield* fs.readFileString(markerPath)).toBe("1.2.3\n");

      control.failCommand = undefined;
      commands.length = 0;
      yield* service.install();

      expect(commands).toContain(bootstrap);
      expect(yield* fs.exists(markerPath)).toBe(false);
      expect((yield* service.status).current).toBe(true);
    }),
  );
});
