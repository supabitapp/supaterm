// @effect-diagnostics nodeBuiltinImport:off - CLI integration exercises Node HTTP and filesystem boundaries.
import * as NodeHttp from "node:http";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthStandardClientScopes,
  ORCHESTRATION_PROTOCOL_VERSION,
  RelayPreparationError,
  type TailnetStatus,
} from "@supaterm/contracts";
import * as NetService from "@supaterm/shared/Net";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { FetchHttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import { Command, CliError } from "effect/cli";

import { cli } from "../binCli.ts";
import {
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_LAUNCHER_PROTOCOL,
} from "../service/serviceProtocol.ts";
import * as ServiceLauncherClient from "../service/serviceLauncherClient.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerOwnership from "../serverOwnership.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
  type PersistedServerRuntimeState,
} from "../serverRuntimeState.ts";
import { resolveHostCliCommand } from "./invocation.ts";
import { CliServerVersionMismatchError } from "./config.ts";

import packageJson from "../../package.json" with { type: "json" };
import { buildPairingAppLink } from "@supaterm/shared/remote";

const layerCliRuntime = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer);

const baseState = {
  version: 1,
  pid: 123,
  port: 3_773,
  origin: "http://127.0.0.1:3773",
  startedAt: "2026-06-20T00:00:00.000Z",
} as const satisfies PersistedServerRuntimeState;

const runCli = (args: ReadonlyArray<string>) => Command.runWith(cli, { version: "0.0.0" })(args);

const provideCliTestLayers = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provide(effect, Layer.mergeAll(layerCliRuntime, TestConsole.layer));

const captureStdout = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  provideCliTestLayers(
    Effect.gen(function* () {
      yield* effect;
      return (
        (yield* TestConsole.logLines).findLast(
          (line): line is string => typeof line === "string",
        ) ?? ""
      );
    }),
  );

const testDescriptor = {
  environmentId: "pair-test-environment",
  label: "pair-test",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.1",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {},
};

const isRelayPreparationError = Schema.is(RelayPreparationError);

const withDescriptorServer = <A, E, R>(
  run: (origin: string) => Effect.Effect<A, E, R>,
  relay?: { readonly relayEndpoint: string; readonly relayUrl: string } | RelayPreparationError,
  host = "127.0.0.1",
  tailnet?: TailnetStatus,
) =>
  Effect.acquireUseRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const server = NodeHttp.createServer((request, response) => {
        if (request.url === "/api/relay/prepare" && relay) {
          expect(request.headers.authorization).toMatch(/^Bearer /);
          response.writeHead(isRelayPreparationError(relay) ? 503 : 200, {
            "content-type": "application/json",
          });
          response.end(JSON.stringify(relay));
          return;
        }
        if (request.url === "/api/tailnet/status" && tailnet) {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify(tailnet));
          return;
        }
        if (request.url === "/.well-known/supaterm/environment") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify(testDescriptor));
          return;
        }
        response.writeHead(404);
        response.end();
      });
      server.listen(0, host, () => resume(Effect.succeed(server)));
    }),
    (server) => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        return Effect.die(new Error("Expected a TCP address"));
      }
      return run(`http://${host === "::1" ? "[::1]" : host}:${String(address.port)}`);
    },
    (server) => Effect.sync(() => server.close()),
  );

describe("supaterm pair", () => {
  it.effect("activates an idle relay by default before printing its first pairing URL", () => {
    const relay = {
      relayEndpoint: `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`,
      relayUrl: "wss://custom-relay.invalid",
    };
    return withDescriptorServer(
      (origin) =>
        Effect.gen(function* () {
          const baseDir = NodeFS.mkdtempSync(
            NodePath.join(NodeOS.tmpdir(), "supaterm-pair-relay-test-"),
          );
          yield* persistServerRuntimeState({
            path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
            state: yield* makePersistedServerRuntimeState({
              config: { host: "127.0.0.1", devUrl: undefined },
              port: Number(new URL(origin).port),
            }),
          });
          const output = yield* captureStdout(runCli(["pair", "--base-dir", baseDir]));
          assert.include(output, `Pairing URL: ${relay.relayEndpoint}pair#token=`);
          assert.include(output, `relay=${encodeURIComponent(relay.relayUrl)}`);
          const sessions = yield* captureStdout(
            runCli(["auth", "session", "list", "--base-dir", baseDir, "--json"]),
          );
          expect(JSON.parse(sessions)).toEqual([]);
        }),
      relay,
    ).pipe(Effect.provide(NodeServices.layer));
  });
  it.effect.each(["off", "invalid-url", "superseded", "timeout", "unavailable"] as const)(
    "suggests direct pairing when relay preparation fails: %s",
    (reason) =>
      withDescriptorServer(
        (origin) =>
          provideCliTestLayers(
            Effect.gen(function* () {
              const baseDir = NodeFS.mkdtempSync(
                NodePath.join(NodeOS.tmpdir(), "supaterm-pair-relay-failure-test-"),
              );
              yield* persistServerRuntimeState({
                path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
                state: yield* makePersistedServerRuntimeState({
                  config: { host: "127.0.0.1", devUrl: undefined },
                  port: Number(new URL(origin).port),
                }),
              });

              const error = yield* runCli(["pair", "--base-dir", baseDir]).pipe(Effect.flip);

              expect(error).toMatchObject({
                _tag: reason === "off" ? "PublicRelayOffError" : "RelayPreparationError",
              });
              expect(yield* TestConsole.errorLines).toContain(
                "Pass --no-relay to pair directly instead.",
              );
              assert.notInclude((yield* TestConsole.logLines).join("\n"), "Pairing URL:");
              for (const group of ["pairing", "session"]) {
                const listed = yield* captureStdout(
                  runCli(["auth", group, "list", "--base-dir", baseDir, "--json"]),
                );
                expect(JSON.parse(listed)).toEqual([]);
              }
            }),
          ),
        new RelayPreparationError({ reason }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );

  // The MagicDNS probe fails whenever the host cannot reach its own *.ts.net name,
  // so it cannot be what decides that the port is free.
  it.effect("pairs directly without activating relay with --no-relay", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "supaterm-pair-test-"));
        const port = Number(new URL(origin).port);
        const statePath = NodePath.join(baseDir, "userdata", "server-runtime.json");
        yield* persistServerRuntimeState({
          path: statePath,
          state: yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port,
          }),
        });

        const output = yield* captureStdout(runCli(["pair", "--no-relay", "--base-dir", baseDir]));

        assert.include(output, `Pairing with pair-test (${origin})`);
        assert.include(output, `Pairing URL: ${origin}/pair#token=`);
        assert.isTrue(output.includes("█") || output.includes("▀") || output.includes("▄"));
        assert.include(output, "only reachable from this machine");

        const token = /#token=([A-Z2-9]+)/.exec(output)?.[1];
        assert.isString(token);
        assert.include(output, `App link: ${buildPairingAppLink(`${origin}/pair#token=${token}`)}`);

        const listed = yield* captureStdout(
          runCli(["auth", "pairing", "list", "--base-dir", baseDir, "--json"]),
        );
        const credentials = JSON.parse(listed) as ReadonlyArray<{
          readonly label?: string;
          readonly scopes: ReadonlyArray<string>;
        }>;
        assert.equal(credentials.length, 1);
        assert.equal(credentials[0]?.label, "supaterm pair");
        assert.deepEqual(credentials[0]?.scopes, AuthStandardClientScopes);
      }),
    ).pipe(
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Effect.provideService(HostProcess.Environment, {
        ...process.env,
        [SERVICE_LAUNCHER_CONTEXT_ENV]: JSON.stringify({
          protocol: SERVICE_LAUNCHER_PROTOCOL,
          childVersion: packageJson.version,
        }),
      }),
      Effect.provideService(ServiceLauncherClient.ServiceLauncherHostProcess, {
        connected: false,
        send: () => false,
        on: () => undefined,
        off: () => undefined,
      }),
    ),
  );

  it.effect("mints a pairing grant with only the selected scopes", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-pair-scopes-test-"),
        );
        yield* persistServerRuntimeState({
          path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
          state: yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port: Number(new URL(origin).port),
          }),
        });

        yield* captureStdout(
          runCli([
            "pair",
            "--no-relay",
            "--base-dir",
            baseDir,
            "--scope",
            "orchestration:read",
            "--scope",
            "terminal:read",
            "--scope",
            "orchestration:read",
          ]),
        );
        const listed = yield* captureStdout(
          runCli(["auth", "pairing", "list", "--base-dir", baseDir, "--json"]),
        );
        const credentials = JSON.parse(listed) as ReadonlyArray<{
          readonly scopes: ReadonlyArray<string>;
        }>;
        assert.lengthOf(credentials, 1);
        assert.deepEqual(credentials[0]?.scopes, ["orchestration:read", "terminal:read"]);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("pairs through the recorded dev web URL for dev servers", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-pair-dev-test-"),
        );
        const port = Number(new URL(origin).port);
        const statePath = NodePath.join(baseDir, "dev", "server-runtime.json");
        yield* persistServerRuntimeState({
          path: statePath,
          state: yield* makePersistedServerRuntimeState({
            config: { host: undefined, devUrl: new URL("http://localhost:5733") },
            port,
          }),
        });

        const output = yield* captureStdout(runCli(["pair", "--no-relay", "--base-dir", baseDir]));

        assert.include(output, "Pairing URL: http://localhost:5733/pair#token=");
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect.each([
    { label: "default relay", flags: [] },
    { label: "Tailscale", flags: ["--tailscale"] },
    { label: "Tailscale without relay", flags: ["--tailscale", "--no-relay"] },
  ])("accepts $label and directs to serve when no server is running", ({ flags }) =>
    Effect.gen(function* () {
      const baseDir = NodeFS.mkdtempSync(
        NodePath.join(NodeOS.tmpdir(), "supaterm-pair-none-test-"),
      );

      const error = yield* provideCliTestLayers(
        runCli(["pair", ...flags, "--base-dir", baseDir]).pipe(Effect.flip),
      );

      const rendered = String(
        typeof error === "object" && error !== null && "cause" in error ? error.cause : error,
      );
      assert.include(rendered, "No running Supaterm server found.");
      assert.include(rendered, `serve --base-dir ${baseDir}`);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("rejects --relay because relay is already the default", () =>
    Effect.gen(function* () {
      const baseDir = NodeFS.mkdtempSync(
        NodePath.join(NodeOS.tmpdir(), "supaterm-pair-relay-flag-test-"),
      );
      const error = yield* runCli(["pair", "--relay", "--base-dir", baseDir]).pipe(
        Effect.provide(layerCliRuntime),
        Effect.flip,
      );

      if (!CliError.isCliError(error) || error._tag !== "ShowHelp") {
        assert.fail(`Expected ShowHelp, got ${String(error)}`);
      }
      expect(error.errors[0]).toMatchObject({ _tag: "UnrecognizedOption", option: "--relay" });
    }),
  );

  // Minting opens the server's database with this build's migrations.
  it.effect("refuses a server from another build before opening its database", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-pair-version-test-"),
        );
        const state = yield* makePersistedServerRuntimeState({
          config: { host: "127.0.0.1", devUrl: undefined },
          port: Number(new URL(origin).port),
        });
        yield* persistServerRuntimeState({
          path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
          state: { ...state, serverVersion: "0.0.1-older" },
        });

        const error = yield* provideCliTestLayers(
          runCli(["pair", "--no-relay", "--base-dir", baseDir]).pipe(Effect.flip),
        );

        assert.instanceOf(error, CliServerVersionMismatchError);
        assert.isFalse(NodeFS.existsSync(NodePath.join(baseDir, "userdata", "statev2.sqlite")));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("ignores runtime state whose recorded pid is no longer alive", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm pair pid test-"),
        );
        const statePath = NodePath.join(baseDir, "userdata", "server-runtime.json");
        const state = yield* makePersistedServerRuntimeState({
          config: { host: "127.0.0.1", devUrl: undefined },
          port: Number(new URL(origin).port),
        });
        yield* persistServerRuntimeState({
          path: statePath,
          state: { ...state, pid: 4_194_305 },
        });

        const error = yield* provideCliTestLayers(
          runCli(["pair", "--base-dir", baseDir]).pipe(Effect.flip),
        );

        const rendered = String(
          typeof error === "object" && error !== null && "cause" in error ? error.cause : error,
        );
        assert.include(rendered, "No running Supaterm server found.");
        const { command } = yield* resolveHostCliCommand("serve", ["--base-dir", baseDir]);
        assert.include(rendered, `Start one with \`${command}\`.`);
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // regression: minting opens the target database with this checkout's
  // migrations, so a worktree must never fall back to the live install.
  it.effect("does not fall back to the shared home from a linked worktree", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const root = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-pair-worktree-test-"),
        );
        const worktree = NodePath.join(root, "worktree");
        NodeFS.mkdirSync(worktree);
        NodeFS.writeFileSync(
          NodePath.join(worktree, ".git"),
          `gitdir: ${NodePath.join(root, "repo", ".git", "worktrees", "worktree")}\n`,
        );
        const sharedHome = NodePath.join(root, "shared");
        yield* persistServerRuntimeState({
          path: NodePath.join(sharedHome, "userdata", "server-runtime.json"),
          state: yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port: Number(new URL(origin).port),
          }),
        });

        const entry = NodePath.join(worktree, "apps", "server", "src", "bin.ts");
        NodeFS.mkdirSync(NodePath.dirname(entry), { recursive: true });
        NodeFS.writeFileSync(entry, "");

        const error = yield* provideCliTestLayers(
          runCli(["pair"]).pipe(
            Effect.provideService(HostProcess.WorkingDirectory, worktree),
            Effect.provideService(HostProcess.Arguments, [process.execPath, entry]),
            Effect.provide(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: { SUPATERM_HOME: sharedHome } })),
            ),
            Effect.flip,
          ),
        );

        assert.include(String(error), "No running Supaterm server found.");
        assert.include(String(error), "pass --base-dir");
        assert.notInclude(String(error), sharedHome);
        assert.deepEqual(NodeFS.readdirSync(NodePath.join(sharedHome, "userdata")), [
          "server-runtime.json",
        ]);
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Without the capability `tailscale serve` blocks on an enablement URL, so
  // pairing must stop at status instead of spawning it.
  it.effect("refuses --tailscale when the policy keeps clients local", () =>
    withDescriptorServer((origin) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-pair-policy-test-"),
        );
        const policyPath = NodePath.join(baseDir, "policy.json");
        NodeFS.writeFileSync(
          policyPath,
          JSON.stringify({
            schemaVersion: 1,
            organization: "Example Corp",
            limits: { clients: ["desktop", "local-browser"] },
          }),
        );
        yield* persistServerRuntimeState({
          path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
          state: yield* makePersistedServerRuntimeState({
            config: { host: "127.0.0.1", devUrl: undefined },
            port: Number(new URL(origin).port),
          }),
        });

        const error = yield* provideCliTestLayers(
          runCli(["pair", "--base-dir", baseDir, "--tailscale"]).pipe(
            Effect.provideService(
              ChildProcessSpawner.ChildProcessSpawner,
              ChildProcessSpawner.make(() => Effect.die("tailscale must not run")),
            ),
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({ env: { SUPATERM_DEV_MANAGED_POLICY_PATH: policyPath } }),
              ),
            ),
            Effect.flip,
          ),
        );

        assert.include(
          String(error),
          "Example Corp's policy does not allow remote clients, so this server cannot pair over Tailscale.",
        );
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect.each([
    [{ state: "needs-login", loginReady: false }, "Built-in Tailscale has no HTTPS address yet."],
    [
      {
        state: "running",
        dnsName: "studio.tail.ts.net",
        addresses: ["100.64.0.9"],
        owner: { type: "user", login: "ada@example.com", displayName: "Ada" },
        https: "ready",
        keyExpiry: null,
        health: [],
      },
      "Pairing URL: https://studio.tail.ts.net/pair#token=",
    ],
  ] as const)(
    "pairs over built-in Tailscale only once it has an HTTPS address (%#)",
    ([status, expected]) =>
      withDescriptorServer(
        (origin) =>
          Effect.gen(function* () {
            const baseDir = NodeFS.mkdtempSync(
              NodePath.join(NodeOS.tmpdir(), "supaterm-pair-ts-test-"),
            );
            yield* persistServerRuntimeState({
              path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
              state: yield* makePersistedServerRuntimeState({
                config: { host: "127.0.0.1", devUrl: undefined },
                port: Number(new URL(origin).port),
              }),
            });

            const output = yield* captureStdout(
              runCli(["pair", "--base-dir", baseDir, "--tailscale"]).pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  ChildProcessSpawner.make(() => Effect.die("tailscale must not run")),
                ),
              ),
            ).pipe(Effect.catch((error) => Effect.succeed(String(error))));

            assert.include(output, expected);
          }),
        undefined,
        "127.0.0.1",
        status,
      ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});

describe("auth session revoke", () => {
  // Nothing listens on the recorded port; `server` stubs what fetch meets there instead.
  it.effect.each([
    {
      label: "goes through a running server, which closes open connections",
      recorded: true,
      lockHeld: false,
      server: "answers",
      outcome: "revoked by server",
    },
    {
      label: "writes the database when no server runs",
      recorded: false,
      lockHeld: false,
      server: "none",
      outcome: "revoked locally",
    },
    {
      label: "writes the database when the recorded server has stopped",
      recorded: true,
      lockHeld: false,
      server: "none",
      outcome: "revoked locally",
    },
    {
      label: "changes nothing when a running server refuses the connection",
      recorded: true,
      lockHeld: true,
      server: "none",
      outcome: "RunningServerUnreachableError",
    },
    {
      label: "does not repeat a change locally when the server stops replying mid-request",
      recorded: true,
      lockHeld: false,
      server: "hangs",
      outcome: "RunningServerNoReplyError",
    },
    {
      label: "does not repeat a change locally when the server answers with an error",
      recorded: true,
      lockHeld: false,
      server: "fails",
      outcome: "HttpClientError",
    },
  ] as const)("$label", ({ recorded, lockHeld, server, outcome }) =>
    provideCliTestLayers(
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-cli-revoke-test-"),
        );
        const statePath = NodePath.join(baseDir, "userdata", "server-runtime.json");
        const issued = JSON.parse(
          yield* captureStdout(
            runCli(["auth", "session", "issue", "--base-dir", baseDir, "--json"]),
          ),
        ) as { readonly sessionId: string };
        if (recorded) {
          // A port just released has no listener, so connecting to it is refused.
          const port = yield* (yield* NetService.NetService).reserveLoopbackPort("127.0.0.1");
          yield* persistServerRuntimeState({
            path: statePath,
            // An owner id skips the legacy liveness probe, so only the lock decides.
            state: {
              ...baseState,
              pid: process.pid,
              ownerId: "test-owner",
              port,
              origin: `http://127.0.0.1:${port}`,
            },
          });
        }
        if (lockHeld) {
          yield* ServerOwnership.acquireServerOwnership(statePath).pipe(
            Effect.provide(ProcessRunner.layer),
          );
        }

        const requests: Array<{ readonly path: string; readonly body: unknown }> = [];
        const requestStarted = Promise.withResolvers<void>();
        const fetch: typeof globalThis.fetch | undefined =
          server === "answers" || server === "fails"
            ? async (input, init) => {
                requests.push({
                  path: new URL(String(input)).pathname,
                  body: JSON.parse(String(init?.body)),
                });
                return server === "answers"
                  ? Response.json({ revoked: true })
                  : new Response(null, { status: 502 });
              }
            : server === "hangs"
              ? (_input, init) => {
                  requestStarted.resolve();
                  return new Promise((_resolve, reject) =>
                    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
                  );
                }
              : undefined;
        const revoke = runCli([
          "auth",
          "session",
          "revoke",
          "--base-dir",
          baseDir,
          issued.sessionId,
        ]);
        const running = yield* (
          fetch === undefined
            ? revoke
            : revoke.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch))
        ).pipe(Effect.exit, Effect.forkChild);
        if (server === "hangs") {
          yield* Effect.promise(() => requestStarted.promise);
          yield* TestClock.adjust("30 seconds");
        }
        const exit = yield* Fiber.join(running);
        const listed = JSON.parse(
          yield* captureStdout(
            runCli(["auth", "session", "list", "--base-dir", baseDir, "--json"]),
          ),
        ) as ReadonlyArray<{ readonly sessionId: string }>;

        assert.deepEqual(
          requests,
          server === "answers" || server === "fails"
            ? [{ path: "/api/auth/clients/revoke", body: { sessionId: issued.sessionId } }]
            : [],
        );
        if (outcome === "revoked by server" || outcome === "revoked locally") {
          assert.isTrue(Exit.isSuccess(exit));
        } else {
          assert.include(Cause.pretty(Exit.isFailure(exit) ? exit.cause : Cause.empty), outcome);
        }
        // The stub server revokes nothing, and the CLI's own session is gone either way.
        assert.deepEqual(
          listed.map((session) => session.sessionId),
          outcome === "revoked locally" ? [] : [issued.sessionId],
        );
      }).pipe(Effect.scoped),
    ),
  );
});

describe("auth scope options", () => {
  it.effect.each([
    { group: "pairing", action: "create" },
    { group: "session", action: "issue" },
  ] as const)(
    "issues and persists only the selected scopes for auth $group $action",
    ({ group, action }) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-cli-auth-scopes-test-"),
        );
        const output = yield* captureStdout(
          runCli([
            "auth",
            group,
            action,
            "--base-dir",
            baseDir,
            "--json",
            "--scope",
            "orchestration:read",
            "--scope",
            "access:read",
            "--scope",
            "orchestration:read",
          ]),
        );
        const issued = JSON.parse(output) as { readonly scopes: ReadonlyArray<string> };
        const listOutput = yield* captureStdout(
          runCli(["auth", group, "list", "--base-dir", baseDir, "--json"]),
        );
        const listed = JSON.parse(listOutput) as ReadonlyArray<{
          readonly scopes: ReadonlyArray<string>;
        }>;

        assert.deepEqual(issued.scopes, ["orchestration:read", "access:read"]);
        assert.lengthOf(listed, 1);
        assert.deepEqual(listed[0]?.scopes, issued.scopes);
      }),
  );

  it.effect.each(
    [["pair"], ["auth", "pairing", "create"], ["auth", "session", "issue"]].map((command) => ({
      command,
      label: command.join(" "),
    })),
  )("rejects invalid scopes before running $label", ({ command }) =>
    Effect.gen(function* () {
      const error = yield* runCli([
        ...command,
        "--scope",
        "orchestration:read",
        "--scope",
        "admin",
      ]).pipe(Effect.provide(layerCliRuntime), Effect.flip);

      if (!CliError.isCliError(error) || error._tag !== "ShowHelp") {
        assert.fail(`Expected ShowHelp, got ${String(error)}`);
      }
      assert.deepEqual(error.commandPath, ["supaterm", ...command]);
      const scopeError = error.errors[0];
      if (scopeError?._tag !== "InvalidValue") {
        assert.fail(`Expected InvalidValue, got ${String(scopeError?._tag)}`);
      }
      assert.equal(scopeError.option, "scope");
      assert.equal(scopeError.value, "admin");
    }),
  );
});

describe("auth pairing create --base-url", () => {
  it.effect.each(["192.168.1.5:3773", "localhost:3773", "ftp://localhost:3773"])(
    "rejects %s before issuing a token",
    (baseUrl) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-cli-base-url-test-"),
        );
        const error = yield* runCli([
          "auth",
          "pairing",
          "create",
          "--base-dir",
          baseDir,
          "--base-url",
          baseUrl,
        ]).pipe(Effect.provide(layerCliRuntime), Effect.flip);

        if (!CliError.isCliError(error) || error._tag !== "ShowHelp") {
          assert.fail(`Expected ShowHelp, got ${String(error)}`);
        }
        const flagError = error.errors[0];
        if (flagError?._tag !== "InvalidValue") {
          assert.fail(`Expected InvalidValue, got ${String(flagError?._tag)}`);
        }
        assert.equal(flagError.option, "base-url");
        assert.equal(flagError.value, baseUrl);

        const listOutput = yield* captureStdout(
          runCli(["auth", "pairing", "list", "--base-dir", baseDir, "--json"]),
        );
        assert.deepEqual(JSON.parse(listOutput), []);
      }),
  );

  it.effect.each(["http://192.168.1.5:3773", "https://example.com", "http:localhost:3773"])(
    "prints a pair URL for %s",
    (baseUrl) =>
      Effect.gen(function* () {
        const baseDir = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "supaterm-cli-base-url-test-"),
        );
        const output = yield* captureStdout(
          runCli([
            "auth",
            "pairing",
            "create",
            "--base-dir",
            baseDir,
            "--base-url",
            baseUrl,
            "--json",
          ]),
        );
        const issued = JSON.parse(output) as {
          readonly credential: string;
          readonly pairUrl: string;
        };

        assert.equal(issued.pairUrl, `${new URL(baseUrl).origin}/pair#token=${issued.credential}`);
      }),
  );
});

describe("scripted auth output", () => {
  it.effect.each(
    [
      ["auth", "session", "issue", "--token-only"],
      ["auth", "session", "list", "--json"],
      ["auth", "pairing", "list", "--json"],
    ].map((command) => ({ command, label: command.join(" ") })),
  )("prints only the result for $label after removing an abandoned upload", ({ command }) =>
    Effect.gen(function* () {
      const baseDir = NodeFS.mkdtempSync(
        NodePath.join(NodeOS.tmpdir(), "supaterm-cli-quiet-test-"),
      );
      const attachmentsDir = NodePath.join(baseDir, "userdata", "attachments");
      NodeFS.mkdirSync(attachmentsDir, { recursive: true });
      // An abandoned upload makes config resolution log that it removed it.
      const abandoned = NodePath.join(attachmentsDir, "abandoned.part");
      NodeFS.writeFileSync(abandoned, "");
      const jan2020Seconds = 1_577_836_800;
      NodeFS.utimesSync(abandoned, jan2020Seconds, jan2020Seconds);
      // The sweep reads Clock, so a week past the upload's mtime makes it expired.
      yield* TestClock.setTime((jan2020Seconds + 7 * 24 * 60 * 60) * 1000);

      const lines = yield* provideCliTestLayers(
        Effect.gen(function* () {
          yield* runCli([...command, "--base-dir", baseDir]);
          return yield* TestConsole.logLines;
        }),
      );

      assert.isFalse(NodeFS.existsSync(abandoned));
      assert.lengthOf(lines, 1);
      const output = String(lines[0]);
      if (command.includes("--json")) {
        assert.deepEqual(JSON.parse(output), []);
      } else {
        assert.match(output.trim(), /^[\w-]+\.[\w-]+/);
      }
    }),
  );
});
