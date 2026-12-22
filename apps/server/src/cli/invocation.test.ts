import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import packageJson from "../../package.json" with { type: "json" };
import { posixLauncherScript } from "../service/pinnedRuntime.ts";
import {
  resolveHostCliCommand,
  resolveRootCliCommand,
  resolveServerInstallation,
} from "./invocation.ts";

it.layer(NodeServices.layer)("root CLI commands", (it) => {
  const rootCommand = (input: {
    readonly node: string;
    readonly entry: string;
    readonly path?: string;
    readonly env?: Record<string, string>;
    readonly executable?: boolean;
    readonly args?: ReadonlyArray<string>;
  }) =>
    resolveRootCliCommand("browser setup", input.args).pipe(
      Effect.provideService(HostProcess.ExecutablePath, input.node),
      Effect.provideService(HostProcess.Arguments, [input.node, input.entry]),
      Effect.provideService(HostProcess.IsExecutable, input.executable ?? false),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: input.path ?? "", ...input.env }),
    );

  const pathWithSupaterm = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(path.join(bin, "supaterm"), "#!/bin/sh\n", { mode: 0o755 });
    return bin;
  });

  it.effect("keeps a user-installed Node reachable when the command runs under sudo", () =>
    Effect.gen(function* () {
      const npx = "/home/theo/.npm/_npx/abc/node_modules/supaterm/dist/bin.mjs";
      // sudo's secure_path already has a system Node.
      expect(yield* rootCommand({ node: "/usr/bin/node", entry: npx })).toBe(
        "sudo npx supaterm browser setup",
      );
      // nvm, fnm, and tarball installs are dropped by sudo's PATH reset.
      expect(
        yield* rootCommand({ node: "/home/theo/.nvm/versions/node/v24/bin/node", entry: npx }),
      ).toBe('sudo env "PATH=$PATH" npx supaterm browser setup');
      expect(
        yield* rootCommand({
          node: "/home/theo/.local/node/bin/node",
          entry: "/home/theo/.local/lib/node_modules/supaterm/dist/bin.mjs",
          path: yield* pathWithSupaterm,
        }),
      ).toBe('sudo env "PATH=$PATH" supaterm browser setup');
    }),
  );

  it.effect("runs the current script install when WSL has no global command or desktop shim", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const entry = path.join(root, "wsl runtime", "bin.mjs");
      yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
      yield* fs.writeFileString(entry, "");
      expect(yield* rootCommand({ node: "/opt/runtime/node", entry })).toBe(
        `sudo /opt/runtime/node '${entry}' browser setup`,
      );
      expect(
        yield* rootCommand({
          node: "/opt/runtime/electron",
          entry,
          env: { ELECTRON_RUN_AS_NODE: "1" },
        }),
      ).toBe(`sudo env ELECTRON_RUN_AS_NODE=1 /opt/runtime/electron '${entry}' browser setup`);
    }),
  );

  it.effect("names this install's launcher when supaterm is not on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, ".local bin", "supaterm");
      yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_Supatermabc/supaterm",
        entry: "/tmp/.mount_Supatermabc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { SUPATERM_CLI_SHIM_PATH: shim },
      };

      expect(yield* rootCommand(desktop)).toBe(`sudo '${shim}' browser setup`);

      // An unrelated `supaterm` on PATH, such as an older npm global, is another install's CLI.
      expect(yield* rootCommand({ ...desktop, path: yield* pathWithSupaterm })).toBe(
        `sudo '${shim}' browser setup`,
      );

      // The link the app installs onto PATH leads to its own launcher, so plain `supaterm` is right.
      const linked = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(shim, path.join(linked, "supaterm"));
      expect(yield* rootCommand({ ...desktop, path: linked })).toBe(
        'sudo env "PATH=$PATH" supaterm browser setup',
      );

      expect(
        yield* rootCommand({
          node: "/opt/supaterm/supaterm",
          entry: "/opt/supaterm/supaterm",
          executable: true,
        }),
      ).toBe("sudo /opt/supaterm/supaterm browser setup");

      // A standalone executable started directly (systemd, no launcher) is still this install.
      expect(
        yield* rootCommand({
          node: "/opt/supaterm/supaterm",
          entry: "/opt/supaterm/supaterm",
          executable: true,
          path: yield* pathWithSupaterm,
        }),
      ).toBe("sudo /opt/supaterm/supaterm browser setup");

      // The POSIX install script execs the versioned runtime instead of symlinking it.
      const runtime = path.join(home, "data/runtime/versions/1.0.0/supaterm");
      const otherRuntime = path.join(home, "data/runtime/versions/0.9.0/supaterm");
      const runtimeAlias = path.join(home, ".supaterm/runtime/versions/1.0.0/supaterm");
      const installBin = path.join(home, "install-bin");
      yield* fs.makeDirectory(path.dirname(runtime), { recursive: true });
      yield* fs.makeDirectory(path.dirname(otherRuntime), { recursive: true });
      yield* fs.makeDirectory(installBin, { recursive: true });
      yield* fs.writeFileString(runtime, "", { mode: 0o755 });
      yield* fs.writeFileString(otherRuntime, "", { mode: 0o755 });
      yield* fs.symlink(path.join(home, "data"), path.join(home, ".supaterm"));
      const installLauncher = path.join(installBin, "supaterm");
      const installed = { node: runtime, entry: runtime, executable: true, path: installBin };
      yield* fs.writeFileString(installLauncher, posixLauncherScript(runtimeAlias), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe('sudo env "PATH=$PATH" supaterm browser setup');
      const launcherAlias = path.join(home, "launcher-alias");
      yield* fs.makeDirectory(launcherAlias, { recursive: true });
      yield* fs.symlink(installLauncher, path.join(launcherAlias, "supaterm"));
      expect(yield* rootCommand({ ...installed, path: launcherAlias })).toBe(
        'sudo env "PATH=$PATH" supaterm browser setup',
      );
      yield* fs.writeFileString(installLauncher, posixLauncherScript(otherRuntime), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);
      yield* fs.writeFileString(installLauncher, posixLauncherScript("./supaterm"), {
        mode: 0o755,
      });
      expect(yield* rootCommand(installed)).toBe(`sudo ${runtime} browser setup`);

      // A global npm launcher runs the downloaded executable; PATH's `supaterm` is that launcher.
      const prefix = path.join(home, "npm");
      const npmLauncher = path.join(prefix, "lib/node_modules/supaterm/bin/supaterm.mjs");
      yield* fs.makeDirectory(path.dirname(npmLauncher), { recursive: true });
      yield* fs.makeDirectory(path.join(prefix, "bin"));
      yield* fs.writeFileString(npmLauncher, "", { mode: 0o755 });
      yield* fs.writeFileString(
        path.join(prefix, "lib/node_modules/supaterm/package.json"),
        `{"name":"supaterm","version":"${packageJson.version}"}`,
      );
      yield* fs.symlink(npmLauncher, path.join(prefix, "bin/supaterm"));
      expect(
        yield* rootCommand({
          node: "/home/theo/.supaterm/runtime/versions/1.0.0/supaterm",
          entry: "/home/theo/.supaterm/runtime/versions/1.0.0/supaterm",
          executable: true,
          path: path.join(prefix, "bin"),
          env: { SUPATERM_NPM_LAUNCHER_PATH: npmLauncher },
        }),
      ).toBe('sudo env "PATH=$PATH" supaterm browser setup');

      expect(
        yield* rootCommand({
          ...desktop,
          env: { SUPATERM_CLI_SHIM_PATH: path.join(home, "gone") },
        }),
      ).toBe('sudo env "PATH=$PATH" supaterm browser setup');
    }),
  );
});

it.layer(NodeServices.layer)("host CLI commands through an Electron runtime", (it) => {
  it.effect("runs the entrypoint as Node in the host's shell syntax", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const entry = path.join(root, "bin.mjs");
      yield* fs.writeFileString(entry, "");
      const hostCommand = (platform: NodeJS.Platform) =>
        resolveHostCliCommand("doctor", ["--base-dir", "/home/jane/.supaterm"]).pipe(
          Effect.provideService(HostProcess.ExecutablePath, "/opt/supaterm/supaterm"),
          Effect.provideService(HostProcess.Arguments, ["/opt/supaterm/supaterm", entry]),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provideService(HostProcess.Platform, platform),
          Effect.provideService(HostProcess.Environment, { PATH: "", ELECTRON_RUN_AS_NODE: "1" }),
        );
      expect((yield* hostCommand("linux")).command).toBe(
        `env ELECTRON_RUN_AS_NODE=1 /opt/supaterm/supaterm ${entry} doctor --base-dir /home/jane/.supaterm`,
      );
      expect((yield* hostCommand("win32")).command).toBe(
        `$env:ELECTRON_RUN_AS_NODE=1; & "/opt/supaterm/supaterm" "${entry}" doctor "--base-dir" "/home/jane/.supaterm"`,
      );
    }),
  );
});

it.layer(NodeServices.layer)("manual server installation ownership", (it) => {
  it.effect("recognizes runner caches for script packages and the npm launcher", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const executable = path.join(root, ".supaterm/runtime/versions/26.10.1/supaterm");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.writeFileString(executable, "");
      for (const [relative, kind] of [
        ["npm/_npx/hash/node_modules/supaterm/dist/bin.mjs", "npx"],
        ["npm/_npx/hash/node_modules/supaterm/bin/supaterm.mjs", "npx"],
        ["pnpm/dlx/hash/node_modules/supaterm/dist/bin.mjs", "pnpm-dlx"],
        [".bun/install/cache/supaterm/dist/bin.mjs", "bunx"],
      ] as const) {
        const entry = path.join(root, relative);
        yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
        yield* fs.writeFileString(entry, "");
        yield* fs.writeFileString(
          path.join(path.dirname(entry), "../package.json"),
          `{"name":"supaterm","version":"${packageJson.version}","bin":{"supaterm":"./bin/supaterm.mjs"}}`,
        );
        const launchedBy = entry.endsWith("supaterm.mjs");
        const installation = yield* resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, [launchedBy ? executable : "node", entry]),
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, launchedBy),
          Effect.provideService(
            HostProcess.Environment,
            launchedBy ? { SUPATERM_NPM_LAUNCHER_PATH: entry } : {},
          ),
        );
        expect(installation).toEqual({ kind });
      }
    }),
  );

  it.effect("requires the npm prefix's bin to point to the running package", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const prefix = path.join(root, "bunx-tools");
      const packageRoot = path.join(prefix, "lib/node_modules/supaterm");
      const entry = path.join(packageRoot, "bin/supaterm.mjs");
      const globalBin = path.join(prefix, "bin/supaterm");
      yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
      yield* fs.makeDirectory(path.dirname(globalBin), { recursive: true });
      yield* fs.writeFileString(entry, "");
      yield* fs.writeFileString(
        path.join(packageRoot, "package.json"),
        '{"name":"supaterm","version":"0.0.45","bin":{"supaterm":"./bin/supaterm.mjs"}}',
      );
      const resolve = resolveServerInstallation.pipe(
        Effect.provideService(HostProcess.Arguments, ["node", entry]),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provideService(HostProcess.Platform, "linux"),
      );
      expect(yield* resolve).toBeNull();
      yield* fs.symlink(entry, globalBin);
      expect(yield* resolve).toEqual({ kind: "npm-global", prefix });
      yield* fs.remove(globalBin);
      yield* fs.writeFileString(globalBin, "an unrelated supaterm command");
      expect(yield* resolve).toBeNull();
      expect(yield* resolve.pipe(Effect.provideService(HostProcess.Platform, "win32"))).toBeNull();
    }),
  );

  it.effect("names the launcher that started a downloaded runtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      // The install script's launcher names ~/.supaterm, which here links to a home elsewhere.
      const executable = path.join(root, "data/supaterm/runtime/versions/1.0.0/supaterm");
      const launcher = path.join(root, "bin/supaterm");
      const copy = path.join(root, "bin/supaterm-copy");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.writeFileString(copy, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/supaterm"), path.join(root, ".supaterm"));
      yield* fs.symlink(path.join(root, ".supaterm/runtime/versions/1.0.0/supaterm"), launcher);
      // Earlier PATH entries hold a directory and a non-executable file named supaterm.
      yield* fs.makeDirectory(path.join(root, "shadow-dir/supaterm"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "shadow-file"));
      yield* fs.writeFileString(path.join(root, "shadow-file/supaterm"), "");
      const resolve = (invokedAs: string, PATH = "shadow-dir:shadow-file:bin") =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );
      const baseDir = path.join(root, ".supaterm");

      expect(yield* resolve("supaterm")).toEqual({ kind: "supaterm-launcher", launcher, baseDir });
      expect(yield* resolve(launcher)).toEqual({ kind: "supaterm-launcher", launcher, baseDir });
      expect(yield* resolve(executable)).toBeNull();
      expect(yield* resolve(copy)).toBeNull();

      // The script launcher execs the runtime by absolute path, so argv0 names the runtime.
      yield* fs.remove(launcher);
      yield* fs.writeFileString(
        launcher,
        posixLauncherScript(path.join(root, ".supaterm/runtime/versions/1.0.0/supaterm")),
        { mode: 0o755 },
      );
      expect(yield* resolve(executable, path.join(root, "bin"))).toEqual({
        kind: "supaterm-launcher",
        launcher,
        baseDir,
      });
    }),
  );

  it.effect("follows an alias that links to the launcher symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const baseDir = path.join(root, ".supaterm");
      const executable = path.join(root, "data/supaterm/runtime/versions/1.0.0/supaterm");
      const launcher = path.join(root, "real/bin/supaterm");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "alias"));
      yield* fs.makeDirectory(path.join(root, "loop"));
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/supaterm"), baseDir);
      // `..` in a relative target counts from the link's real directory, not the one PATH named.
      yield* fs.symlink("../../.supaterm/runtime/versions/1.0.0/supaterm", launcher);
      yield* fs.symlink(path.dirname(launcher), path.join(root, "bin"));
      yield* fs.symlink("../bin/supaterm", path.join(root, "alias/supaterm"));
      yield* fs.symlink("b", path.join(root, "loop/a"));
      yield* fs.symlink("a", path.join(root, "loop/b"));
      const resolve = (invokedAs: string) =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH: "alias" }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );

      expect(yield* resolve("supaterm")).toEqual({ kind: "supaterm-launcher", launcher, baseDir });
      expect(yield* resolve(path.join(root, "loop/a"))).toBeNull();
    }),
  );
});
