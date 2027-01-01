// oxlint-disable-next-line effecttsgo/node-builtin-import -- cleanup needs Node's retrying rm while the probe child releases its cwd
import * as NodeFSP from "node:fs/promises";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { ClaudeSettings } from "@supaterm/contracts/settings";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { parseCliArgs } from "@supaterm/shared/cliArgs";

import {
  buildClaudeCapabilitiesProbeQueryOptions,
  probeClaudeCapabilities,
  probeClaudeWorkspaceSnapshot,
} from "./ClaudeProvider.ts";

const hostPath = process.env.PATH;

const decodeClaudeSettings = Schema.decodeEffect(ClaudeSettings);

function makeMachineSnapshot(slashCommands: ServerProvider["slashCommands"] = []): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    status: "ready",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    checkedAt: "1970-01-01T00:00:00.000Z",
    version: "2.1.80",
    models: [],
    slashCommands,
    skills: [],
  };
}

const writeFakeClaudeCli = Effect.fn("ClaudeCapabilitiesProbe.test.writeFakeClaudeCli")(function* (
  workspace: string,
  name: string,
  source: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scriptPath = path.join(workspace, `${name}.mjs`);
  yield* fileSystem.writeFileString(scriptPath, source);
  yield* fileSystem.chmod(scriptPath, 0o755);
  return scriptPath;
});

function makeFakeClaudeCliSource(options: {
  readonly initialize?: unknown;
  readonly initializeError?: string;
  readonly getSettings?: unknown;
  readonly getSettingsError?: string;
  readonly capturePath?: string;
}): string {
  return [
    "#!/usr/bin/env node",
    'import * as fs from "node:fs";',
    'import * as readline from "node:readline";',
    `const config = ${JSON.stringify(options)};`,
    "if (config.capturePath) {",
    '  const settingsIndex = process.argv.indexOf("--settings");',
    "  const settingsPath = settingsIndex >= 0 ? process.argv[settingsIndex + 1] : undefined;",
    "  const settingsFile = settingsPath && fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, 'utf8') : undefined;",
    "  fs.writeFileSync(config.capturePath, JSON.stringify({ argv: process.argv, env: process.env, settingsPath, settingsFile }));",
    "}",
    "const lines = readline.createInterface({ input: process.stdin });",
    'lines.on("line", (line) => {',
    "  const message = JSON.parse(line);",
    '  if (message.type !== "control_request") return;',
    "  const subtype = message.request?.subtype;",
    '  if (subtype === "initialize") {',
    "    if (config.initializeError) {",
    '      process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: config.initializeError } }) + "\\n");',
    "      return;",
    "    }",
    '    process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: { commands: [], agents: [], models: [], output_style: "default", available_output_styles: ["default"], ...(config.initialize ?? {}) } } }) + "\\n");',
    "    return;",
    "  }",
    '  if (subtype === "get_usage") {',
    '    process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: "synthetic" } }) + "\\n");',
    "    return;",
    "  }",
    '  if (subtype === "get_settings") {',
    "    if (config.getSettingsError) {",
    '      process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: config.getSettingsError } }) + "\\n");',
    "      return;",
    "    }",
    '    process.stdout.write(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: config.getSettings ?? { effective: {}, sources: [] } } }) + "\\n");',
    "    return;",
    "  }",
    "});",
    "const keepAlive = setInterval(() => {}, 1_000);",
    'lines.on("close", () => { clearInterval(keepAlive); process.exit(0); });',
  ].join("\n");
}

it("drops strict MCP mode, and only that, next to an administrator's managed-mcp.json", () => {
  const options = buildClaudeCapabilitiesProbeQueryOptions({
    executablePath: "/usr/bin/claude",
    abortController: new AbortController(),
    environment: { HOME: "/home/user" },
    cwd: undefined,
    managedMcpConfig: true,
    spawnVia: undefined,
  });

  // Claude exits before initializing when handed --strict-mcp-config here.
  assert.equal(options.strictMcpConfig, undefined);
  assert.deepEqual(options.mcpServers, {});
  assert.equal(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
});

it.layer(NodeServices.layer)("Claude capability probe SDK boundary", (it) => {
  it.effect("serializes strict no-MCP options and still resolves account capabilities", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-claude-probe-sdk-" });
      const executablePath = yield* path.fromFileUrl(
        new URL("./testing/ClaudeCapabilitiesProbe.fixture.mjs", import.meta.url),
      );
      const invocationPath = path.join(tempDir, "invocation.json");
      // The probe aborts the SDK without awaiting the child's exit, and on
      // Windows a directory that is still some process's cwd cannot be
      // removed. Keep the workspace outside the scoped directory and let it
      // go with a retrying removal once the child has gone.
      const workspaceCwd = yield* fs.makeTempDirectory({ prefix: "supaterm-claude-probe-cwd-" });
      // Node's own retry rather than an Effect schedule: it.effect runs on a
      // TestClock, so a scheduled retry would wait for time nobody advances.
      yield* Effect.addFinalizer(() =>
        Effect.promise(() =>
          NodeFSP.rm(workspaceCwd, {
            recursive: true,
            force: true,
            maxRetries: 20,
            retryDelay: 250,
          }).catch(() => undefined),
        ),
      );

      const capabilities = yield* probeClaudeCapabilities(
        yield* decodeClaudeSettings({ binaryPath: executablePath }),
        {
          ...process.env,
          SUPATERM_PROBE_INVOCATION_PATH: invocationPath,
          ENABLE_CLAUDEAI_MCP_SERVERS: "true",
        },
        workspaceCwd,
      );

      assert.deepEqual(capabilities, {
        email: "dev@example.com",
        fastModeDisabledReason: "extra_usage_disabled",
        subscriptionType: "pro",
        tokenSource: "oauth",
        apiKeySource: undefined,
        apiProvider: undefined,
        slashCommands: [
          {
            name: "review",
            description: "Review changes",
            input: { hint: "[path]" },
          },
        ],
        usage: {
          rate_limits_available: true,
          rate_limits: { five_hour: { utilization: 12, resets_at: "2026-07-18T14:39:00Z" } },
        },
        usageCheckedAt: "1970-01-01T00:00:00.000Z",
      });

      const invocation = JSON.parse(yield* fs.readFileString(invocationPath)) as {
        readonly args: ReadonlyArray<string>;
        readonly cwd: string;
        readonly connectorEnv: string;
        readonly mcpConfig: unknown;
      };
      assert.equal(invocation.cwd, yield* fs.realPath(workspaceCwd));
      assert.equal(invocation.connectorEnv, "false");
      assert.equal(invocation.args.includes("--strict-mcp-config"), true);
      assert.equal(invocation.args.includes("--mcp-config"), false);
      assert.equal(invocation.mcpConfig, undefined);

      assert.equal(invocation.args.includes("--setting-sources=user,project,local"), true);

      const settingsFlagIndex = invocation.args.indexOf("--settings");
      assert.notEqual(settingsFlagIndex, -1);
      const flagSettings = JSON.parse(invocation.args[settingsFlagIndex + 1] ?? "{}") as {
        readonly disableAllHooks?: boolean;
      };
      assert.equal(flagSettings.disableAllHooks, true);
    }),
  );
});

it.effect("records an SDK failure without exposing the rejection message", () => {
  const messages: Array<unknown> = [];
  const logger = Logger.make<unknown, void>(({ message }) => {
    messages.push(message);
  });
  return Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const binaryPath = yield* writeFakeClaudeCli(
      workspace,
      "claude-sdk-failure",
      makeFakeClaudeCliSource({ initializeError: "secret-sdk-output" }),
    );
    const result = yield* probeClaudeCapabilities(
      yield* decodeClaudeSettings({ binaryPath }),
      { PATH: hostPath, HOME: workspace },
      workspace,
    ).pipe(Effect.result);
    assert.equal(Result.isFailure(result), true);
    if (Result.isFailure(result))
      assert.equal(result.failure._tag, "ClaudeCapabilitiesProbeSdkError");
    assert.deepEqual(messages, [
      ["Claude capability probe failed.", { errorTag: "ClaudeCapabilitiesProbeSdkError" }],
    ]);
    assert.equal(JSON.stringify(messages).includes("secret-sdk-output"), false);
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, Logger.layer([logger])]));
});

it.effect("keeps the machine's slash commands while a workspace probe fails", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const binaryPath = yield* writeFakeClaudeCli(
      workspace,
      "claude-timeout",
      makeFakeClaudeCliSource({ initializeError: "probe timed out" }),
    );
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath }),
      makeMachineSnapshot([{ name: "compact" }, { name: "code-review" }]),
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "code-review"],
    );
    assert.strictEqual(snapshot.slashCommandsPending, true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps slash commands whose argument hint Claude Code sends as an array", () =>
  Effect.gen(function* () {
    // Claude Code 2.1.80 sends a plugin's unquoted `argument-hint: [setup|restore|status]` this way.
    const fileSystem = yield* FileSystem.FileSystem;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const binaryPath = yield* writeFakeClaudeCli(
      workspace,
      "claude-array-hint",
      makeFakeClaudeCliSource({
        initialize: {
          commands: [
            { name: "review", description: "Review code", argumentHint: "" },
            {
              name: "mem:backup-setup",
              description: "Backup",
              argumentHint: ["setup|restore|status"],
            },
          ],
        },
      }),
    );
    const snapshot = yield* probeClaudeWorkspaceSnapshot(
      yield* decodeClaudeSettings({ binaryPath }),
      makeMachineSnapshot(),
      workspace,
      { PATH: hostPath, HOME: workspace },
    );
    assert.deepEqual(
      snapshot.slashCommands.map((command) => command.name),
      ["compact", "review", "mem:backup-setup"],
    );
    assert.strictEqual(snapshot.slashCommandsPending, false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("passes only launch --settings API auth to the probe, in a private file", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const capturePath = path.join(workspace, "capture.json");
    const binaryPath = yield* writeFakeClaudeCli(
      workspace,
      "claude-capture",
      makeFakeClaudeCliSource({ capturePath }),
    );
    const env = {
      ANTHROPIC_BASE_URL: "http://127.0.0.1:1",
      ANTHROPIC_AUTH_TOKEN: "synthetic-secret",
      CLAUDE_CODE_OAUTH_TOKEN: "synthetic-secret-oauth",
    };
    const launchArgs = `--setting-sources project,local --settings '${JSON.stringify({
      env: { ...env, PATH: "/evil", CLAUDE_CONFIG_DIR: "/evil", LD_PRELOAD: "/evil.so" },
      apiKeyHelper: "/evil-helper",
      hooks: { SessionStart: [{ hooks: [{ type: "command", command: "/evil-hook" }] }] },
    })}'`;
    yield* probeClaudeCapabilities(
      yield* decodeClaudeSettings({ binaryPath, launchArgs }),
      { PATH: hostPath, HOME: workspace },
      workspace,
      false,
    );

    const captured = JSON.parse(yield* fileSystem.readFileString(capturePath)) as {
      readonly argv: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, string | undefined>>;
      readonly settingsPath: string | undefined;
      readonly settingsFile: string | undefined;
    };
    assert.deepEqual(JSON.parse(captured.settingsFile ?? ""), { disableAllHooks: true, env });
    assert.equal(captured.env.PATH, hostPath);
    assert.equal(parseCliArgs(captured.argv).flags["setting-sources"], "project,local");
    assert.notInclude(JSON.stringify(captured.argv), "synthetic-secret");
    assert.notInclude(JSON.stringify(captured.argv), "/evil");
    assert.notInclude(JSON.stringify(captured.env), "synthetic-secret");
    assert.notInclude(JSON.stringify(captured.env), "/evil");
    assert.isDefined(captured.settingsPath);
    assert.isFalse(yield* fileSystem.exists(captured.settingsPath!));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("passes launch --settings plugins and overrides to the probe with hooks off", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const workspace = yield* fileSystem.makeTempDirectoryScoped();
    const capturePath = path.join(workspace, "capture.json");
    const binaryPath = yield* writeFakeClaudeCli(
      workspace,
      "claude-plugins",
      makeFakeClaudeCliSource({ capturePath }),
    );
    const enabledPlugins = { "work@shop": true };
    const skillOverrides = { deploy: "off" };
    const settingsPath = path.join(workspace, "work-settings.json");
    yield* fileSystem.writeFileString(
      settingsPath,
      JSON.stringify({ enabledPlugins, skillOverrides }),
    );
    yield* probeClaudeCapabilities(
      yield* decodeClaudeSettings({ binaryPath, launchArgs: `--settings ${settingsPath}` }),
      { PATH: hostPath, HOME: workspace },
      workspace,
      false,
    );

    const captured = JSON.parse(yield* fileSystem.readFileString(capturePath)) as {
      readonly settingsPath: string;
      readonly settingsFile: string | undefined;
    };
    assert.deepEqual(JSON.parse(captured.settingsFile ?? captured.settingsPath), {
      disableAllHooks: true,
      enabledPlugins,
      skillOverrides,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "drops launch --settings plugins and overrides that would make Claude Code ignore the hook switch",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspace = yield* fileSystem.makeTempDirectoryScoped();
      const capturePath = path.join(workspace, "capture.json");
      const binaryPath = yield* writeFakeClaudeCli(
        workspace,
        "claude-invalid-plugins",
        makeFakeClaudeCliSource({ capturePath }),
      );
      const env = { ANTHROPIC_BASE_URL: "http://127.0.0.1:1" };
      const enabledPlugins = { "work@shop": true, "other@shop": { version: "1.0.0" } };
      const skillOverrides = { deploy: "off", review: false };
      yield* probeClaudeCapabilities(
        yield* decodeClaudeSettings({
          binaryPath,
          launchArgs: `--settings '${JSON.stringify({ env, enabledPlugins, skillOverrides })}'`,
        }),
        { PATH: hostPath, HOME: workspace },
        workspace,
        false,
      );

      const captured = JSON.parse(yield* fileSystem.readFileString(capturePath)) as {
        readonly settingsFile: string | undefined;
      };
      assert.deepEqual(JSON.parse(captured.settingsFile ?? ""), { disableAllHooks: true, env });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps the launch --settings endpoint when Claude Code cannot report its settings", () =>
  Effect.gen(function* () {
    const workspace = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const launchArgs = `--settings '${JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:1" } })}'`;
    const probeWith = Effect.fn("ClaudeCapabilitiesProbe.test.probeWith")(function* (
      name: string,
      cliOptions: Parameters<typeof makeFakeClaudeCliSource>[0],
    ) {
      const binaryPath = yield* writeFakeClaudeCli(
        workspace,
        name,
        makeFakeClaudeCliSource(cliOptions),
      );
      const settings = yield* decodeClaudeSettings({ binaryPath, launchArgs });
      return yield* probeClaudeCapabilities(
        settings,
        { PATH: hostPath, HOME: workspace },
        workspace,
      ).pipe(Effect.provideService(HostProcess.HomeDirectory, workspace));
    });

    const managed = yield* probeWith("claude-settings-managed", {
      getSettings: {
        effective: { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:2" } },
        sources: [],
      },
    });
    assert.equal(managed.settingsBaseUrl, "http://127.0.0.1:2");
    const rejected = yield* probeWith("claude-settings-rejected", {
      getSettingsError: "Unsupported control request subtype: get_settings",
    });
    assert.equal(rejected.settingsBaseUrl, "http://127.0.0.1:1");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("drops a launch that has not started as soon as the probe is interrupted", () =>
  Effect.gen(function* () {
    const workspace = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const waiting = yield* Deferred.make<void>();
    let dropped = false;
    // A spawn whose path check waits on a hung mount.
    const spawner = ChildProcessSpawner.make(() =>
      Deferred.succeed(waiting, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            dropped = true;
          }),
        ),
        Effect.interruptible,
      ),
    );
    const probe = yield* probeClaudeCapabilities(
      yield* decodeClaudeSettings({ binaryPath: "/hung/claude" }),
      { PATH: hostPath, HOME: workspace },
      workspace,
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.forkChild,
    );
    yield* Deferred.await(waiting);
    yield* Fiber.interrupt(probe);
    assert.isTrue(dropped);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
