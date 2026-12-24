import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestConsole from "effect/testing/TestConsole";

import { layerCliRuntime, runCliWith } from "../binCli.ts";
import { persistServerRuntimeState } from "../serverRuntimeState.ts";

const runCli = (args: ReadonlyArray<string>) => runCliWith(["mcp", "url", "--json", ...args]);
const origin = "http://127.0.0.1:3773";
const serveHostname = "fixture.tail.ts.net";
const servePort = 8443;
const serveOrigin = `https://${serveHostname}:${servePort}`;
const descriptorPath = "/.well-known/supaterm/environment";
const testLayer = Layer.merge(layerCliRuntime, TestConsole.layer);

const writeRuntime = Effect.fn(function* (baseDir: string) {
  const path = yield* Path.Path;
  yield* persistServerRuntimeState({
    path: path.join(baseDir, "userdata", "server-runtime.json"),
    state: { version: 1, pid: process.pid, origin, port: 3773, startedAt: "2026-09-26T00:00:00Z" },
  });
});

const descriptor = (environmentId: string) => ({
  environmentId,
  label: "Fixture",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "test",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
});

const fakeTailscale = (proxy: string) =>
  ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) return Effect.die("Unexpected child pipeline");
    assert.include(["tailscale", "tailscale.exe"], command.command);
    const args = command.args.join(" ");
    assert.include(["status --json", "serve status --json"], args);
    const stdout =
      args === "status --json"
        ? { BackendState: "Running", Self: { DNSName: `${serveHostname}.` } }
        : {
            TCP: { [servePort]: { HTTPS: true } },
            Web: { [`${serveHostname}:${servePort}`]: { Handlers: { "/": { Proxy: proxy } } } },
          };
    const code = ChildProcessSpawner.ExitCode(0);
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(code),
        exitStatus: Effect.succeed({ _tag: "Exited", code }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.make(new TextEncoder().encode(JSON.stringify(stdout))),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    );
  });

describe("supaterm mcp url", () => {
  it.effect("uses the server from the CLI source worktree", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const worktree = yield* fs.makeTempDirectoryScoped();
      const ambientHome = yield* fs.makeTempDirectoryScoped();
      const entry = path.join(worktree, "bin.ts");
      yield* fs.writeFileString(path.join(worktree, ".git"), "gitdir: ../.git/worktrees/test\n");
      yield* fs.writeFileString(entry, "");
      yield* writeRuntime(path.join(worktree, ".supaterm"));

      yield* runCli([]).pipe(
        Effect.provideService(HostProcess.WorkingDirectory, worktree),
        Effect.provideService(HostProcess.Arguments, [process.execPath, entry]),
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { SUPATERM_HOME: ambientHome } })),
        ),
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          fakeTailscale("http://127.0.0.1:3774"),
        ),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            assert.equal(request.url, `${origin}${descriptorPath}`);
            return Effect.succeed(
              HttpClientResponse.fromWeb(request, Response.json(descriptor("fixture"))),
            );
          }),
        ),
      );
      assert.deepEqual(JSON.parse((yield* TestConsole.logLines).join("\n")), {
        url: `${origin}/mcp`,
      });
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.effect.each(["selected server", "another port", "another environment"] as const)(
    "prints HTTPS only when Serve forwards to the selected server: %s",
    (route) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped();
        yield* writeRuntime(baseDir);
        const requestedUrls: Array<string> = [];
        const httpClient = HttpClient.make((request) => {
          requestedUrls.push(request.url);
          const url = new URL(request.url);
          assert.include([origin, serveOrigin], url.origin);
          assert.equal(url.pathname, descriptorPath);
          const environmentId =
            url.origin === serveOrigin && route === "another environment" ? "other" : "fixture";
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, Response.json(descriptor(environmentId))),
          );
        });
        yield* runCli(["--base-dir", baseDir]).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            fakeTailscale(route === "another port" ? "http://127.0.0.1:3774" : origin),
          ),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );
        assert.deepEqual(JSON.parse((yield* TestConsole.logLines).join("\n")), {
          url: `${route === "selected server" ? serveOrigin : origin}/mcp`,
        });
        if (route === "another port")
          assert.deepEqual(requestedUrls, [`${origin}${descriptorPath}`]);
      }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );
});
