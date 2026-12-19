import * as NodeServices from "@effect/platform-node/NodeServices";
import { beforeEach, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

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
  input: { home: string; baseDir?: string; platform?: NodeJS.Platform; isPackaged?: boolean },
  spawner?: ChildProcessSpawner.ChildProcessSpawner["Service"],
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
      Effect.provideService(HostProcess.Environment, shellEnv),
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
        const command = yield* commandIn({ home, platform }, spawner);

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

  it.effect("leaves the Windows PATH alone when it cannot be read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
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
        environmentFor(yield* Path.Path, { home, baseDir: `${home}/.supaterm`, platform: "win32" }),
      ).replace(/[\\/]supaterm\.cmd$/, "");
      yield* command.install;
      expect(registry.path).toBe(`${userPath};${launcherDir}`);
      yield* command.uninstall;
      expect(registry.path).toBe(userPath);

      // A `;` in the folder would split it into two PATH entries, so nothing is written.
      const split = fakePowerShell(userPath);
      const semicolon = yield* commandIn(
        { home, baseDir: `${home}\\Supaterm;Home`, platform: "win32" },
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
});
