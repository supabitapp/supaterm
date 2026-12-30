// oxlint-disable effecttsgo/node-builtin-import -- the executed suite runs the generated install script through a real POSIX shell.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { afterAll, expect } from "vite-plus/test";
import * as NodeChildProcess from "node:child_process";

import { ManagedPolicyFileError } from "@supaterm/shared/managedPolicyFile";
import { wslClientTar } from "../../../../scripts/lib/wsl-client.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopManagedPolicy from "../app/DesktopManagedPolicy.ts";
import {
  resolveAvailability,
  DesktopWslEnvironment,
  layer as wslEnvironmentLayer,
  buildWslRuntimeInstallScript,
  makeIsAvailable,
  makeWslServiceRegistryReader,
  buildWslRuntimePruneScript,
  buildWslRuntimeProbeScript,
  prepareWslRuntimeImpl,
  parseResolvedPath,
  parseWslRuntimeRoot,
  windowsToWslPathImpl,
  WslServiceRegistry,
  type WslServiceRegistryReader,
} from "./DesktopWslEnvironment.ts";

// The install script only fails the way this file cares about when a real shell
// runs it, so find one that has the tools it needs: bash directly on Linux, and
// the WSL distro on a Windows dev box, where Git Bash ships no flock. Anywhere
// else the executed suite skips and the generated-text assertions stand alone.
const REQUIRED_SHELL_TOOLS = ["flock", "sha256sum", "tar", "mktemp"] as const;

const posixShellRunner = (() => {
  const candidates = [
    { file: "bash", args: [] as ReadonlyArray<string> },
    { file: "wsl.exe", args: ["-e", "bash"] as ReadonlyArray<string> },
  ];
  const probe = [
    "[ -d /proc/1 ] || exit 1",
    ...REQUIRED_SHELL_TOOLS.map((tool) => `command -v ${tool} >/dev/null || exit 1`),
  ].join("\n");
  return (
    candidates.find((candidate) => {
      const result = NodeChildProcess.spawnSync(candidate.file, [...candidate.args, "-c", probe], {
        encoding: "utf8",
      });
      return result.status === 0;
    }) ?? null
  );
})();

const runShell = (script: string) => {
  if (posixShellRunner === null) throw new Error("no POSIX shell runner available");
  // Pass the script on stdin, as production does, to avoid matching its own /proc scan.
  const result = NodeChildProcess.spawnSync(
    posixShellRunner.file,
    [...posixShellRunner.args, "-s"],
    { input: script, encoding: "utf8" },
  );
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

const sh = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

const awaitHolder = (condition: string) =>
  `i=0; until ${condition}; do i=$((i + 1)); [ "$i" -lt 500 ] || exit 1; sleep 0.01; done`;

// Use runtime-entry argv[0] for /proc detection; an open pipe keeps it alive only while this script runs.
const holdRuntimeBusy = (entry: string) =>
  [
    `exec 7> >(exec -a ${entry} cat >/dev/null 2>&1)`,
    awaitHolder(`grep -qF -- ${entry} /proc/[0-9]*/cmdline 2>/dev/null`),
  ].join("\n");

const holdInstallLock = (lock: string) =>
  [
    `exec 6> >(exec 9> ${lock}; flock -x 9; cat >/dev/null 2>&1)`,
    awaitHolder(`! flock -n ${lock} true`),
  ].join("\n");

const readField = (stdout: string, field: string) => {
  const line = stdout.split("\n").find((candidate) => candidate.startsWith(`${field}:`));
  if (line === undefined) throw new Error(`missing ${field} in fixture output: ${stdout}`);
  return line.slice(field.length + 1).trim();
};

const SERVER_ENTRY_SOURCE = '#!/bin/sh\necho "supaterm wsl runtime test server 0.0.0"\n';

describe("WSL runtime cache", () => {
  it("treats a runtime whose executable no longer runs as a cache miss", () => {
    const script = buildWslRuntimeInstallScript(
      {
        archivePath: "/mnt/c/Program Files/supaterm/wsl-runtime.tar.gz",
        clientPath: "/tmp/client.tar",
      },
      { runtimeId: "1.2.3-x64", sha256: "b".repeat(64), clientSha256: "c".repeat(64) },
      null,
    );

    expect(script).toContain('  [ -x "$1/supaterm" ] && "$1/supaterm" --version >/dev/null');
    expect(script).toContain('    runtime_entry_runs "$runtime_root" 2>/dev/null &&');

    const entryCheckDefined = script.indexOf("runtime_entry_runs() {");
    const readinessDefined = script.indexOf("runtime_is_ready() {");
    const readyShortCircuit = script.indexOf("if runtime_is_ready; then");
    expect(entryCheckDefined).toBeGreaterThan(-1);
    expect(entryCheckDefined).toBeLessThan(readinessDefined);
    expect(readinessDefined).toBeLessThan(readyShortCircuit);
  });
});

describe.skipIf(posixShellRunner === null)("WSL runtime install script (executed)", () => {
  const fixtures: Array<string> = [];

  afterAll(() => {
    for (const work of fixtures) runShell(`set -eu\nrm -rf ${sh(work)}`);
    fixtures.length = 0;
  });

  const createFixture = (serverEntry = SERVER_ENTRY_SOURCE) => {
    const shared = wslClientTar(["index.html", "assets/bundle.js"], (file) =>
      Effect.succeed(Buffer.from(file === "index.html" ? "web\n" : "js\n")),
    ).pipe(Stream.runCollect, Effect.runSync);
    const result = runShell(
      [
        "set -eu",
        "work=$(mktemp -d)",
        'stage="$work/stage/supaterm-0.0.0-linux-x64"',
        'mkdir -p "$stage/node_modules/node-pty/build/Release" "$work/home"',
        `printf '%s' ${sh(serverEntry)} > "$stage/supaterm"`,
        'chmod +x "$stage/supaterm"',
        `printf '%s' 'pty-native-payload' > "$stage/node_modules/node-pty/build/Release/pty.node"`,
        'mkdir -p "$stage/client"',
        'echo linux > "$stage/client/icon.png"',
        `printf '%s' ${sh(Buffer.concat(shared).toString("base64"))} | base64 -d > "$work/client.tar"`,
        `printf 'clientSha:%s\\n' "$(sha256sum "$work/client.tar" | cut -d ' ' -f 1)"`,
        `tar -czf "$work/wsl-runtime.tar.gz" -C "$work/stage" supaterm-0.0.0-linux-x64`,
        `printf 'work:%s\\n' "$work"`,
        `printf 'archiveSha:%s\\n' "$(sha256sum "$work/wsl-runtime.tar.gz" | cut -d ' ' -f 1)"`,
      ].join("\n"),
    );
    expect(result.status, result.stderr).toBe(0);

    const work = readField(result.stdout, "work");
    fixtures.push(work);
    const archivePath = `${work}/wsl-runtime.tar.gz`;
    const archiveSha = readField(result.stdout, "archiveSha");
    const clientSha256 = readField(result.stdout, "clientSha");
    const clientPath = `${work}/client.tar`;
    const runtimeId = `sha256-${archiveSha}-${clientSha256}`;
    // WSL does not inherit HOME; embed the fixture's override in the script.
    const installScript = (
      archive = archivePath,
      sha = archiveSha,
      supatermHome: string | null = null,
    ) =>
      [
        `HOME=${sh(`${work}/home`)}`,
        "export HOME",
        buildWslRuntimeInstallScript(
          { archivePath: archive, clientPath },
          { runtimeId, sha256: sha, clientSha256 },
          supatermHome,
        ),
      ].join("\n");
    return {
      work,
      archivePath,
      clientPath,
      archiveSha,
      clientSha256,
      runtimeId,
      runtimeParent: `${work}/home/.supaterm/wsl-runtime`,
      runtimeRoot: `${work}/home/.supaterm/wsl-runtime/${runtimeId}`,
      serverEntry: `${work}/home/.supaterm/wsl-runtime/${runtimeId}/supaterm`,
      installScript,
      install: (archive?: string, sha?: string, supatermHome?: string | null) =>
        runShell(installScript(archive, sha, supatermHome)),
    };
  };

  it.live.each(["mounted", "unmounted", "missing client asset"] as const)(
    "prepares the runtime and removes staging files (%s)",
    (mode) =>
      Effect.gen(function* () {
        const runner = posixShellRunner;
        assert.isNotNull(runner);
        const fixture = createFixture();
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const clientAssetsDir = yield* fs.makeTempDirectoryScoped();
        const windowsPath = path.join(clientAssetsDir, "runtime.tar.gz");
        if (mode === "unmounted") {
          const archive = runShell(`base64 < ${sh(fixture.archivePath)}`);
          assert.strictEqual(archive.status, 0, archive.stderr);
          yield* fs.writeFile(windowsPath, Buffer.from(archive.stdout, "base64"));
        }
        yield* fs.writeFileString(path.join(clientAssetsDir, "index.html"), "web\n");
        if (mode !== "missing client asset") {
          yield* fs.makeDirectory(path.join(clientAssetsDir, "assets"));
          yield* fs.writeFileString(path.join(clientAssetsDir, "assets/bundle.js"), "js\n");
        }

        const host = yield* ChildProcessSpawner.ChildProcessSpawner;
        const distro = ChildProcessSpawner.make((command) => {
          assert(command._tag === "StandardCommand" && command.args[0] === "--exec");
          return host.spawn(
            ChildProcess.make(
              runner.file,
              [...runner.args, "-c", 'exec "$@"', "wsl", ...command.args.slice(1)],
              command.options,
            ),
          );
        });
        const result = yield* prepareWslRuntimeImpl(
          null,
          {
            windowsPath,
            runtimeId: fixture.runtimeId,
            files: ["index.html", "assets/bundle.js"],
            sha256: fixture.archiveSha,
            clientSha256: fixture.clientSha256,
          },
          `${fixture.work}/home/.supaterm`,
          () =>
            Effect.succeed(mode === "unmounted" ? Option.none() : Option.some(fixture.archivePath)),
          { path, clientAssetsDir },
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, distro));

        if (mode === "missing client asset") {
          assert(!result.ok);
          assert.include(result.reason, "bundle.js");
          assert.strictEqual(runShell(`test ! -e ${sh(fixture.runtimeRoot)}`).status, 0);
        } else {
          assert.deepEqual(result, { ok: true, linuxAppRoot: fixture.runtimeRoot });
          assert.strictEqual(
            runShell(`cat ${sh(fixture.runtimeRoot)}/client/assets/bundle.js`).stdout,
            "js\n",
          );
        }
        const stages = runShell(`find ${sh(fixture.runtimeParent)} -name '*.tmp.*'`);
        assert.strictEqual(stages.status, 0, stages.stderr);
        assert.strictEqual(stages.stdout, "");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  const probeFixture = (fixture: ReturnType<typeof createFixture>) =>
    runShell(
      [
        `export HOME=${sh(`${fixture.work}/home`)}`,
        'export NVM_DIR="$HOME/.nvm" FNM_DIR="$HOME/.fnm" VOLTA_HOME="$HOME/.volta"',
        "bash() { (",
        "  command() {",
        '    case "$*" in',
        '      "-v node"|"-v mise"|"-v fnm"|"-v nodenv") return 1 ;;',
        '      *) builtin command "$@" ;;',
        "    esac",
        "  }",
        '  eval "$2"',
        "); }",
        buildWslRuntimeProbeScript(),
      ].join("\n"),
    );

  it("discovers version-managed Node for providers with a standalone runtime", () => {
    const fixture = createFixture();
    expect(fixture.install().status).toBe(0);
    const nodeBin = `${fixture.work}/home/.nvm/versions/node/v24.15.0/bin`;
    const setup = runShell(
      [
        "set -eu",
        `mkdir -p ${sh(nodeBin)}`,
        `printf '%s' ${sh('#!/bin/sh\nprintf "linux-node-provider\\n"\n')} > ${sh(`${nodeBin}/node`)}`,
        `chmod +x ${sh(`${nodeBin}/node`)}`,
      ].join("\n"),
    );
    expect(setup.status, setup.stderr).toBe(0);

    const probe = probeFixture(fixture);

    expect(probe.status, probe.stderr).toBe(0);
    const resolvedPath = parseResolvedPath(probe.stdout);
    expect(resolvedPath?.split(":")).toContain(nodeBin);
    const provider = runShell(`export PATH=${sh(resolvedPath ?? "")}\nnode provider.js`);
    expect(provider.status, provider.stderr).toBe(0);
    expect(provider.stdout).toBe("linux-node-provider\n");
  });

  // regression: #67749
  it("expands a home-relative SUPATERM_HOME from the login shell", () => {
    const result = runShell(
      [
        "export HOME=/home/alice SUPATERM_HOME='~/supaterm-data'",
        // The host's own login profile may set HOME again.
        'bash() { (eval "$2"); }',
        buildWslRuntimeProbeScript(),
      ].join("\n"),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(readField(result.stdout, "supatermHome")).toBe("/home/alice/supaterm-data");
  });

  it("reuses a warm cache without touching the archive", () => {
    const fixture = createFixture();
    expect(fixture.install().status).toBe(0);
    const client = sh(`${fixture.runtimeRoot}/client`);
    const contents = runShell(
      `set -eu\nrm ${sh(fixture.archivePath)} ${sh(fixture.clientPath)}\ncat ${client}/index.html ${client}/assets/bundle.js ${client}/icon.png`,
    );
    expect(contents.stdout).toBe("web\njs\nlinux\n");
    const modified = runShell(`stat -c %Y ${client}/assets/bundle.js`);
    expect(Number(modified.stdout)).toBeGreaterThan(0);

    const warm = fixture.install();

    expect(warm.status, warm.stderr).toBe(0);
    expect(parseWslRuntimeRoot(warm.stdout)).toBe(fixture.runtimeRoot);
    // The supaterm command in WSL runs whichever runtime the backend selected last.
    const current = runShell(`set -eu\nreadlink ${sh(`${fixture.runtimeParent}/current`)}`);
    expect(current.stdout.trim()).toBe(fixture.runtimeId);
  });

  it("does not publish a runtime with a missing or mismatched shared client", () => {
    const fixture = createFixture();
    for (const command of [": >", "rm"]) {
      expect(runShell(`${command} ${sh(fixture.clientPath)}`).status).toBe(0);
      const refused = fixture.install();
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("shared client does not match");
      expect(runShell(`test ! -e ${sh(fixture.runtimeRoot)}`).status).toBe(0);
    }
  });

  it("reinstalls a cache whose executable was truncated", () => {
    const fixture = createFixture();
    expect(fixture.install().status).toBe(0);
    expect(runShell(`set -eu\n: > ${sh(fixture.serverEntry)}`).status).toBe(0);

    const repaired = fixture.install();

    expect(repaired.status, repaired.stderr).toBe(0);
    expect(parseWslRuntimeRoot(repaired.stdout)).toBe(fixture.runtimeRoot);
    const restored = runShell(`set -eu\ncat ${sh(fixture.serverEntry)}`);
    expect(restored.stdout).toBe(SERVER_ENTRY_SOURCE);
  });

  it("refuses an archive whose bytes do not match the digest recorded for it", () => {
    const fixture = createFixture();

    const refused = fixture.install(fixture.archivePath, "e".repeat(64));

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("does not match its recorded SHA-256");
    expect(parseWslRuntimeRoot(refused.stdout)).toBeNull();
    const leftovers = runShell(
      `set -eu\nfind ${sh(fixture.runtimeParent)} -mindepth 1 -maxdepth 1 -type d`,
    );
    expect(leftovers.stdout.trim()).toBe("");
  });

  it("prunes old and markerless caches without touching retained, active, locked, or unrelated roots", () => {
    const result = runShell(
      [
        "set -eu",
        "work=$(mktemp -d)",
        'home="$work/home"',
        'runtime_parent="$home/.supaterm/wsl-runtime"',
        'mkdir -p "$runtime_parent"',
        'make_ready() { mkdir -p "$runtime_parent/$1"; printf ready > "$runtime_parent/$1/.supaterm-wsl-runtime-ready"; }',
        "make_ready sha256-current",
        "make_ready sha256-previous",
        "make_ready sha256-active",
        "make_ready sha256-old",
        "make_ready sha256-locked",
        'mkdir -p "$runtime_parent/sha256-markerless" "$runtime_parent/versions"',
        'touch -d "1 minute ago" "$runtime_parent/sha256-previous"',
        'touch -d "4 minutes ago" "$runtime_parent/sha256-active"',
        'touch -d "3 minutes ago" "$runtime_parent/sha256-old"',
        'touch -d "2 minutes ago" "$runtime_parent/sha256-locked"',
        holdRuntimeBusy('"$runtime_parent/sha256-active/supaterm"'),
        holdInstallLock('"$runtime_parent/.sha256-locked.install.lock"'),
        `HOME="$home"`,
        "export HOME",
        buildWslRuntimePruneScript("sha256-current", null),
        'test -d "$runtime_parent/sha256-current"',
        'test -d "$runtime_parent/sha256-previous"',
        'test -d "$runtime_parent/sha256-active"',
        'test -d "$runtime_parent/sha256-locked"',
        'test -d "$runtime_parent/versions"',
        'test ! -e "$runtime_parent/sha256-old"',
        'test ! -e "$runtime_parent/sha256-markerless"',
        'rm -rf "$work"',
      ].join("\n"),
    );

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  });
});

// Path.layer joins with POSIX separators here, so the test windir is a POSIX path.
const WSL_EXE = "/windows/System32/wsl.exe";
const STORE_SERVICE = "HKLM\\SYSTEM\\CurrentControlSet\\Services\\WSLService";
const INBOX_SERVICE = "HKLM\\SYSTEM\\CurrentControlSet\\Services\\LxssManager";
const SERVICES_ROOT = "HKLM\\SYSTEM\\CurrentControlSet\\Services";

const registrySpawner = (keys: ReadonlyArray<string>) =>
  ChildProcessSpawner.make((command) =>
    Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        exitCode: Effect.succeed(
          ChildProcessSpawner.ExitCode(
            command._tag === "StandardCommand" &&
              command.command === "reg.exe" &&
              [SERVICES_ROOT, ...keys].some((key) => command.args.includes(key))
              ? 0
              : 1,
          ),
        ),
        exitStatus: Effect.succeed({
          _tag: "Exited",
          code: ChildProcessSpawner.ExitCode(
            command._tag === "StandardCommand" &&
              command.command === "reg.exe" &&
              keys.some((key) => command.args.includes(key))
              ? 0
              : 1,
          ),
        }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      }),
    ),
  );

const isAvailable = (
  policy?: Parameters<typeof DesktopManagedPolicy.layerTest>[0],
  serviceKeys: ReadonlyArray<string> = [STORE_SERVICE],
  registryReader?: WslServiceRegistryReader,
) =>
  makeIsAvailable("win32", "/windows").pipe(
    Effect.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({ exists: (path) => Effect.succeed(path === WSL_EXE) }),
        Path.layer,
        DesktopManagedPolicy.layerTest(policy),
      ),
    ),
    Effect.provideService(WslServiceRegistry, registryReader),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, registrySpawner(serviceKeys)),
  );

const fakeKoffiRegistry = (statusBySubKey: Readonly<Record<string, number>>) => {
  const closedHandles: Array<string> = [];
  let nextHandle = 1;
  const reader = makeWslServiceRegistryReader(
    async () =>
      ({
        out: (type: unknown) => type,
        pointer: (type: unknown) => type,
        load: (library: string | null) => {
          assert.strictEqual(library, "advapi32.dll");
          return {
            func: (_cc: string, name: string) => {
              if (name === "RegOpenKeyExW") {
                const fn = Object.assign(() => 0, {
                  async: (
                    _root: number,
                    subKey: string,
                    _options: number,
                    _access: number,
                    handleOut: [unknown],
                    callback: (error: Error | null, status: number) => void,
                  ) => {
                    const status = statusBySubKey[subKey] ?? 2;
                    if (status === 0) {
                      handleOut[0] = `hkey-${nextHandle++}:${subKey}`;
                    }
                    callback(null, status);
                  },
                });
                return fn;
              }
              if (name === "RegCloseKey") {
                return (handle: string) => {
                  closedHandles.push(handle);
                  return 0;
                };
              }
              throw new Error(`Unexpected Win32 call: ${name}`);
            },
          };
        },
      }) as unknown as typeof import("koffi"),
  );
  return { reader, closedHandles };
};

describe("makeIsAvailable", () => {
  it.effect("needs a registered WSL service, not just the System32 install stub", () =>
    Effect.gen(function* () {
      assert.isFalse(yield* isAvailable(undefined, []));
      assert.isTrue(yield* isAvailable(undefined, [INBOX_SERVICE]));
    }),
  );

  it.effect("turns WSL off on a machine with a managed policy, even an invalid one", () =>
    Effect.gen(function* () {
      assert.isTrue(yield* isAvailable());
      assert.isFalse(yield* isAvailable({ schemaVersion: 1, organization: "Example Corp" }));
      assert.isFalse(
        yield* isAvailable(new ManagedPolicyFileError({ path: "/test", reason: "bad JSON" })),
      );
    }),
  );

  it.effect("reads the service keys in-process without reg.exe and closes every handle", () =>
    Effect.gen(function* () {
      const noSpawn = ChildProcessSpawner.make(() =>
        Effect.die("reg.exe should not be spawned when koffi succeeds"),
      );
      const checkWith = (statusBySubKey: Readonly<Record<string, number>>) => {
        const { reader, closedHandles } = fakeKoffiRegistry(statusBySubKey);
        return makeIsAvailable("win32", "/windows").pipe(
          Effect.provide(
            Layer.mergeAll(
              FileSystem.layerNoop({ exists: (path) => Effect.succeed(path === WSL_EXE) }),
              Path.layer,
              DesktopManagedPolicy.layerTest(),
            ),
          ),
          Effect.provideService(WslServiceRegistry, reader),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn),
          Effect.map((available) => ({ available, closedHandles })),
        );
      };

      const withStore = yield* checkWith({
        "SYSTEM\\CurrentControlSet\\Services": 0,
        "SYSTEM\\CurrentControlSet\\Services\\WSLService": 0,
      });
      assert.isTrue(withStore.available);
      assert.lengthOf(withStore.closedHandles, 2);

      const withInbox = yield* checkWith({
        "SYSTEM\\CurrentControlSet\\Services": 0,
        "SYSTEM\\CurrentControlSet\\Services\\LxssManager": 0,
      });
      assert.isTrue(withInbox.available);
      assert.lengthOf(withInbox.closedHandles, 2);

      const stubOnly = yield* checkWith({ "SYSTEM\\CurrentControlSet\\Services": 0 });
      assert.isFalse(stubOnly.available);
      assert.lengthOf(stubOnly.closedHandles, 1);

      const rootDenied = yield* checkWith({ "SYSTEM\\CurrentControlSet\\Services": 5 });
      assert.isTrue(rootDenied.available);
      assert.lengthOf(rootDenied.closedHandles, 0);
    }),
  );

  it.effect("falls back to reg.exe when koffi fails to load", () =>
    Effect.gen(function* () {
      const brokenReader = makeWslServiceRegistryReader(() =>
        Promise.reject(new Error("koffi native binding missing")),
      );
      assert.isTrue(yield* isAvailable(undefined, [STORE_SERVICE], brokenReader));
      assert.isFalse(yield* isAvailable(undefined, [], brokenReader));
    }),
  );
});

describe("recheckAvailability", () => {
  it.effect("keeps using the in-process registry reader after the layer is built", () => {
    const spawned: Array<string> = [];
    const recordingSpawner = ChildProcessSpawner.make((command) => {
      if (command._tag === "StandardCommand") {
        spawned.push([command.command, ...command.args].join(" "));
      }
      return registrySpawner([STORE_SERVICE]).spawn(command);
    });
    const { reader } = fakeKoffiRegistry({
      "SYSTEM\\CurrentControlSet\\Services": 0,
      "SYSTEM\\CurrentControlSet\\Services\\WSLService": 0,
    });
    const environmentLayer = DesktopEnvironment.layer({
      dirname: "/repo/apps/desktop/src",
      homeDirectory: "/home/test",
      platform: "win32",
      processArch: "x64",
      appVersion: "1.2.3",
      appPath: "/repo",
      isPackaged: true,
      resourcesPath: "/missing/resources",
      runningUnderArm64Translation: false,
    }).pipe(
      Layer.provide(
        Layer.mergeAll(
          NodeServices.layer,
          DesktopConfig.layerTest({ SUPATERM_HOME: "/home/test/.supaterm" }),
        ),
      ),
    );
    // The reader reaches only the layer's construction, as in main.ts.
    const testLayer = wslEnvironmentLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          environmentLayer,
          FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
          DesktopManagedPolicy.layerTest(),
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, recordingSpawner),
          Layer.succeed(HostProcess.Environment, { WINDIR: "/windows" }),
          Layer.succeed(WslServiceRegistry, reader),
        ),
      ),
    );

    return Effect.gen(function* () {
      const wsl = yield* DesktopWslEnvironment;
      assert.isTrue(yield* wsl.isAvailable);
      assert.deepStrictEqual(spawned, []);

      assert.isTrue(yield* wsl.recheckAvailability);
      assert.deepStrictEqual(spawned, []);
    }).pipe(Effect.provide(testLayer));
  });
});

describe("windowsToWslPathImpl", () => {
  it.effect("runs wslpath without a shell so folder names stay one literal argument", () =>
    Effect.gen(function* () {
      const spawned: Array<ChildProcess.Command> = [];
      const stdout = Stream.make(new TextEncoder().encode("/mnt/c/a$b & c;(d)\n"));
      const spawner = ChildProcessSpawner.make((command) => {
        spawned.push(command);
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            stdout,
            stderr: Stream.empty,
            all: stdout,
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        );
      });

      const converted = yield* windowsToWslPathImpl("Ubuntu", "C:\\a$b & c;(d)").pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );

      assert.deepStrictEqual(converted, Option.some("/mnt/c/a$b & c;(d)"));
      assert.lengthOf(spawned, 1);
      const [command] = spawned;
      assert(command?._tag === "StandardCommand");
      assert.strictEqual(command.command, "wsl.exe");
      assert.deepStrictEqual(command.args, [
        "-d",
        "Ubuntu",
        "--exec",
        "wslpath",
        "-u",
        "C:/a$b & c;(d)",
      ]);
    }),
  );
});

const availability = (
  policy?: Parameters<typeof DesktopManagedPolicy.layerTest>[0],
  wslExe = WSL_EXE,
  serviceKeys: ReadonlyArray<string> = [STORE_SERVICE],
) =>
  resolveAvailability("win32", "/windows").pipe(
    Effect.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({ exists: (path) => Effect.succeed(path === wslExe) }),
        Path.layer,
        DesktopManagedPolicy.layerTest(policy),
      ),
    ),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, registrySpawner(serviceKeys)),
  );

describe("resolveAvailability", () => {
  it.effect("needs a registered WSL service, not just the System32 install stub", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* availability(undefined, WSL_EXE, []), { _tag: "Missing" });
      assert.deepEqual(yield* availability(undefined, WSL_EXE, [STORE_SERVICE]), {
        _tag: "Available",
      });
      assert.deepEqual(yield* availability(undefined, WSL_EXE, [INBOX_SERVICE]), {
        _tag: "Available",
      });
    }),
  );

  it.effect("turns WSL off on a machine with a managed policy, even an invalid one", () =>
    Effect.gen(function* () {
      const managed = { schemaVersion: 1, organization: "Example Corp" } as const;
      assert.deepEqual(yield* availability(), { _tag: "Available" });
      assert.deepEqual(yield* availability(managed), {
        _tag: "Managed",
        reason: "Example Corp manages Supaterm on this machine, so the WSL backend is off.",
      });
      assert.deepEqual(
        yield* availability(new ManagedPolicyFileError({ path: "/test", reason: "bad JSON" })),
        {
          _tag: "Managed",
          reason:
            "The WSL backend is off because Supaterm cannot use this machine's managed policy.",
        },
      );
      // Without WSL installed the policy is not the reason it is off.
      assert.deepEqual(yield* availability(managed, "/elsewhere/wsl.exe"), { _tag: "Missing" });
    }),
  );
});
