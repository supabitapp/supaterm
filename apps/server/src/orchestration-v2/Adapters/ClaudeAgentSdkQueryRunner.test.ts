// oxlint-disable effecttsgo/node-builtin-import -- the fake CLI and its leftover child are real processes.
import type * as ClaudeSdk from "@anthropic-ai/claude-agent-sdk";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, ProviderSessionId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { AgentScope } from "@supaterm/shared/AgentScope";
import * as MacAgentWorkers from "../../process/macAgentWorkers.ts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { ProviderEventLoggers } from "@supaterm/provider-core/server/ProviderEventLoggers";
import { makeProviderFailure } from "@supaterm/provider-core/server/failure";
import { signalProcessGroup } from "@supaterm/provider-core/server/processGroup";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Gateway from "../../mcp/McpGateway.ts";
import * as McpClientOAuth from "../../mcp/McpClientOAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import {
  ClaudeAgentSdkQueryRunner,
  type ClaudeAgentSdkBindings,
  type ClaudeAgentSdkQueryOpenInput,
  layerQueryRunner,
  makeClaudeDescendantPoll,
  makeLayerQueryRunner,
  spawnClaudeProcessGroup,
} from "./ClaudeAdapter.ts";

const FORK_SESSION_ID = "11111111-1111-4111-8111-111111111111";

const sessionEntry = (uuid: string, parentUuid: string | null, message: unknown) => ({
  type: parentUuid === null ? "user" : "assistant",
  uuid,
  parentUuid,
  sessionId: FORK_SESSION_ID,
  cwd: "/repo",
  isSidechain: false,
  timestamp: "2026-10-01T00:00:00.000Z",
  message,
});

const writeClaudeSession = Effect.fnUntraced(function* (
  configDir: string,
  entries: ReadonlyArray<unknown> = [
    sessionEntry("aaaaaaaa-0000-4000-8000-000000000001", null, { role: "user", content: "hello" }),
    sessionEntry("aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000001", {
      role: "assistant",
      content: [{ type: "text", text: "hi" }],
    }),
  ],
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectDir = path.join(configDir, "projects", "-repo");
  yield* fileSystem.makeDirectory(projectDir, { recursive: true });
  yield* fileSystem.writeFileString(
    path.join(projectDir, `${FORK_SESSION_ID}.jsonl`),
    entries.map((line) => JSON.stringify(line)).join("\n"),
  );
  return projectDir;
});

const makeTestQueryRunner = (sdk: ClaudeAgentSdkBindings = {}) =>
  makeLayerQueryRunner(sdk).pipe(
    Layer.provide(PortScanner.layerTest),
    Layer.provide(Layer.succeed(ProviderEventLoggers, { native: undefined, canonical: undefined })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

it.effect("forks a session stored under the instance's own CLAUDE_CONFIG_DIR", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const configDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-claude-fork-config-",
      });
      const projectDir = yield* writeClaudeSession(configDir);
      const hostConfigDir = (yield* HostProcess.Environment).CLAUDE_CONFIG_DIR;

      const runner = yield* ClaudeAgentSdkQueryRunner.pipe(Effect.provide(makeTestQueryRunner()));
      const forked = yield* runner.forkSession({
        sessionId: FORK_SESSION_ID,
        options: { dir: "/repo" },
        environment: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
        threadId: ThreadId.make("thread-fork-config-dir"),
        providerSessionId: ProviderSessionId.make("session-fork-config-dir"),
      });

      assert.notEqual(forked.sessionId, FORK_SESSION_ID);
      const transcript = yield* fileSystem.readFileString(
        path.join(projectDir, `${forked.sessionId}.jsonl`),
      );
      assert.include(transcript, '"content":"hello"');
      assert.include(transcript, '"text":"hi"');
      const inheritedHead = transcript
        .trim()
        .split("\n")
        .findLast((line) => line.includes('"type":"assistant"'))
        ?.match(/"uuid"\s*:\s*"([^"]+)"/)?.[1];
      assert.isString(inheritedHead);
      assert.equal(forked.headMessageId, inheritedHead);
      assert.equal((yield* HostProcess.Environment).CLAUDE_CONFIG_DIR, hostConfigDir);
    }),
  ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("finds a subagent's launch call under the instance's own CLAUDE_CONFIG_DIR", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const configDir = yield* fileSystem.makeTempDirectoryScoped({
        prefix: "supaterm-claude-subagent-config-",
      });
      const subagentsDir = path.join(
        yield* writeClaudeSession(configDir),
        FORK_SESSION_ID,
        "subagents",
      );
      yield* fileSystem.makeDirectory(subagentsDir, { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(subagentsDir, "agent-a1.jsonl"),
        JSON.stringify({
          ...sessionEntry("bbbbbbbb-0000-4000-8000-000000000001", null, {
            role: "user",
            content: "launch brief",
          }),
          isSidechain: true,
          agentId: "a1",
        }),
      );
      // Current CLIs record the launch call only in this sidecar, not in the transcript.
      yield* fileSystem.writeFileString(
        path.join(subagentsDir, "agent-a1.meta.json"),
        JSON.stringify({ agentType: "general-purpose", toolUseId: "toolu_launch" }),
      );

      const runner = yield* ClaudeAgentSdkQueryRunner.pipe(Effect.provide(makeTestQueryRunner()));
      const toolUseId = yield* runner.subagentLaunchToolUseId({
        sessionId: FORK_SESSION_ID,
        agentId: "a1",
        dir: "/repo",
        environment: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
        threadId: ThreadId.make("thread-subagent-config-dir"),
        providerSessionId: ProviderSessionId.make("session-subagent-config-dir"),
      });

      assert.equal(toolUseId, "toolu_launch");
    }),
  ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

const realQueryRunner = makeTestQueryRunner();

const resumedMcpQueryInput = {
  threadId: ThreadId.make("thread-restart-registration"),
  providerSessionId: ProviderSessionId.make("session-restart-registration"),
  options: {
    resume: FORK_SESSION_ID,
    model: "claude-sonnet-4-6",
    tools: [],
    permissionMode: "default",
    mcpServers: {
      supaterm: {
        type: "http",
        url: "http://localhost:3773/mcp",
        headers: { Authorization: "Bearer test-mcp-credential" },
      },
    },
  },
} satisfies ClaudeAgentSdkQueryOpenInput;

it.effect("resumes a session whose history exceeds the status-probe output limit", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const configDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "supaterm-claude-large-history-",
    });
    yield* writeClaudeSession(configDir, [
      sessionEntry("aaaaaaaa-0000-4000-8000-000000000001", null, {
        role: "user",
        content: "x".repeat(9 * 1024 * 1024),
      }),
    ]);
    const queryCalls: Array<Parameters<typeof ClaudeSdk.query>[0]> = [];
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: (input) => {
            queryCalls.push(input);
            return { close: () => {} } as unknown as ClaudeSdk.Query;
          },
        }),
      ),
    );
    const { mcpServers: _mcpServers, ...options } = resumedMcpQueryInput.options;
    const session = yield* runner.open({
      ...resumedMcpQueryInput,
      resume: true,
      options: { ...options, cwd: "/repo", env: { ...process.env, CLAUDE_CONFIG_DIR: configDir } },
    });
    yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));
    assert.equal(queryCalls.length, 1);
    assert.equal(queryCalls[0]?.options?.resume, FORK_SESSION_ID);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "reopens a stalled MCP registration with every server before delivering the resumed prompt",
  () =>
    Effect.gen(function* () {
      const input = {
        ...resumedMcpQueryInput,
        options: {
          ...resumedMcpQueryInput.options,
          mcpServers: {
            tracker: { type: "http", url: "http://localhost:3900/mcp/" },
            offline: { type: "http", url: "http://10.255.255.1:3900/mcp/" },
            ...resumedMcpQueryInput.options.mcpServers,
          },
        },
      } satisfies ClaudeAgentSdkQueryOpenInput;
      const registrationStarted = Promise.withResolvers<void>();
      const disposalStarted = Promise.withResolvers<void>();
      const finishDisposal = Promise.withResolvers<void>();
      const prompts: AsyncIterable<ClaudeSdk.SDKUserMessage>[] = [];
      const queryCalls: Array<Parameters<typeof ClaudeSdk.query>[0]> = [];
      let firstCloseCalls = 0;
      let secondCloseCalls = 0;
      const secondRegistrationCalls: Array<Record<string, ClaudeSdk.McpServerConfig>> = [];
      const firstRegistration = () => {
        registrationStarted.resolve();
        return new Promise<ClaudeSdk.McpSetServersResult>(() => {});
      };
      const secondRegistration = async (servers: Record<string, ClaudeSdk.McpServerConfig>) => {
        secondRegistrationCalls.push(servers);
        return {
          added: ["tracker", "offline", "supaterm"],
          removed: [],
          errors: { offline: "connection timed out" },
        };
      };
      const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
        Effect.provide(
          makeTestQueryRunner({
            query: (input) => {
              queryCalls.push(input);
              const { prompt } = input;
              assert.notTypeOf(prompt, "string");
              if (typeof prompt === "string") throw new Error("Expected streaming input");
              prompts.push(prompt);
              return {
                initializationResult: async () => ({}),
                setMcpServers: prompts.length === 1 ? firstRegistration : secondRegistration,
                close: () => {
                  if (prompts.length === 1) firstCloseCalls += 1;
                  else secondCloseCalls += 1;
                },
                [Symbol.asyncDispose]: async () => {
                  firstCloseCalls += 1;
                  disposalStarted.resolve();
                  await finishDisposal.promise;
                },
              } as unknown as ClaudeSdk.Query;
            },
          }),
        ),
      );
      const opening = yield* runner.open(input).pipe(Effect.forkChild);
      yield* Effect.promise(() => registrationStarted.promise);
      yield* TestClock.adjust("90 seconds");
      yield* Effect.promise(() => disposalStarted.promise);
      assert.equal(queryCalls.length, 1);
      finishDisposal.resolve();
      const session = yield* Fiber.join(opening);
      yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));

      assert.equal(firstCloseCalls, 1);
      assert.equal(secondCloseCalls, 0);
      assert.equal(queryCalls.length, 2);
      for (const call of queryCalls) {
        assert.equal(call.options?.resume, FORK_SESSION_ID);
        assert.isUndefined(call.options?.mcpServers);
      }
      assert.deepEqual(secondRegistrationCalls, [input.options.mcpServers]);
      assert.isUndefined(session.unavailableMcpServers);
      const message = {
        type: "user",
        message: { role: "user", content: "Continue where you left off." },
        parent_tool_use_id: null,
        session_id: FORK_SESSION_ID,
      } satisfies ClaudeSdk.SDKUserMessage;
      yield* session.offer(message);
      assert.isTrue((yield* Effect.promise(() => prompts[0]![Symbol.asyncIterator]().next())).done);
      const delivered = yield* Effect.promise(() => prompts[1]![Symbol.asyncIterator]().next());
      assert.deepEqual(delivered.value, message);
      assert.isFalse(delivered.done);
    }),
);

it.effect("drops the user's MCP servers when registration stalls on the retry too", () =>
  Effect.gen(function* () {
    const input = {
      ...resumedMcpQueryInput,
      options: {
        ...resumedMcpQueryInput.options,
        mcpServers: {
          offline: { type: "http", url: "http://10.255.255.1:3900/mcp/" },
          ...resumedMcpQueryInput.options.mcpServers,
        },
      },
    } satisfies ClaudeAgentSdkQueryOpenInput;
    const stalled = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const registrations: Array<Record<string, ClaudeSdk.McpServerConfig>> = [];
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: () => {
            const attempt = registrations.length;
            return {
              initializationResult: async () => ({}),
              setMcpServers: (servers: Record<string, ClaudeSdk.McpServerConfig>) => {
                registrations.push(servers);
                if (attempt === 2) {
                  return Promise.resolve({ added: ["supaterm"], removed: [], errors: {} });
                }
                stalled[attempt]!.resolve();
                return new Promise<ClaudeSdk.McpSetServersResult>(() => {});
              },
              close: () => {},
              [Symbol.asyncDispose]: async () => {},
            } as unknown as ClaudeSdk.Query;
          },
        }),
      ),
    );
    const opening = yield* runner.open(input).pipe(Effect.forkChild);
    for (const attempt of stalled) {
      yield* Effect.promise(() => attempt.promise);
      yield* TestClock.adjust("90 seconds");
    }
    const session = yield* Fiber.join(opening);
    yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));

    assert.deepEqual(registrations, [
      input.options.mcpServers,
      input.options.mcpServers,
      resumedMcpQueryInput.options.mcpServers,
    ]);
    assert.deepEqual(session.unavailableMcpServers, ["offline"]);
  }),
);

it.effect.each([
  { case: "a readable rule list", errors: undefined, readable: true },
  { case: "a settings file Claude skipped", errors: [{ file: "settings.json" }], readable: false },
])("reads Claude's permission rules only when no settings file was skipped: $case", (testCase) =>
  Effect.gen(function* () {
    const rules = [{ behavior: "deny" as const, rule: "mcp__probe__redeploy" }];
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: () =>
            ({
              close: () => {},
              request: async () => ({
                response:
                  "response" in testCase
                    ? testCase.response
                    : { state: { rules, errors: testCase.errors } },
              }),
            }) as unknown as ClaudeSdk.Query,
        }),
      ),
    );
    const { mcpServers: _mcpServers, ...options } = resumedMcpQueryInput.options;
    const session = yield* runner.open({ ...resumedMcpQueryInput, options });
    yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));
    const exit = yield* Effect.exit(session.listPermissionRules);
    if (testCase.readable) assert.deepEqual(exit, Exit.succeed(rules));
    else assert.isTrue(Exit.isFailure(exit));
  }),
);

it.effect.each([
  { account: { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN" }, expected: true },
  {
    account: { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiKeySource: "ANTHROPIC_API_KEY" },
    expected: false,
  },
  {
    account: { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiKeySource: "/login managed key" },
    expected: true,
  },
  { account: { tokenSource: "ANTHROPIC_AUTH_TOKEN" }, expected: false },
])("blames the OAuth token only when Claude uses it: $account", ({ account, expected }) =>
  Effect.gen(function* () {
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: () =>
            ({
              initializationResult: async () => ({ account }),
              close: () => {},
            }) as unknown as ClaudeSdk.Query,
        }),
      ),
    );
    const { mcpServers: _mcpServers, ...options } = resumedMcpQueryInput.options;
    const session = yield* runner.open({ ...resumedMcpQueryInput, options });
    assert.equal(yield* session.usesOAuthToken ?? Effect.succeed(false), expected);
  }).pipe(Effect.scoped),
);

it.effect("starts the next CLI of a session once the closed one has exited", () =>
  Effect.gen(function* () {
    const clis: Array<NodeEvents.EventEmitter & { pid: number | undefined }> = [];
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: ({ options }) => {
            const { signal } = new AbortController();
            options!.spawnClaudeCodeProcess!({ command: "claude", args: [], env: {}, signal });
            const init = { type: "system", subtype: "init", session_id: "cleared" };
            const answer = Promise.withResolvers<void>();
            answer.promise.catch(() => {});
            if (clis.length === 1) answer.reject(new Error("The first CLI rejects a Stop."));
            return {
              next: async () => ({ done: false, value: init }),
              interrupt: () => answer.promise,
              // The SDK rejects the interrupts that wait, and every later one.
              close: () => answer.reject(new Error("Query closed before response received")),
            } as unknown as ClaudeSdk.Query;
          },
        }),
      ),
    );
    const { mcpServers: _mcpServers, ...options } = resumedMcpQueryInput.options;
    const spawnClaudeCodeProcess = () => {
      const pid: number | undefined = Number.MAX_SAFE_INTEGER;
      const cli = Object.assign(new NodeEvents.EventEmitter(), { exitCode: null, pid });
      clis.push(cli);
      return cli as unknown as ClaudeSdk.SpawnedProcess;
    };
    const open = (resume: string) =>
      runner.open({
        ...resumedMcpQueryInput,
        options: { ...options, resume, spawnClaudeCodeProcess },
      });

    const closed = yield* open(FORK_SESSION_ID);
    // After `/clear` it writes the transcript of another session.
    yield* closed.messages.pipe(Stream.take(1), Stream.runDrain);
    // It goes on after a Stop that it rejects, so that Stop does not count.
    yield* Effect.flip(closed.interrupt);
    yield* closed.close;
    const next = yield* Effect.forkChild(open("cleared"));
    clis[0]!.emit("error", new Error("An aborted CLI still runs."));
    yield* TestClock.adjust("9 seconds");
    assert.lengthOf(clis, 1);
    clis[0]!.emit("exit", 0, null);
    const stopped = yield* Fiber.join(next);

    // From here on no CLI answers or exits. After a forced Stop the next one starts at once,
    // both while the Stop still waits and after a second Stop.
    const stop = yield* Effect.forkChild(Effect.flip(stopped.interrupt), {
      startImmediately: true,
    });
    yield* stopped.close;
    yield* Fiber.join(stop);
    yield* stopped.close;
    const stoppedTwice = yield* open("cleared");
    const firstStop = yield* stoppedTwice.interrupt.pipe(
      Effect.timeoutOption("10 seconds"),
      Effect.forkChild,
    );
    yield* TestClock.adjust("10 seconds");
    yield* Fiber.join(firstStop);
    yield* stoppedTwice.close;
    yield* Effect.flip(stoppedTwice.interrupt);
    yield* stoppedTwice.close;
    const hanging = yield* open("cleared");

    yield* hanging.close;
    const late = yield* Effect.forkChild(open("cleared"));
    yield* TestClock.adjust("10 seconds");
    yield* Fiber.join(late);
    // One wait is enough, for example when the open is retried or it is closed again.
    yield* hanging.close;
    const failed = yield* open("cleared");

    clis[5]!.pid = undefined;
    clis[5]!.emit("error", new Error("A CLI that never started emits no exit."));
    yield* failed.close;
    yield* open("cleared");
    assert.lengthOf(clis, 7);
  }),
);

it.effect.each([
  ["bypassPermissions", true, "accept"],
  ["bypassPermissions", true, "reject"],
  ["default", true, "accept"],
  ["bypassPermissions", false, "accept"],
  ["bypassPermissions", true, "stall"],
] as const)("initializes permission mode before prompts: %o", ([mode, eligible, response]) =>
  Effect.gen(function* () {
    const restoring = Promise.withResolvers<void>();
    const acknowledge = Promise.withResolvers<void>();
    const permissionModeCalls: Array<ClaudeSdk.PermissionMode> = [];
    let prompts: AsyncIterable<ClaudeSdk.SDKUserMessage> | undefined;
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: ({ prompt }) => {
            if (typeof prompt === "string") throw new Error("Expected streaming input");
            prompts = prompt;
            return {
              setPermissionMode: async (permissionMode: ClaudeSdk.PermissionMode) => {
                permissionModeCalls.push(permissionMode);
                restoring.resolve();
                await acknowledge.promise;
                if (response === "reject") throw new Error("Bypass disabled by managed policy");
              },
              close: () => {},
              [Symbol.asyncDispose]: async () => {},
            } as unknown as ClaudeSdk.Query;
          },
        }),
      ),
    );
    const opening = yield* runner
      .open({
        threadId: ThreadId.make("thread-permission-init"),
        providerSessionId: ProviderSessionId.make("session-permission-init"),
        options: {
          model: "claude-sonnet-4-6",
          tools: [],
          resume: FORK_SESSION_ID,
          permissionMode: mode,
          allowDangerouslySkipPermissions: eligible,
        },
      })
      .pipe(Effect.forkChild);
    const first = yield* Effect.raceFirst(
      Effect.promise(() => restoring.promise).pipe(Effect.as("restore")),
      Fiber.join(opening).pipe(Effect.as("open")),
    );
    const bypass = mode === "bypassPermissions" && eligible;
    assert.equal(first, bypass ? "restore" : "open");
    if (bypass) assert.isUndefined(opening.pollUnsafe());
    if (response === "stall") {
      yield* TestClock.adjust("10 seconds");
      assert.isDefined(opening.pollUnsafe(), "A stalled control request must not block startup");
    }
    acknowledge.resolve();
    const session = yield* Fiber.join(opening);
    yield* Effect.addFinalizer(() => session.close.pipe(Effect.orDie));
    assert.deepEqual(permissionModeCalls, bypass ? ["bypassPermissions"] : []);
    const message = {
      type: "user",
      message: { role: "user", content: "Run git status." },
      parent_tool_use_id: null,
      session_id: FORK_SESSION_ID,
    } satisfies ClaudeSdk.SDKUserMessage;
    yield* session.offer(message);
    const delivered = yield* Effect.promise(() => prompts![Symbol.asyncIterator]().next());
    assert.deepEqual(delivered.value, message);
    assert.equal(permissionModeCalls.length, bypass ? 1 : 0);
  }),
);

it.effect("times out a CLI that never boots", () =>
  Effect.gen(function* () {
    const bootWait = "5 minutes" as const;
    const attempts = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const booted = Promise.withResolvers<void>();
    let queryCallCount = 0;
    const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
      Effect.provide(
        makeTestQueryRunner({
          query: () => {
            queryCallCount += 1;
            const waiting = attempts[queryCallCount - 1]!;
            return {
              initializationResult: () => {
                waiting.resolve();
                return booted.promise;
              },
              // The CLI answers control requests only after it has booted.
              setMcpServers: async () => {
                waiting.resolve();
                await booted.promise;
                return { added: ["supaterm"], removed: [], errors: {} };
              },
              close: () => {},
              [Symbol.asyncDispose]: async () => {},
            } as unknown as ClaudeSdk.Query;
          },
        }),
      ),
    );
    const { resume, ...options } = resumedMcpQueryInput.options;
    const opening = yield* runner
      .open({ ...resumedMcpQueryInput, options: { ...options, sessionId: resume } })
      .pipe(Effect.result, Effect.forkChild);
    yield* Effect.promise(() => attempts[0]!.promise);
    yield* TestClock.adjust(bootWait);
    yield* Effect.promise(() => attempts[1]!.promise);
    yield* TestClock.adjust(bootWait);
    const result = yield* Fiber.join(opening);

    assert.equal(result._tag, "Failure");
    assert.equal(queryCallCount, 2);
    if (result._tag === "Failure")
      assert.equal(
        makeProviderFailure({
          cause: { _tag: "ProviderAdapterTurnStartError", cause: result.failure },
        }).message,
        "Claude timed out while starting up. Retry the turn; if it keeps failing, check Claude and the server logs.",
      );
  }),
);

function fakeClaudeCli(script: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "supaterm-claude-cli-"));
  const cli = NodePath.join(dir, "claude");
  NodeFS.writeFileSync(cli, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return cli;
}

const openFakeCli = (cli: string) =>
  Effect.gen(function* () {
    const runner = yield* ClaudeAgentSdkQueryRunner;
    return yield* runner.open({
      threadId: ThreadId.make("thread-fake-cli"),
      providerSessionId: ProviderSessionId.make("session-fake-cli"),
      options: {
        sessionId: "native-session-fake-cli",
        model: "claude-sonnet-4-6",
        tools: [],
        permissionMode: "default",
        pathToClaudeCodeExecutable: cli,
      },
    });
  });

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("Claude CLI process", () => {
  const scopes = HostProcess.Platform.defaultValue() === "linux" ? [false, true] : [false];
  it.live.each(scopes)("stops detached MCP helpers (scope missing: %s)", (missingScope) =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli("cat >/dev/null");
      const dir = NodePath.dirname(cli);
      const fifo = NodePath.join(dir, "alive");
      NodeChildProcess.execFileSync("mkfifo", [fifo]);
      const alive = NodeFS.createReadStream(fifo);
      const started = new Promise<void>((resolve) => alive.once("open", () => resolve()));
      const stopped = new Promise<void>((resolve) => alive.once("close", () => resolve()));
      alive.resume();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          try {
            process.kill(Number(NodeFS.readFileSync(NodePath.join(dir, "pid"), "utf8")));
          } catch {}
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }),
      );
      const threadId = ThreadId.make("thread-helper");
      const config = ServerConfig.layerTest(dir, dir);
      const gateway = yield* Gateway.McpGateway.pipe(
        Effect.provide(
          Gateway.layer.pipe(
            Layer.provide(McpClientOAuth.layer),
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(config),
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
      );
      const watchWorkers = yield* MacAgentWorkers.make;
      const instance = ProviderInstanceId.make("claude");
      const endpoint = "http://localhost/mcp";
      const authorizationHeader = "Bearer test-token";
      yield* gateway.route({
        enabled: true,
        threadId,
        credentialId: "credential",
        providerInstanceId: instance,
        endpoint,
        authorizationHeader,
        tools: { servers: [], disabledSkills: [], fingerprint: "test" },
      });
      const routes = yield* gateway.stdio(threadId, "credential");
      assert.isDefined(routes);
      const env = { HOME: dir, PATH: (yield* HostProcess.Environment).PATH };
      const runner = yield* ClaudeAgentSdkQueryRunner.pipe(
        Effect.provide(
          makeTestQueryRunner({
            query: ({ options }) => {
              const child = options!.spawnClaudeCodeProcess!({
                command: cli,
                args: [],
                cwd: dir,
                env,
                signal: new AbortController().signal,
              });
              return {
                initializationResult: async () => ({}),
                setMcpServers: async () => ({ errors: {} }),
                close: () => child.stdin.end(),
              } as unknown as ClaudeSdk.Query;
            },
          }).pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(Gateway.McpGateway, gateway),
                // A login session can start Claude in a scope without being able to join it.
                Layer.succeed(AgentScope, {
                  ...AgentScope.defaultValue(),
                  watchWorkers,
                  wrap: ({ command, args }) =>
                    Effect.succeed({
                      command,
                      args,
                      unit: missingScope ? "supaterm-missing.scope" : undefined,
                    }),
                }),
                ServerSettingsService.layerTest(),
                config,
              ),
            ),
          ),
        ),
      );
      const command = "/bin/sh";
      const args = [
        "-c",
        `read -r line
        perl -e 'setpgrp(0,0); exec @ARGV' sleep 600 > alive &
        echo $! > pid
        echo '{"id":1,"result":{"capabilities":{}}}'
        cat >/dev/null`,
      ];
      const session = yield* runner.open({
        threadId,
        providerSessionId: ProviderSessionId.make("session-helper"),
        mcpSession: {
          threadId,
          environmentId: EnvironmentId.make("env"),
          providerInstanceId: instance,
          providerSessionId: "credential",
          endpoint,
          authorizationHeader,
          browserToolsAvailable: false,
          tools: {
            servers: [{ name: "files", transport: { type: "stdio", command, args, env: [] } }],
            disabledSkills: [],
            fingerprint: "test",
          },
        },
        options: {
          cwd: dir,
          pathToClaudeCodeExecutable: cli,
          env,
          sessionId: "test",
          model: "test",
          tools: [],
          permissionMode: "default",
          mcpServers: { files: { command, args } },
        },
      });
      const [route] = routes.values();
      assert.isDefined(route);
      yield* route.handle("POST", undefined, Buffer.from('{"method":"initialize","id":1}'));
      yield* Effect.promise(() => started);
      yield* session.close;
      assert.isDefined(session.exited);
      yield* session.exited;
      yield* Effect.promise(() => stopped);
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // The CLI stops the MCP servers it started, but not their children: a
  // plugin's `bun server.ts` outlives its `bun run` wrapper. The fake
  // CLI leaves a child running the same way. The child holds a FIFO open, so
  // its death reads as end-of-file here, with no polling.
  it.effect("stops what the CLI left running when the session closes", () =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli(
        [
          'dir=$(dirname "$0")',
          'sleep 600 > "$dir/alive" &',
          'echo $! > "$dir/leftover.pid"',
          "cat > /dev/null",
        ].join("\n"),
      );
      const dir = NodePath.dirname(cli);
      NodeChildProcess.execFileSync("mkfifo", [NodePath.join(dir, "alive")]);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          try {
            process.kill(Number(NodeFS.readFileSync(NodePath.join(dir, "leftover.pid"), "utf8")));
          } catch {}
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }),
      );
      const alive = NodeFS.createReadStream(NodePath.join(dir, "alive"));
      const leftoverStarted = new Promise<void>((resolve) => alive.once("open", () => resolve()));
      const leftoverStopped = new Promise<void>((resolve) => alive.once("close", () => resolve()));
      alive.resume();

      const session = yield* openFakeCli(cli);
      yield* Effect.promise(() => leftoverStarted);
      yield* session.close;
      yield* Effect.promise(() => leftoverStopped);
    }).pipe(Effect.provide(realQueryRunner)),
  );

  it.effect("reports a CLI's SIGKILL to its scope, but not the one that closes the session", () =>
    Effect.gen(function* () {
      const open = Effect.fnUntraced(function* (script: string) {
        const cli = fakeClaudeCli(script);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(NodePath.dirname(cli), { recursive: true, force: true })),
        );
        const stopped = yield* Deferred.make<boolean | undefined>();
        const session = yield* openFakeCli(cli).pipe(
          Effect.provide(
            realQueryRunner.pipe(
              Layer.provide(
                Layer.succeed(AgentScope, {
                  ...AgentScope.defaultValue(),
                  wrap: ({ command, args }) =>
                    Effect.succeed({ command, args, unit: "supaterm-claude.scope" }),
                  stop: (_unit, options) =>
                    Deferred.succeed(stopped, options?.sigkill).pipe(Effect.asVoid),
                }),
              ),
            ),
          ),
        );
        return { session, stopped: Deferred.await(stopped) };
      });

      const killed = yield* open("kill -KILL $$");
      assert.strictEqual(yield* killed.stopped, true);

      const closed = yield* open("trap 'kill -KILL $$' TERM\ncat > /dev/null");
      yield* closed.session.close;
      assert.strictEqual(yield* closed.stopped, false);
    }),
  );

  const openWorkerCli = (cli: string) =>
    Effect.gen(function* () {
      const watchWorkers = yield* MacAgentWorkers.make;
      return yield* openFakeCli(cli).pipe(
        Effect.provide(realQueryRunner),
        Effect.provideService(AgentScope, { ...AgentScope.defaultValue(), watchWorkers }),
      );
    });
  const closeWorkerCli = (session: Effect.Success<ReturnType<typeof openFakeCli>>, dir: string) =>
    Effect.gen(function* () {
      yield* session.close;
      assert(session.exited !== undefined);
      yield* session.exited;
      if ((yield* HostProcess.Platform) === "darwin") {
        const worker = Number(NodeFS.readFileSync(NodePath.join(dir, "leftover.pid"), "utf8"));
        assert.throws(() => process.kill(worker, 0), /ESRCH/);
      }
    });
  it.live("stops a job the CLI started in its own process group when the session closes", () =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli(
        [
          'dir=$(dirname "$0")',
          `perl -e 'setpgrp(0, 0); exec @ARGV' sleep 600 > "$dir/alive" &`,
          'echo $! > "$dir/leftover.pid"',
          "cat > /dev/null",
        ].join("\n"),
      );
      const dir = NodePath.dirname(cli);
      NodeChildProcess.execFileSync("mkfifo", [NodePath.join(dir, "alive")]);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          try {
            process.kill(Number(NodeFS.readFileSync(NodePath.join(dir, "leftover.pid"), "utf8")));
          } catch {}
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }),
      );
      const alive = NodeFS.createReadStream(NodePath.join(dir, "alive"));
      const leftoverStarted = new Promise<void>((resolve) => alive.once("open", () => resolve()));
      const leftoverStopped = new Promise<void>((resolve) => alive.once("close", () => resolve()));
      alive.resume();

      const session = yield* openWorkerCli(cli);
      yield* Effect.promise(() => leftoverStarted);
      yield* closeWorkerCli(session, dir);
      yield* Effect.promise(() => leftoverStopped);
    }).pipe(Effect.scoped),
  );

  it.live("stops a job detached into a separate session before the first poll", () =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli(
        [
          'dir=$(dirname "$0")',
          `perl -MPOSIX -e 'POSIX::setsid() > 0 or die; exec @ARGV' sh -c 'node "$1/job.cjs" > "$1/alive" & echo $! > "$1/leftover.pid"' sh "$dir"`,
          "cat > /dev/null",
        ].join("\n"),
      );
      const dir = NodePath.dirname(cli);
      NodeFS.writeFileSync(
        NodePath.join(dir, "job.cjs"),
        'require("node:fs").watch(__filename); process.stdout.write("ready");',
      );
      NodeChildProcess.execFileSync("mkfifo", [NodePath.join(dir, "alive")]);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          try {
            process.kill(Number(NodeFS.readFileSync(NodePath.join(dir, "leftover.pid"), "utf8")));
          } catch {}
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }),
      );
      const alive = NodeFS.createReadStream(NodePath.join(dir, "alive"));
      const leftoverStarted = new Promise<void>((resolve) => alive.once("data", () => resolve()));
      const leftoverStopped = new Promise<void>((resolve) => alive.once("close", () => resolve()));

      const session = yield* openWorkerCli(cli);
      yield* Effect.promise(() => leftoverStarted);
      yield* closeWorkerCli(session, dir);
      yield* Effect.promise(() => leftoverStopped);
    }).pipe(Effect.scoped),
  );

  const processRow = (pid: number, ppid: number, startedSecond: number) => ({
    pid,
    ppid,
    pgid: pid,
    startTimeSeconds: startedSecond,
  });

  it.effect(
    "stops at exit only what the CLI left running, never a process that took a job's pid",
    () => {
      const orphan = processRow(1300, 1, 1);
      // Unrelated processes take both finished jobs' pids, one in the second its job started.
      const unrelated = [processRow(1100, 1, 2), processRow(1200, 1, 1)];
      const tables = [
        [
          processRow(1000, 10, 0),
          processRow(1001, 1000, 0),
          processRow(1100, 1001, 1),
          processRow(1200, 1001, 1),
          processRow(1300, 1001, 1),
        ],
        [processRow(1000, 10, 0), orphan],
        [processRow(1000, 10, 0), ...unrelated, orphan],
        [...unrelated, orphan],
      ];
      const tracker = makeClaudeDescendantPoll(Effect.sync(() => tables.shift() ?? [])).track(1000);
      return Effect.gen(function* () {
        yield* tracker.refresh;
        yield* tracker.refresh;
        yield* tracker.refresh;
        assert.deepStrictEqual(
          (yield* tracker.leftovers).tracked.map((row) => row.pid),
          [1300],
        );
      });
    },
  );

  it.effect("reads the process table once per poll for every working CLI", () => {
    let reads = 0;
    const descendantPoll = makeClaudeDescendantPoll(
      Effect.sync(() => {
        reads++;
        return [
          processRow(1000, 10, 0),
          processRow(1100, 1000, 1),
          processRow(1200, 10, 1),
          processRow(1300, 1200, 2),
          processRow(2000, 10, 0),
          processRow(2100, 2000, 1),
        ];
      }),
    );
    const first = descendantPoll.track(1000);
    first.commands.add(1200);
    const second = descendantPoll.track(2000);
    return Effect.gen(function* () {
      first.work();
      second.work();
      yield* descendantPoll.poll;
      assert.strictEqual(reads, 1);
      assert.deepStrictEqual(
        [...first.tracked.values()].map((row) => row.pid),
        [1300, 1100],
      );
      assert.deepStrictEqual(
        [...second.tracked.values()].map((row) => row.pid),
        [2100],
      );
      yield* first.leftovers;
      assert.isTrue(descendantPoll.hasLive());
      // A settled turn reads the table once more, then idles out of polls.
      yield* second.settle;
      assert.strictEqual(reads, 3);
      assert.isFalse(descendantPoll.hasLive());
      yield* descendantPoll.poll;
      assert.strictEqual(reads, 3);
    });
  });

  const rootRefusal =
    "--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons";

  const startupFailure = (stderr: string, result?: object) =>
    Effect.gen(function* () {
      const output = result === undefined ? "" : `${JSON.stringify(result)}\n`;
      const cli = fakeClaudeCli(`printf '%s\\n' '${stderr}' >&2\nprintf '%s' '${output}'\nexit 1`);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(NodePath.dirname(cli), { recursive: true, force: true })),
      );
      const session = yield* openFakeCli(cli);
      const exit = yield* Stream.runDrain(session.messages).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
      return makeProviderFailure({
        cause: Exit.isFailure(exit) ? exit.cause : undefined,
        class: "transport_error",
      });
    });
  const startupFailureMessage = (stderr: string, result?: object) =>
    startupFailure(stderr, result).pipe(Effect.map((failure) => failure.message));

  // Startup stderr can carry paths, tokens, or settings, so only the known
  // refusal reaches the failure the client shows.
  it.effect("keeps other startup stderr out of the turn failure", () =>
    Effect.gen(function* () {
      const surrounded = yield* startupFailureMessage(
        `token=sk-private-123\n${rootRefusal}\nat /home/private/settings.json`, // gitleaks:allow
      );
      assert.include(surrounded, rootRefusal);
      assert.notInclude(surrounded, "sk-private-123");
      assert.notInclude(surrounded, "/home/private");

      const privateStderr = "token=sk-private-123"; // gitleaks:allow
      const unknown = yield* startupFailureMessage(privateStderr);
      assert.notInclude(unknown, "sk-private-123");
      // The exit status carries no private text and tells the user the CLI itself died.
      assert.include(unknown, "Claude Code process exited with code 1");

      const reported = yield* startupFailureMessage(privateStderr, {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        // What Claude Code 2.1.326 writes.
        errors: [
          'Invalid proxy URL in HTTPS_PROXY: "user:pa ss-private-123@proxy" cannot be parsed',
        ],
        startup_failure_reason: "proxy_invalid",
      });
      assert.include(reported, "HTTPS_PROXY is not a valid proxy URL");
      assert.notInclude(reported, "private-123");

      const missingConversation = yield* startupFailureMessage(
        "No conversation found with session ID: sk-private-123",
      );
      assert.include(missingConversation, "could not find this conversation");
      assert.notInclude(missingConversation, "sk-private-123");
    }).pipe(Effect.provide(realQueryRunner)),
  );

  const quotaRefusal =
    "ccswap run: no account has room under the autoswitch threshold; refusing to launch (--fail-closed).";

  it.effect.each([
    {
      label: "the soonest reset still ahead, beside an account that needs a login",
      stderr: `1: 100%, resets 2026-12-26T09:00:00Z\n2: 100%, resets 2026-12-31T09:00:00Z\n3: 99%, resets 2026-12-28T05:30:00+02:00\n4: re-login needed\n${quotaRefusal}`,
      limited: true,
      resetAt: "2026-12-28T03:30:00.000Z",
    },
    {
      label: "an undated refusal that names the quota last",
      stderr: "claude-wrapper: refusing to start: weekly quota exhausted",
      limited: true,
    },
    {
      label: "accounts that all need a login",
      stderr: `1: re-login needed\n2: no credentials\n${quotaRefusal}`,
      limited: false,
    },
    {
      label: "a limit no launcher refused over",
      stderr: "SessionStart hook: GitHub rate limit exceeded",
      limited: false,
    },
  ])("classifies startup stderr: $label", ({ stderr, limited, resetAt }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-27T12:00:00.000Z"));
      const failure = yield* startupFailure(stderr);
      assert.equal(failure.class, limited ? "usage_limit" : "transport_error");
      assert.equal(failure.resetAt, resetAt);
      assert.notInclude(failure.message, "ccswap");
    }).pipe(Effect.provide(realQueryRunner)),
  );

  // What Claude Code writes when the session store behind --resume is gone.
  it.effect("names a resumed conversation Claude Code cannot find", () =>
    Effect.gen(function* () {
      const missing = "No conversation found with session ID: native-session-fake-cli";
      const result = JSON.stringify({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        num_turns: 0,
        duration_ms: 0,
        duration_api_ms: 0,
        total_cost_usd: 0,
        usage: {},
        modelUsage: {},
        permission_denials: [],
        errors: [missing],
        session_id: "native-session-fake-cli",
        uuid: "00000000-0000-4000-8000-000000000000",
      });
      const cli = fakeClaudeCli(
        `printf '%s\\n' '${result}'\nprintf '%s\\n' '${missing}' >&2\nexit 1`,
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(NodePath.dirname(cli), { recursive: true, force: true })),
      );
      const session = yield* openFakeCli(cli);
      const exit = yield* Stream.runDrain(session.messages).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) {
        assert.include(
          makeProviderFailure({ cause: exit.cause, class: "transport_error" }).message,
          "could not find this conversation",
        );
      }
    }).pipe(Effect.provide(realQueryRunner)),
  );

  // The CLI keeps running its turn after its pipes close, so a server that
  // crashed would leave it working next to the session it resumes. One that ignores
  // TERM needs the KILL, which a `sleep` on a hung PATH entry used to hold off forever.
  it.effect("stops the CLI when the server that started it goes away", () =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli(
        ["trap '' TERM", 'exec /bin/sleep 600 > "$(dirname "$0")/alive"'].join("\n"),
      );
      const dir = NodePath.dirname(cli);
      const shadowSleep = NodePath.join(dir, "bin", "sleep");
      NodeFS.mkdirSync(NodePath.dirname(shadowSleep));
      NodeFS.writeFileSync(shadowSleep, `#!/bin/sh\n: > '${dir}/shadow-slept'\n`, { mode: 0o755 });
      NodeChildProcess.execFileSync("mkfifo", [NodePath.join(dir, "alive")]);
      const child = spawnClaudeProcessGroup({
        command: cli,
        args: [],
        cwd: dir,
        env: { ...process.env, PATH: `${NodePath.dirname(shadowSleep)}:/usr/bin:/bin` },
        // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- This crash fixture closes pipes itself; aborting on test teardown raises an unrelated process error.
        signal: new AbortController().signal,
      }) as NodeChildProcess.ChildProcess;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          try {
            signalProcessGroup(child.pid ?? 0, "SIGKILL");
          } catch {}
          NodeFS.rmSync(dir, { recursive: true, force: true });
        }),
      );
      const alive = NodeFS.createReadStream(NodePath.join(dir, "alive"));
      const turnStarted = new Promise<void>((resolve) => alive.once("open", () => resolve()));
      const turnStopped = new Promise<void>((resolve) => alive.once("close", () => resolve()));
      alive.resume();
      yield* Effect.promise(() => turnStarted);

      // A dying server's descriptors close; the kernel would do this for it.
      for (const pipe of child.stdio) pipe?.destroy();
      yield* Effect.promise(() => turnStopped);
      assert.isFalse(NodeFS.existsSync(NodePath.join(dir, "shadow-slept")));
    }),
  );

  // A native cwd makes libuv wait for chdir, which a hung mount stalls with the whole server.
  it.effect("enters the cwd in the child, so a missing one fails the CLI and not the spawn", () =>
    Effect.gen(function* () {
      const cli = fakeClaudeCli('pwd -P > "$(dirname "$0")/cwd"');
      const dir = NodePath.dirname(cli);
      const workspace = NodePath.join(dir, "work space");
      NodeFS.mkdirSync(workspace);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
      );
      const exitCode = (cwd: string) =>
        Effect.promise(
          () =>
            new Promise<number | null>((resolve) =>
              spawnClaudeProcessGroup({
                command: cli,
                args: [],
                cwd,
                env: process.env,
                signal: new AbortController().signal,
              }).once("exit", resolve),
            ),
        );
      assert.equal(yield* exitCode(workspace), 0);
      assert.equal(
        NodeFS.readFileSync(NodePath.join(dir, "cwd"), "utf8"),
        `${NodeFS.realpathSync(workspace)}\n`,
      );
      assert.equal(yield* exitCode(NodePath.join(dir, "missing")), 125);
    }),
  );

  it.effect("marks the CLI's jobs with its thread and counts it as an agent until it exits", () => {
    let runningAgents = 0;
    let releaseAgent!: () => void;
    const agentReleased = new Promise<void>((resolve) => (releaseAgent = resolve));
    const runner = layerQueryRunner.pipe(
      Layer.provide(
        Layer.effect(
          PortScanner.PortDiscovery,
          Effect.gen(function* () {
            const base = yield* PortScanner.PortDiscovery;
            return {
              ...base,
              trackAgent: () => {
                runningAgents += 1;
                return () => {
                  runningAgents -= 1;
                  releaseAgent();
                };
              },
            };
          }),
        ).pipe(Layer.provide(PortScanner.layerTest)),
      ),
      Layer.provide(
        Layer.succeed(ProviderEventLoggers, { native: undefined, canonical: undefined }),
      ),
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    return Effect.gen(function* () {
      const cli = fakeClaudeCli(
        [
          'dir=$(dirname "$0")',
          `printf '%s %s' "$${PortScanner.AGENT_THREAD_ENV}" "$CLAUDE_CODE_TASK_LIST_ID" > "$dir/thread"`,
          "cat > /dev/null",
        ].join("\n"),
      );
      const dir = NodePath.dirname(cli);
      NodeChildProcess.execFileSync("mkfifo", [NodePath.join(dir, "thread")]);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
      );
      const threadRead = new Promise<string>((resolve) => {
        let thread = "";
        NodeFS.createReadStream(NodePath.join(dir, "thread"), "utf8")
          .on("data", (chunk) => (thread += chunk))
          .once("end", () => resolve(thread));
      });

      const session = yield* openFakeCli(cli);
      assert.equal(yield* Effect.promise(() => threadRead), "thread-fake-cli thread-fake-cli");
      assert.equal(runningAgents, 1);
      yield* session.close;
      yield* Effect.promise(() => agentReleased);
      assert.equal(runningAgents, 0);
    }).pipe(Effect.provide(runner));
  });
});
