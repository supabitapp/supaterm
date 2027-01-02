// oxlint-disable-next-line effecttsgo/node-builtin-import -- runs the installed launcher like a terminal would.
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { beforeEach, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { WindowsPathRegistry, type WindowsPathReader } from "@supaterm/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Random from "effect/Random";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import * as DesktopCliCommand from "./DesktopCliCommand.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const environmentFor = (
  path: Path.Path,
  input: { home: string; baseDir: string; platform?: NodeJS.Platform; isPackaged?: boolean },
) =>
  DesktopEnvironment.DesktopEnvironment.of({
    path,
    platform: input.platform ?? "linux",
    isPackaged: input.isPackaged ?? true,
    homeDirectory: input.home,
    baseDir: input.baseDir,
    stateDir: path.join(input.baseDir, "userdata"),
    serverRoot: "/opt/Supaterm/resources/app.asar",
    appImagePath: Option.none(),
  } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);

const commandIn = (
  input: {
    home: string;
    baseDir?: string;
    platform?: NodeJS.Platform;
    isPackaged?: boolean;
    env?: NodeJS.ProcessEnv;
    /** Turns WSL-only mode on for this distro. */
    wslOnly?: string;
    recheckWslAvailability?: () => boolean;
    localEnvironmentEnabled?: boolean;
  },
  spawner?: ChildProcessSpawner.ChildProcessSpawner["Service"],
  userPathStore?: DesktopCliCommand.WindowsUserPathStoreService,
  windowsPathReader?: WindowsPathReader,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const baseDir = input.baseDir ?? path.join(input.home, ".supaterm");
    yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
    const make = DesktopCliCommand.make.pipe(
      Effect.provideService(
        DesktopEnvironment.DesktopEnvironment,
        environmentFor(path, { ...input, baseDir }),
      ),
      Effect.provideService(HostProcess.Environment, input.env ?? shellEnv),
      Effect.provideService(DesktopCliCommand.WindowsUserPathStore, userPathStore),
      Effect.provideService(WindowsPathRegistry, windowsPathReader),
      Effect.provide(
        Layer.mergeAll(
          DesktopAppSettings.layerTest({
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            ...(input.wslOnly === undefined
              ? {}
              : { wslOnly: true, wslBackendEnabled: true, wslDistro: input.wslOnly }),
            localEnvironmentEnabled: input.localEnvironmentEnabled ?? true,
          }),
          DesktopWslEnvironment.layerTest({
            isAvailable: true,
            ...(input.recheckWslAvailability === undefined
              ? {}
              : { recheckAvailability: input.recheckWslAvailability }),
          }),
        ),
      ),
    );
    return yield* spawner
      ? make.pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
      : make;
  });

/** `inherited` stands in for the app's own environment, which `extendEnv` passes on. */
const fakePowerShell = (initial: string, inherited: Record<string, string> = {}) => {
  const registry = {
    path: initial,
    failReads: false,
    failAfterWrite: false,
    failWrites: false,
    writes: 0,
    commands: [] as Array<string>,
  };
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      const { options, command: executable } = command as unknown as {
        readonly command: string;
        readonly options: { readonly env?: Record<string, string>; readonly extendEnv?: boolean };
      };
      registry.commands.push(executable);
      const env = { ...(options.extendEnv ? inherited : {}), ...options.env };
      let exitCode = 0;
      let stdout = "";
      if (env.SUPATERM_SET === "1" && registry.failWrites) {
        exitCode = 1;
        registry.failReads = true;
      } else if (env.SUPATERM_SET === "1") {
        registry.path = env.SUPATERM_PATH ?? "";
        registry.writes += 1;
        if (registry.failAfterWrite) exitCode = 1;
      } else if (registry.failReads) {
        exitCode = 1;
      } else {
        stdout = Buffer.from(registry.path, "utf8").toString("base64");
      }
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
        exitStatus: Effect.succeed({
          _tag: "Exited",
          code: ChildProcessSpawner.ExitCode(exitCode),
        }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.make(new TextEncoder().encode(stdout)),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { registry, spawner };
};

let shellEnv: NodeJS.ProcessEnv = {};
beforeEach(() => {
  shellEnv = { PATH: "", SHELL: "/bin/zsh" };
});

const hasPosixShell = NodeChildProcess.spawnSync("sh", ["-c", "true"]).status === 0;

it.layer(NodeServices.layer)("DesktopCliCommand", (it) => {
  it.effect("preserves unreadable launchers and dangling links", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const environment = environmentFor(path, { home, baseDir: path.join(home, ".supaterm") });
      const launcher = DesktopCliShim.launcherPath(environment);
      const install = DesktopCliShim.install.pipe(
        Effect.provideService(DesktopEnvironment.DesktopEnvironment, environment),
      );
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, "custom");
      const denied = PlatformError.systemError({
        _tag: "PermissionDenied",
        module: "FileSystem",
        method: "readFileString",
      });
      const installed = yield* install.pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: () => Effect.fail(denied),
        }),
      );
      expect(Option.isNone(installed)).toBe(true);
      expect(yield* fs.readFileString(launcher)).toBe("custom");

      yield* fs.remove(launcher);
      const missing = path.join(home, "missing");
      yield* fs.symlink(missing, launcher);
      expect(Option.isNone(yield* install)).toBe(true);
      expect(yield* fs.readLink(launcher)).toBe(missing);
    }),
  );

  it.effect("refreshes the launcher concurrently without losing an installation", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const environment = environmentFor(path, { home, baseDir: path.join(home, ".supaterm") });
      const launcher = DesktopCliShim.launcherPath(environment);
      const writes = yield* Ref.make(0);
      const written = yield* Deferred.make<void>();
      const installations = yield* Effect.all([DesktopCliShim.install, DesktopCliShim.install], {
        concurrency: 2,
      }).pipe(
        Effect.provideService(DesktopEnvironment.DesktopEnvironment, environment),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          writeFileString: (target, content, options) =>
            fs.writeFileString(target, content, options).pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  if ((yield* Ref.updateAndGet(writes, (count) => count + 1)) === 2) {
                    yield* Deferred.succeed(written, undefined);
                  }
                  yield* Deferred.await(written);
                }),
              ),
            ),
        }),
      );

      expect(installations.map(Option.getOrNull)).toEqual([launcher, launcher]);
      expect(yield* fs.readFileString(launcher)).toContain(DesktopCliShim.MARKER);
      expect((yield* fs.stat(launcher)).mode & 0o777).toBe(0o755);
      expect(yield* fs.readDirectory(path.dirname(launcher))).toEqual(["supaterm"]);
    }),
  );

  it.effect.each(["linux", "win32"] as const)(
    "automatically installs on %s and remembers removal across restarts",
    (platform) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const { registry, spawner } = fakePowerShell("C:\\Tools");
        if (platform === "linux") shellEnv.PATH = path.join(home, ".local", "bin");
        const command = yield* commandIn({ home, platform }, spawner);

        yield* command.installAutomatically;
        const installed = yield* command.state;
        expect(installed.installedPath).not.toBeNull();
        expect(installed.onPath).toBe(true);
        if (platform === "linux") {
          expect(yield* fs.readLink(installed.installedPath!)).toBe(
            path.join(home, ".supaterm", "bin", "supaterm"),
          );
        } else {
          expect(registry.path).toBe(`C:\\Tools;${path.dirname(installed.installedPath!)}`);
        }
        yield* command.installAutomatically;
        expect(yield* command.state).toEqual(installed);
        if (platform === "win32") expect(registry.writes).toBe(1);

        yield* command.uninstall;
        const restarted = yield* commandIn({ home, platform }, spawner);
        yield* restarted.installAutomatically;
        expect((yield* restarted.state).installedPath).toBeNull();
        if (platform === "win32") expect(registry.path).toBe("C:\\Tools");

        yield* restarted.install;
        const enabledAgain = yield* commandIn({ home, platform }, spawner);
        yield* enabledAgain.installAutomatically;
        expect(yield* enabledAgain.state).toEqual(installed);
      }),
  );

  it.effect.each(["linux", "win32"] as const)(
    "preserves an existing command on %s during automatic installation",
    (platform) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const directory = path.join(home, "other-cli");
        const theirs = path.join(directory, platform === "win32" ? "supaterm.cmd" : "supaterm");
        yield* fs.makeDirectory(directory);
        yield* fs.writeFileString(theirs, "existing supaterm\n", { mode: 0o755 });
        shellEnv.PATH = directory;
        const { registry, spawner } = fakePowerShell(directory);
        const command = yield* commandIn({ home, platform }, spawner, undefined, async () => [
          { value: registry.path, expand: false },
        ]);

        yield* command.installAutomatically;
        expect((yield* command.state).installedPath).toBeNull();
        expect((yield* command.state).shadowedBy?.toLowerCase()).toBe(theirs.toLowerCase());
        expect(yield* fs.readFileString(theirs)).toBe("existing supaterm\n");
        expect(yield* fs.exists(path.join(home, ".supaterm", "bin"))).toBe(false);
        expect(registry).toMatchObject({ path: directory, writes: 0 });
      }),
  );

  it.effect("continues startup when its launcher cannot be installed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const launcher = path.join(home, ".supaterm", "bin", "supaterm");
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, "user-owned launcher\n");
      const command = yield* commandIn({ home });

      yield* command.installAutomatically;
      expect((yield* command.state).installedPath).toBeNull();
      expect(yield* fs.readFileString(launcher)).toBe("user-owned launcher\n");
    }),
  );

  it.effect("links the launcher onto PATH and removes only that link", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home });
      const link = path.join(home, ".local", "bin", "supaterm");

      expect(yield* command.state).toEqual({
        supported: true,
        installedPath: null,
        onPath: false,
        launcherPath: null,
      });
      const installed = yield* command.install;
      expect(installed.installedPath).toBe(link);
      expect(installed.launcherPath).toBe(path.join(home, ".supaterm", "bin", "supaterm"));
      expect(installed.pathSetup).toEqual({ file: "~/.zshrc", added: false });
      expect(yield* fs.readLink(link)).toBe(path.join(home, ".supaterm", "bin", "supaterm"));
      expect((yield* command.install).installedPath).toBe(link);

      // Add to PATH appends one line, once, and keeps a final line with no newline intact.
      const zshrc = path.join(home, ".zshrc");
      yield* fs.writeFileString(zshrc, "# mine");
      // A folder already on PATH needs nothing.
      shellEnv.PATH = path.join(home, ".local", "bin");
      yield* command.addToPath;
      expect(yield* fs.readFileString(zshrc)).toBe("# mine");
      shellEnv.PATH = "";
      yield* Effect.all([command.addToPath, command.addToPath], { concurrency: "unbounded" });
      expect((yield* command.addToPath).pathSetup).toEqual({ file: "~/.zshrc", added: true });
      expect(yield* fs.readFileString(zshrc)).toBe(
        '# mine\n# Added by Supaterm\nexport PATH="$PATH:$HOME/.local/bin"\n',
      );

      expect((yield* command.uninstall).installedPath).toBeNull();
      expect(yield* fs.exists(link)).toBe(false);

      expect(yield* fs.exists(path.join(home, ".supaterm", "bin", "supaterm"))).toBe(true);
    }),
  );

  it.effect("finds and removes only the current Supaterm home's links", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const localBin = path.join(home, ".local", "bin");
      const bin = path.join(home, "bin");
      const env = { PATH: `${bin}:${localBin}` };
      const firstHome = path.join(home, "first");
      const first = yield* commandIn({ home, baseDir: firstHome, env });
      const second = yield* commandIn({ home, env });

      yield* first.install;
      // While the first home is offline its dangling link still occupies ~/.local/bin/supaterm.
      yield* fs.rename(firstHome, `${firstHome}.offline`);
      const installed = yield* second.install;
      yield* fs.rename(`${firstHome}.offline`, firstHome);

      const link = path.join(bin, "supaterm");
      expect(yield* second.state).toMatchObject({ installedPath: link, onPath: true });
      env.PATH = `${localBin}:${bin}`;
      expect(yield* second.state).toMatchObject({
        installedPath: link,
        shadowedBy: path.join(localBin, "supaterm"),
      });
      yield* first.uninstall;
      expect(yield* fs.exists(path.join(localBin, "supaterm"))).toBe(false);
      expect(yield* fs.readLink(link)).toBe(installed.launcherPath);
      expect(yield* second.state).toMatchObject({ installedPath: link, onPath: true });

      // Explicit Install can still take over the remaining link in place.
      expect((yield* first.install).installedPath).toBe(link);
      expect(yield* fs.readLink(link)).toBe(path.join(firstHome, "bin", "supaterm"));
    }),
  );

  it.effect("never replaces or removes a supaterm it did not create", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home });
      const theirs = path.join(home, ".local", "bin", "supaterm");
      yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
      yield* fs.writeFileString(theirs, "npm's supaterm\n");

      yield* fs.makeDirectory(path.join(home, "bin"), { recursive: true });
      yield* fs.symlink(path.join(home, "gone"), path.join(home, "bin", "supaterm"));

      const error = yield* Effect.flip(command.install);
      expect(error.message).toContain("Another supaterm command is already in");
      yield* command.uninstall;
      expect(yield* fs.readFileString(theirs)).toBe("npm's supaterm\n");
      expect(yield* fs.readLink(path.join(home, "bin", "supaterm"))).toBe(path.join(home, "gone"));

      // Installing automatically beside someone else's supaterm (even off PATH or a dangling link)
      // adds no second supaterm in ~/bin.
      for (const dangling of [false, true]) {
        const besideHome = yield* fs.makeTempDirectoryScoped();
        const other = path.join(besideHome, ".local", "bin", "supaterm");
        yield* fs.makeDirectory(path.dirname(other), { recursive: true });
        yield* dangling
          ? fs.symlink(path.join(besideHome, "gone"), other)
          : fs.writeFileString(other, "npm's supaterm\n");
        yield* (yield* commandIn({ home: besideHome })).installAutomatically;
        expect(yield* fs.exists(path.join(besideHome, "bin", "supaterm"))).toBe(false);
      }

      const launcher = path.join(home, ".supaterm", "bin", "supaterm");
      yield* fs.writeFileString(launcher, "npm's supaterm\n");
      shellEnv.PATH = path.dirname(launcher);
      expect(yield* command.state).toMatchObject({ onPath: false, shadowedBy: launcher });
      expect((yield* Effect.flip(command.install)).message).toContain("Could not set up");
      yield* command.uninstall;
      expect(yield* fs.readFileString(launcher)).toBe("npm's supaterm\n");
    }),
  );

  it.effect("warns about another supaterm first on Windows PATH without installing behind it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const other = path.join(home, "other-cli");
      const foreign = path.join(other, "supaterm.cmd");
      yield* fs.makeDirectory(other);
      yield* fs.writeFileString(foreign, "@echo off\r\necho other supaterm\r\n");
      const env = { PATH: other, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
      const { registry, spawner } = fakePowerShell(other);
      const command = yield* commandIn(
        { home, platform: "win32", env },
        spawner,
        undefined,
        async () => [{ value: registry.path, expand: false }],
      );

      expect(yield* command.state).toMatchObject({
        installedPath: null,
        onPath: false,
        shadowedBy: foreign,
      });
      expect((yield* Effect.flip(command.install)).message).toContain(foreign);
      expect(registry).toMatchObject({ path: other, writes: 0 });
      expect(yield* fs.readFileString(foreign)).toContain("other supaterm");

      // Shell discovery can put a folder on the desktop's PATH that no new terminal has, so when the
      // native read fails that PATH blocks nothing.
      const offPath = fakePowerShell("");
      const unread = yield* commandIn(
        { home, platform: "win32", env },
        offPath.spawner,
        undefined,
        () => Promise.reject(new Error("Access denied")),
      );
      expect((yield* unread.state).shadowedBy).toBeUndefined();
      expect(yield* unread.install).toMatchObject({ onPath: true });
      expect(offPath.registry.path).toBe(path.join(home, ".supaterm", "bin"));
      const installed = yield* unread.state;
      expect(installed).toMatchObject({ onPath: true });
      expect(installed.shadowedBy).toBeUndefined();
    }),
  );

  it.effect("reports a shadowed Windows launcher but removes only its own PATH entry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const other = path.join(home, "other-cli");
      const foreign = path.join(other, "supaterm.cmd");
      const env = { PATH: "", PATHEXT: ".COM;.EXE;.BAT;.CMD" };
      const { registry, spawner } = fakePowerShell("");
      let machinePath = "";
      const readWindowsPath: WindowsPathReader = async () => [
        { value: machinePath, expand: false },
        { value: registry.path, expand: false },
      ];
      const command = yield* commandIn(
        { home, platform: "win32", env },
        spawner,
        undefined,
        readWindowsPath,
      );
      const installed = yield* command.install;
      const launcher = installed.installedPath!;
      expect(installed.onPath).toBe(true);
      expect(launcher).toBe(path.join(home, ".supaterm", "bin", "supaterm.cmd"));
      const launcherDir = path.dirname(launcher);
      yield* fs.makeDirectory(other);
      yield* fs.writeFileString(foreign, "@echo off\r\necho other supaterm\r\n");
      // The desktop still holds its old PATH, but new terminals see the other CLI on machine PATH.
      env.PATH = launcherDir;
      machinePath = other;
      expect(yield* command.state).toMatchObject({
        installedPath: launcher,
        onPath: false,
        shadowedBy: foreign,
      });
      machinePath = "";
      registry.path = `${launcherDir};${other}`;
      expect(yield* command.state).toMatchObject({ installedPath: launcher, onPath: true });
      expect((yield* command.state).shadowedBy).toBeUndefined();
      machinePath = other;
      expect(yield* command.state).toMatchObject({ onPath: false, shadowedBy: foreign });
      yield* command.uninstall;
      expect(registry.path).toBe(other);
      expect(yield* fs.readFileString(foreign)).toContain("other supaterm");
    }),
  );

  it.effect("leaves the Windows PATH alone when it cannot be read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const userPath = "C:\\Users\\Me\\npm;%USERPROFILE%\\tools";
      const { registry, spawner } = fakePowerShell(userPath);
      shellEnv.SystemRoot = "C:\\Windows";
      const command = yield* commandIn({ home, platform: "win32" }, spawner);

      registry.failReads = true;
      yield* command.installAutomatically;
      const error = yield* Effect.flip(command.install);
      expect(error.message).toContain("left unchanged");
      expect(registry).toMatchObject({ path: userPath, writes: 0 });
      expect(new Set(registry.commands)).toEqual(
        new Set(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"]),
      );

      registry.failReads = false;
      const launcherDir = DesktopCliShim.launcherPath(
        environmentFor(path, { home, baseDir: `${home}/.supaterm`, platform: "win32" }),
      ).replace(/[\\/]supaterm\.cmd$/, "");
      yield* command.install;
      expect(registry.path).toBe(`${userPath};${launcherDir}`);
      yield* command.uninstall;
      expect(registry.path).toBe(userPath);

      // A `;` in the folder would split it into two PATH entries, so nothing is written.
      const split = fakePowerShell(userPath);
      const semicolon = yield* commandIn(
        { home, baseDir: path.join(home, "Supaterm;Home"), platform: "win32" },
        split.spawner,
      );
      expect((yield* Effect.flip(semicolon.install)).message).toContain('has a ";"');
      expect(split.registry).toMatchObject({ path: userPath, writes: 0 });

      // An inherited SUPATERM_SET=1 never turns a read into a write of the whole PATH.
      const inherited = fakePowerShell(userPath, {
        SUPATERM_SET: "1",
        SUPATERM_PATH: "C:\\other",
      });
      const reader = yield* commandIn({ home, platform: "win32" }, inherited.spawner);
      yield* reader.install;
      expect(inherited.registry).toMatchObject({ path: `${userPath};${launcherDir}`, writes: 1 });
    }),
  );

  it.effect("preserves a user-added duplicate after removing its Windows PATH entry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const userPath = "C:\\Tools";
      const { registry, spawner } = fakePowerShell(userPath);
      const command = yield* commandIn({ home, platform: "win32" }, spawner);
      yield* command.install;
      const installedPath = registry.path;
      const binDirectory = installedPath.slice(userPath.length + 1);
      registry.path = `${installedPath};${binDirectory}`;
      yield* command.uninstall;
      expect(registry.path).toBe(installedPath);
      yield* command.uninstall;
      expect(registry.path).toBe(installedPath);
    }),
  );

  it.effect("offers nothing for a development build", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({
        home,
        isPackaged: false,
      });
      yield* command.installAutomatically;
      expect((yield* command.state).supported).toBe(false);
      expect(yield* fs.exists(path.join(home, ".supaterm", "bin"))).toBe(false);
    }),
  );

  it.effect("uses the native user PATH store and falls back to PowerShell when it fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const launcherDir = DesktopCliShim.launcherPath(
        environmentFor(path, { home, baseDir: `${home}/.supaterm`, platform: "win32" }),
      ).replace(/[\\/]supaterm\.cmd$/, "");
      const native = { path: "C:\\Tools", fail: false };
      const store: DesktopCliCommand.WindowsUserPathStoreService = {
        read: async () => {
          if (native.fail) throw new Error("native read failed");
          return native.path;
        },
        write: async (value) => {
          if (native.fail) throw new Error("native write failed");
          native.path = value;
        },
      };
      const noSpawn = ChildProcessSpawner.make(() =>
        Effect.die("PowerShell should not be spawned when the native store works"),
      );
      const command = yield* commandIn({ home, platform: "win32" }, noSpawn, store);
      yield* command.install;
      expect(native.path).toBe(`C:\\Tools;${launcherDir}`);
      yield* command.uninstall;
      expect(native.path).toBe("C:\\Tools");

      native.fail = true;
      const { registry, spawner } = fakePowerShell("C:\\Tools");
      yield* (yield* commandIn({ home, platform: "win32" }, spawner, store)).install;
      expect(registry).toMatchObject({ path: `C:\\Tools;${launcherDir}`, writes: 1 });
    }),
  );

  it.effect("round-trips an unexpanded user PATH through the Win32 registry", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      // A throwaway HKCU subkey, never the real HKCU\Environment.
      const subKey = `Software\\SupatermCliPathTest_${yield* Random.nextIntBetween(0, 0xffffff)}`;
      const koffi = yield* Effect.promise(() => import("koffi"));
      const deleteKey = koffi
        .load("advapi32.dll")
        .func("__stdcall", "RegDeleteKeyW", "int32", ["intptr_t", "str16"]);
      yield* Effect.addFinalizer(() => Effect.sync(() => deleteKey(-0x7fffffff, subKey)));
      const store = DesktopCliCommand.makeWindowsUserPathStore(() => import("koffi"), subKey);
      expect(yield* Effect.promise(() => store.read())).toBe("");
      yield* Effect.promise(() => store.write("C:\\Alpha;%USERPROFILE%\\Beta"));
      expect(yield* Effect.promise(() => store.read())).toBe("C:\\Alpha;%USERPROFILE%\\Beta");
    }),
  );
  it.effect.skipIf(!hasPosixShell)(
    "in WSL-only mode installs supaterm in the distro, where it follows the backend's runtime",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const linuxHome = yield* fs.makeTempDirectoryScoped();
        const aliasDir = `${linuxHome}/alias`;
        const distroPath = `${aliasDir}:${linuxHome}/.local/bin:/usr/bin:/bin`;
        const distroEnv = { HOME: linuxHome, PATH: distroPath, WSL_DISTRO_NAME: "Ubuntu" };
        for (const profile of [".profile", ".zprofile"]) {
          yield* fs.writeFileString(path.join(linuxHome, profile), "echo 'Welcome to Ubuntu'\n");
        }
        // Stands in for wsl.exe: the script runs in a real shell, and nothing else may be spawned.
        const real = yield* ChildProcessSpawner.ChildProcessSpawner;
        const wslArgs: Array<ReadonlyArray<unknown>> = [];
        const spawner = ChildProcessSpawner.make((command) => {
          const { command: file, args, options } = command as ChildProcess.StandardCommand;
          if (file !== "wsl.exe") return Effect.die(`spawned ${file}`);
          wslArgs.push(args);
          return real.spawn(
            ChildProcess.make("sh", ["-s"], { ...options, env: distroEnv, extendEnv: false }),
          );
        });
        const command = yield* commandIn({ home, platform: "win32", wslOnly: "Ubuntu" }, spawner);
        const installed = `${linuxHome}/.local/bin/supaterm`;
        const runSupaterm = () =>
          NodeChildProcess.spawnSync(installed, ["--version"], {
            env: distroEnv,
            encoding: "utf8",
          });

        expect(yield* command.state).toEqual({
          supported: true,
          installedPath: null,
          onPath: false,
          launcherPath: null,
          wslDistro: "Ubuntu",
        });
        expect((yield* Effect.flip(command.install)).message).toContain("Could not run");
        expect(yield* fs.exists(installed)).toBe(false);
        expect(wslArgs[0]).toEqual(["-d", "Ubuntu", "--exec", "sh", "-s"]);

        const runtimes = path.join(linuxHome, ".supaterm", "wsl-runtime");
        const currentRuntime = path.join(runtimes, "current");
        const oldRuntime = path.join(runtimes, "sha256-old");
        const newRuntime = path.join(runtimes, "sha256-new");
        const versionScript = `#!/bin/sh\necho "$0 $* via $SUPATERM_CLI_PATH"\n`;
        yield* fs.makeDirectory(oldRuntime, { recursive: true });
        yield* fs.writeFileString(path.join(oldRuntime, "supaterm"), "#!/bin/sh\nexit 1\n", {
          mode: 0o755,
        });
        yield* fs.symlink(oldRuntime, currentRuntime);
        expect((yield* Effect.flip(command.install)).message).toContain("Could not run");
        expect(yield* fs.exists(installed)).toBe(false);
        yield* fs.writeFileString(path.join(oldRuntime, "supaterm"), versionScript);
        expect(yield* command.install).toMatchObject({ installedPath: installed, onPath: true });

        // A link to the launcher earlier on PATH is the launcher, not another supaterm.
        yield* fs.makeDirectory(aliasDir);
        yield* fs.symlink(installed, `${aliasDir}/supaterm`);
        expect(yield* command.state).toMatchObject({ installedPath: installed, onPath: true });
        expect(yield* command.install).toMatchObject({ installedPath: installed, onPath: true });
        yield* fs.remove(aliasDir, { recursive: true });

        expect(runSupaterm().stdout).toContain("/sha256-old/supaterm --version");
        yield* fs.makeDirectory(newRuntime);
        yield* fs.writeFileString(path.join(newRuntime, "supaterm"), versionScript, {
          mode: 0o755,
        });
        yield* fs.remove(currentRuntime);
        yield* fs.symlink(newRuntime, currentRuntime);
        yield* fs.remove(oldRuntime, { recursive: true });
        // Pruning spares a runtime only while a process names its real folder.
        expect(runSupaterm().stdout).toBe(
          `${path.join(yield* fs.realPath(runtimes), "sha256-new", "supaterm")} --version via ${installed}\n`,
        );

        const theirs = path.join(linuxHome, "bin", "supaterm");
        yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
        yield* fs.writeFileString(theirs, "npm's supaterm\n");
        expect(yield* command.uninstall).toMatchObject({ installedPath: null, onPath: false });
        expect(yield* fs.exists(installed)).toBe(false);
        expect(yield* fs.readFileString(theirs)).toBe("npm's supaterm\n");
        // The launcher the Windows command uses is never written in WSL-only mode.
        expect(yield* fs.exists(path.join(home, ".supaterm", "bin", "supaterm.cmd"))).toBe(false);
      }),
  );
  it.effect.skipIf(!hasPosixShell)(
    "in WSL-only mode keeps the Windows launcher when WSL is off or does not answer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const launcher = path.join(home, ".supaterm", "bin", "supaterm.cmd");
        yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
        yield* fs.writeFileString(launcher, "");
        // A distro that fails to start prints nothing.
        const real = yield* ChildProcessSpawner.ChildProcessSpawner;
        const spawned: Array<string> = [];
        const spawner = ChildProcessSpawner.make((command) => {
          spawned.push((command as ChildProcess.StandardCommand).command);
          return real.spawn(ChildProcess.make("sh", ["-c", "exit 1"]));
        });

        const failing = yield* commandIn({ home, platform: "win32", wslOnly: "Ubuntu" }, spawner);
        expect(yield* failing.state).toEqual({
          supported: false,
          installedPath: null,
          onPath: false,
          launcherPath: launcher,
        });
        expect(spawned).toEqual(["wsl.exe"]);

        // With the local environment off the app runs remote-only and manages the Windows command.
        const remoteOnly = yield* commandIn(
          { home, platform: "win32", wslOnly: "Ubuntu", localEnvironmentEnabled: false },
          spawner,
        );
        expect(yield* remoteOnly.state).toMatchObject({ supported: true, launcherPath: launcher });
        expect(spawned).toEqual(["wsl.exe"]);
      }),
  );
  it.effect("avoids starting the WSL install stub when WSL is removed after startup", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const { registry, spawner } = fakePowerShell("C:\\Tools");
      const command = yield* commandIn(
        {
          home,
          platform: "win32",
          wslOnly: "Ubuntu",
          recheckWslAvailability: () => false,
        },
        spawner,
      );

      expect(yield* command.state).toMatchObject({ supported: false, installedPath: null });
      expect((yield* Effect.flip(command.install)).message).toContain("Could not reach WSL");
      expect((yield* Effect.flip(command.uninstall)).message).toContain("Could not reach WSL");
      expect(registry.commands).toEqual([]);
    }),
  );
});
