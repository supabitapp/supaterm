// oxlint-disable effecttsgo/node-builtin-import -- lays out fake opencode binaries with chmod and symlinks synchronously
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  MessageId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import {
  ProviderInstanceId,
  type ResolvedProviderInstanceEnvironment,
} from "@supaterm/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import type { OpenCodeSettings } from "../settings.ts";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as UrlParams from "effect/http/UrlParams";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProviderLatestVersions from "@supaterm/provider-core/server/ProviderLatestVersions";
import * as IdAllocator from "@supaterm/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@supaterm/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@supaterm/provider-core/server/ProviderEventLoggers";
import { knownProviderFailureMessage } from "@supaterm/provider-core/server/failure";
import * as ProviderMaintenance from "@supaterm/provider-core/server/maintenanceResolver";
import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import { OpenCodeDriver, openCode2Update } from "./driver.ts";
import {
  OPENCODE_2_RESPONSES,
  OPENCODE_2_WORKSPACE_RESPONSES,
  replayOpenCodeServer,
} from "./probeResponses.fixture.ts";
import * as TestProviderHost from "@supaterm/provider-testing/TestProviderHost";
import * as OpenCode2Client from "./v2/OpenCode2ClientService.ts";

const OPENCODE_1_GUIDANCE =
  "OpenCode 1.x is no longer supported. Run `npm uninstall -g opencode-ai`, then `npm install -g @opencode/cli`, and refresh provider status.";

const serverStarts: Array<string> = [];
const reachedServer = (operation: string) =>
  Effect.sync(() => serverStarts.push(operation)).pipe(
    Effect.andThen(
      Effect.fail(
        new OpenCodeRuntime.OpenCodeRuntimeError({
          operation,
          detail: "this test has no server to start",
        }),
      ),
    ),
  );
const openCode2Runtime: OpenCodeRuntime.OpenCodeRuntime["Service"] = {
  runOpenCodeCommand: () => Effect.succeed({ stdout: "opencode v2.0.18\n", stderr: "", code: 0 }),
  startOpenCodeServerProcess: () => reachedServer("start"),
};

const noHttp = HttpClient.make(() => Effect.die("A local binary must not be probed over HTTP"));

const layer = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  ProviderLatestVersions.layer,
  TestProviderHost.layer(),
  Layer.succeed(
    ProviderEventLoggers.ProviderEventLoggers,
    ProviderEventLoggers.NoOpProviderEventLoggers,
  ),
  Layer.succeed(OpenCodeRuntime.OpenCodeRuntime, openCode2Runtime),
  // Warm the lazy client module once so TestClock tests don't advance past timeouts during TS transform.
  Layer.effectDiscard(
    OpenCode2Client.makeLazy.pipe(
      Effect.flatMap((client) =>
        client.connect({ baseUrl: "http://127.0.0.1:4096", password: "" }),
      ),
      Effect.provideService(HttpClient.HttpClient, noHttp),
    ),
  ),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const create = (
  config: Partial<OpenCodeSettings>,
  http: HttpClient.HttpClient,
  environment: ResolvedProviderInstanceEnvironment = [],
  enabled = true,
) =>
  OpenCodeDriver.create({
    instanceId: ProviderInstanceId.make("opencode-test"),
    displayName: undefined,
    environment,
    enabled,
    usageAccess: Effect.succeed(enabled),
    config: { ...OpenCodeDriver.defaultConfig(), ...config },
  }).pipe(Effect.provideService(HttpClient.HttpClient, http));

const openCode2Project = "/work/project-with-config";
const openCode2Model = (providerID: string, id: string, name: string) => ({
  id,
  modelID: id,
  providerID,
  name,
  package: "@opencode/ai/providers/openai-compatible",
  settings: {},
  compatibility: {},
  capabilities: { tools: true, input: ["text"], output: ["text"] },
  variants: [],
  time: { released: 1789516800000 },
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
  status: "active",
  enabled: true,
  limit: { context: 1000000, output: 65536 },
});
// Serves one machine catalog everywhere plus extra models for the project directory.
const makeOpenCode2ProjectInstance = (
  projectCatalog: "listed" | "models-unavailable" | "providers-unavailable",
) =>
  Effect.gen(function* () {
    const machineModels = [openCode2Model("opencode", "big-pickle", "Big Pickle")];
    const projectModels = [
      ...machineModels,
      openCode2Model("uni", "medium-gpt", "Medium GPT"),
      openCode2Model("uni", "large-gpt", "Large GPT"),
    ];
    const replay = replayOpenCodeServer(
      { ...OPENCODE_2_RESPONSES, ...OPENCODE_2_WORKSPACE_RESPONSES },
      "secret",
    );
    const server = HttpClient.make((request) => {
      const pathname = new URL(request.url).pathname;
      if (pathname !== "/api/model" && pathname !== "/api/provider") {
        return replay.execute(request);
      }
      const directory = Option.getOrUndefined(
        UrlParams.getFirst(request.urlParams, "location[directory]"),
      );
      const isProject = directory === openCode2Project;
      const data = pathname === "/api/provider" ? [] : isProject ? projectModels : machineModels;
      const unavailable =
        isProject &&
        ((pathname === "/api/model" && projectCatalog === "models-unavailable") ||
          (pathname === "/api/provider" && projectCatalog === "providers-unavailable"));
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          // An external server without a requested location answers for its own default.
          new Response(
            JSON.stringify({ location: { directory: directory ?? "/srv/remote" }, data }),
            {
              status: unavailable ? 503 : 200,
              headers: { "content-type": "application/json" },
            },
          ),
        ),
      );
    });
    const instance = yield* create(
      { serverUrl: "http://127.0.0.1:4096", serverPassword: "secret" },
      server,
    );
    const ready = yield* instance.snapshot.streamChanges.pipe(
      Stream.filter((snapshot) => snapshot.status === "ready"),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* TestClock.adjust("5 seconds");
    yield* Fiber.join(ready);
    // Catalog reads repeat until two agree, so let them settle on the test clock.
    return (cwd: string) =>
      Effect.gen(function* () {
        const read = yield* Effect.forkChild(instance.snapshotForCwd!(cwd));
        yield* TestClock.adjust("5 seconds");
        return yield* Fiber.join(read);
      });
  });

const readCutSteers = Effect.fn("readCutSteers")(function* (
  instance: Effect.Success<ReturnType<typeof create>>,
  messageIds: ReadonlyArray<MessageId>,
) {
  const now = yield* DateTime.now;
  return yield* instance.orchestrationAdapter.readSteers!({
    cwd: null,
    providerThread: {
      id: ProviderThreadId.make("provider-thread:cut"),
      driver: OpenCodeDriver.driverKind,
      providerInstanceId: instance.instanceId,
      providerSessionId: null,
      appThreadId: ThreadId.make("thread:cut"),
      ownerNodeId: null,
      nativeThreadRef: {
        driver: OpenCodeDriver.driverKind,
        nativeId: "ses_cut",
        strength: "strong",
      },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
    },
    steers: messageIds.map((messageId) => ({
      providerTurnId: ProviderTurnId.make("turn:cut"),
      messageId,
    })),
  });
});

it.layer(layer)("OpenCodeDriver", (it) => {
  it.effect("does not request usage access for a disabled instance", () =>
    Effect.gen(function* () {
      const instance = yield* create({}, noHttp, [], false);
      const snapshot = yield* instance.snapshot.refresh;
      assert.isUndefined(snapshot.usageLimits);
    }).pipe(Effect.scoped),
  );

  it.effect("asks OpenCode 2 which steers it read before any session opens", () =>
    Effect.gen(function* () {
      const replay = replayOpenCodeServer(OPENCODE_2_RESPONSES, "secret");
      const readId = MessageId.make("message:read");
      const unreadId = MessageId.make("message:unread");
      const http = HttpClient.make((request) => {
        const path = decodeURIComponent(new URL(request.url).pathname);
        if (!path.startsWith("/api/session/ses_cut/message/")) return replay.execute(request);
        const messageID = path.slice("/api/session/ses_cut/message/".length);
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            messageID === `msg_supaterm_steer_ses_cut:${readId}`
              ? Response.json({
                  data: { id: messageID, type: "user", text: "steered", time: { created: 1 } },
                })
              : Response.json(
                  {
                    _tag: "MessageNotFoundError",
                    sessionID: "ses_cut",
                    messageID,
                    message: "Message not found",
                  },
                  { status: 404 },
                ),
          ),
        );
      });
      const instance = yield* create(
        { serverUrl: "http://127.0.0.1:4096", serverPassword: "secret" },
        http,
      );
      const read = yield* readCutSteers(instance, [unreadId, readId]);
      assert.deepStrictEqual(read, [readId]);
    }),
  );

  it.effect("never lets mise install OpenCode to ask which steers it read", () =>
    Effect.gen(function* () {
      const offline: Array<string | undefined> = [];
      const instance = yield* create({}, noHttp).pipe(
        Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, {
          ...openCode2Runtime,
          // A mise shim whose pinned version is not installed.
          runOpenCodeCommand: ({ environment }) => {
            offline.push(environment?.MISE_OFFLINE);
            return environment?.MISE_OFFLINE === "1"
              ? Effect.fail(
                  new OpenCodeRuntime.OpenCodeRuntimeError({
                    operation: "runOpenCodeCommand",
                    detail: "opencode is not installed",
                  }),
                )
              : Effect.succeed({ stdout: "opencode v2.7.0\n", stderr: "", code: 0 });
          },
        }),
      );
      yield* Effect.yieldNow;
      yield* instance.snapshot.refresh;
      offline.length = 0;

      const read = yield* readCutSteers(instance, [MessageId.make("message:cut")]);

      assert.deepStrictEqual(read, []);
      assert.deepStrictEqual(offline, ["1"]);
    }),
  );

  it.effect("keeps OpenCode's output out of the log when it cannot ask which steers it read", () =>
    Effect.gen(function* () {
      const logged: Array<unknown> = [];
      const logger = Logger.make(({ message, fiber }) => {
        logged.push({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) });
      });
      const instance = yield* create({}, noHttp).pipe(
        Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, {
          ...openCode2Runtime,
          startOpenCodeServerProcess: () =>
            Effect.fail(
              new OpenCodeRuntime.OpenCodeRuntimeError({
                operation: "startOpenCodeServerProcess",
                detail: "stderr: database is locked",
              }),
            ),
        }),
      );

      const read = yield* readCutSteers(instance, [MessageId.make("message:cut")]).pipe(
        Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
      );

      assert.deepStrictEqual(read, []);
      assert.deepStrictEqual(logged, [
        {
          message: ["Could not check which steers OpenCode read."],
          annotations: { errorTag: "OpenCodeRuntimeError" },
        },
      ]);
    }),
  );

  it.effect.each([
    { version: "2.3.0", enabled: false, config: '{"compaction":{"auto":true}}' },
    { version: "2.3.1", enabled: true, config: '{"compaction":{"background":false}}' },
    { version: "2.5.1", enabled: false, config: '{"compaction":{env:CONFIG}}' },
    {
      version: "2.3.1",
      enabled: false,
      config: '{ /* local */ "compaction": {"buffer": 8000,}, "model": "opencode/big-pickle", }',
      expected: { compaction: { buffer: 8000, background: false }, model: "opencode/big-pickle" },
    },
  ])(
    "starts OpenCode $version with background compaction enabled=$enabled",
    ({ version, enabled, config, expected }) =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<string | undefined>();
        yield* OpenCodeDriver.create({
          instanceId: ProviderInstanceId.make("opencode-compaction"),
          displayName: undefined,
          environment: [{ name: "OPENCODE_CONFIG_CONTENT", value: config, sensitive: false }],
          enabled: true,
          usageAccess: Effect.succeed(false),
          config: OpenCodeDriver.defaultConfig(),
        }).pipe(
          Effect.provide(
            TestProviderHost.layer({
              settings: { ...DEFAULT_SERVER_SETTINGS, backgroundCompactionEnabled: enabled },
            }),
          ),
          Effect.provideService(HttpClient.HttpClient, noHttp),
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, {
            ...openCode2Runtime,
            runOpenCodeCommand: () =>
              Effect.succeed({ stdout: `opencode v${version}\n`, stderr: "", code: 0 }),
            startOpenCodeServerProcess: ({ environment }) =>
              Deferred.succeed(started, environment?.OPENCODE_CONFIG_CONTENT).pipe(
                Effect.andThen(reachedServer("start")),
              ),
          }),
        );
        const content = yield* Deferred.await(started);
        if (expected) assert.deepStrictEqual(JSON.parse(content ?? "null"), expected);
        else assert.strictEqual(content, config);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["1.18.32", "opencode v2.2.4", "opencode v2.2.5"])(
    "advertises native goal support only for supported OpenCode versions: %s",
    (version) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "opencode-goal-capability-" });
        const binaryPath = NodePath.join(
          root,
          "lib",
          "node_modules",
          "@opencode",
          "cli",
          "bin",
          "opencode",
        );
        yield* fs.makeDirectory(NodePath.dirname(binaryPath), { recursive: true });
        yield* fs.writeFileString(binaryPath, "");
        const instance = yield* create({ binaryPath }, noHttp).pipe(
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, {
            ...openCode2Runtime,
            runOpenCodeCommand: () => Effect.succeed({ stdout: version, stderr: "", code: 0 }),
          }),
        );
        yield* instance.snapshot.resolveMaintenance({ fresh: true });
        const capabilities = yield* instance.orchestrationAdapter.getCapabilities();
        assert.equal(
          capabilities.turns.supportsNativeGoals === true,
          version.endsWith("2.2.5") || version.endsWith("2.2.6"),
        );
      }),
  );

  it.effect("caches a cold OpenCode 2 directory's skills only after its scan ends", () =>
    Effect.gen(function* () {
      // OpenCode 2.2.7: touching a location lists it as loaded with built-in commands and skills
      // at once, while provider.list waits for the scan that adds the project's skills.
      const scanEnded = yield* Deferred.make<void>();
      const builtinSkills = JSON.stringify({
        location: { directory: "/work" },
        data: (
          JSON.parse(OPENCODE_2_WORKSPACE_RESPONSES["/api/skill"].body).data as Array<{
            id: string;
          }>
        ).filter((skill) => skill.id !== "plum"),
      });
      // A real skill file under a top-level /builtin directory keeps its path.
      const allSkills = OPENCODE_2_WORKSPACE_RESPONSES["/api/skill"].body.replace(
        "/work/.opencode/",
        "/builtin/work/.opencode/",
      );
      const http = HttpClient.make((request) => {
        const path = new URL(request.url).pathname;
        const json = (body: string) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(JSON.parse(body))));
        const afterScan = (body: string) =>
          Deferred.await(scanEnded).pipe(Effect.andThen(json(body)));
        switch (path) {
          case "/api/info":
            return json(
              JSON.stringify({
                ...JSON.parse(OPENCODE_2_RESPONSES["/api/info"].body),
                version: "2.2.7",
              }),
            );
          case "/api/event":
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(new ReadableStream(), {
                  headers: { "content-type": "text/event-stream" },
                }),
              ),
            );
          case "/api/debug/location":
            return json('[{"directory":"/work"}]');
          case "/api/provider":
          case "/api/model":
            return afterScan('{"location":{"directory":"/work"},"data":[]}');
          case "/api/model/default":
            return afterScan('{"location":{"directory":"/work"}}');
          case "/api/command":
            return json(OPENCODE_2_WORKSPACE_RESPONSES["/api/command"].body);
          case "/api/skill":
            return Deferred.isDone(scanEnded).pipe(
              Effect.flatMap((done) => json(done ? allSkills : builtinSkills)),
            );
          default:
            return Effect.die(`Unexpected request: ${path}`);
        }
      });
      const instance = yield* create({ serverUrl: "http://127.0.0.1:4096" }, http);

      const snapshot = yield* instance.snapshotForCwd!("/work").pipe(Effect.forkChild);
      yield* TestClock.adjust("1 second");
      yield* Deferred.succeed(scanEnded, undefined);
      yield* TestClock.adjust("30 seconds");
      const { skills } = yield* Fiber.join(snapshot);
      assert.include(
        skills.map((skill) => skill.name),
        "plum",
      );
      assert.deepEqual(
        skills.map((skill) => skill.path),
        ["skill://opencode", "/builtin/work/.opencode/skills/plum/SKILL.md", "skill://report"],
      );
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect.each(["probe", "error", "empty"] as const)(
    "recovers discovery without a manual refresh after %s",
    (initialCatalog) =>
      Effect.gen(function* () {
        const releaseCatalog = yield* Deferred.make<void>();
        const discoveryLogs: Array<Record<string, unknown>> = [];
        const logger = Logger.make(({ message, fiber }) => {
          if (Array.isArray(message) && message.includes("OpenCode discovery failed")) {
            discoveryLogs.push({ ...fiber.getRef(References.CurrentLogAnnotations) });
          }
        });
        let catalogAvailable = false;
        let modelReads = 0;
        const replies = {
          ...OPENCODE_2_RESPONSES,
          "/api/provider": {
            status: 200,
            contentType: "application/json",
            body: '{"location":{"directory":"/work"},"data":[]}',
          },
          "/api/model": {
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              location: { directory: "/work" },
              data: [
                {
                  id: "big-pickle",
                  modelID: "big-pickle",
                  providerID: "opencode",
                  name: "Big Pickle",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: {},
                  compatibility: {},
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  variants: [],
                  time: { released: 1789516800000 },
                  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
                  status: "active",
                  enabled: true,
                  limit: { context: 1000000, output: 65536 },
                },
              ],
            }),
          },
        };
        const replay = replayOpenCodeServer(replies, "secret");
        const server = HttpClient.make((request) =>
          Effect.gen(function* () {
            if (initialCatalog === "probe" && !catalogAvailable) {
              yield* Deferred.await(releaseCatalog);
              return HttpClientResponse.fromWeb(
                request,
                new Response('{"_tag":"InternalServerError","message":"server starting"}', {
                  status: 503,
                  headers: { "content-type": "application/json" },
                }),
              );
            }
            if (new URL(request.url).pathname === "/api/model") {
              modelReads += 1;
              yield* Deferred.await(releaseCatalog);
              if (!catalogAvailable) {
                return HttpClientResponse.fromWeb(
                  request,
                  new Response(
                    initialCatalog === "error"
                      ? '{"_tag":"InternalServerError","message":"catalog unavailable"}'
                      : '{"location":{"directory":"/work"},"data":[]}',
                    {
                      status: initialCatalog === "error" ? 500 : 200,
                      headers: { "content-type": "application/json" },
                    },
                  ),
                );
              }
            }
            return yield* replay.execute(request);
          }),
        );
        const instance = yield* create(
          { serverUrl: "http://127.0.0.1:4096", serverPassword: "secret" },
          server,
        ).pipe(Effect.provide(Logger.layer([logger], { mergeWithExisting: false })));
        const initial = yield* instance.snapshot.streamChanges.pipe(
          Stream.filter(
            (snapshot) =>
              snapshot.installed &&
              snapshot.status === (initialCatalog === "empty" ? "warning" : "error"),
          ),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* Deferred.succeed(releaseCatalog, undefined);
        yield* TestClock.adjust("5 seconds");
        const [failed] = Array.from(yield* Fiber.join(initial));
        assert.strictEqual(failed?.auth.status, "unknown");
        assert.deepStrictEqual(failed?.models, []);
        if (initialCatalog === "probe") assert.strictEqual(failed?.version, null);
        assert.strictEqual(discoveryLogs.length, 1);
        assert.strictEqual(discoveryLogs[0]?.providerInstanceId, "opencode-test");
        assert.strictEqual(discoveryLogs[0]?.serverMode, "external");
        assert.strictEqual(
          discoveryLogs[0]?.phase,
          initialCatalog === "probe" ? "version" : "models",
        );

        catalogAvailable = true;
        const recovered = yield* instance.snapshot.streamChanges.pipe(
          Stream.filter((snapshot) => snapshot.status === "ready"),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* TestClock.adjust("5 minutes");
        assert.strictEqual((yield* instance.snapshot.getSnapshot).status, "ready");
        const [ready] = Array.from(yield* Fiber.join(recovered));
        assert.strictEqual(ready?.auth.status, "authenticated");
        assert.deepStrictEqual(
          ready?.models.map((model) => model.slug),
          ["opencode/big-pickle"],
        );

        const readsAfterRecovery = modelReads;
        yield* TestClock.adjust("15 minutes");
        assert.strictEqual(modelReads, readsAfterRecovery);
        assert.strictEqual(discoveryLogs.length, 1);
      }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect(
    "a models-only lookup can leave OpenCode 2 idle unless the folders differ in config",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped();
        const host = NodePath.join(root, "host");
        const project = NodePath.join(root, "project");
        const cwd = NodePath.join(project, "nested");
        yield* fs.makeDirectory(host);
        yield* fs.makeDirectory(cwd, { recursive: true });
        yield* fs.writeFileString(NodePath.join(root, "opencode.json"), "{}");
        const config = NodePath.join(root, "config");
        const instance = yield* create({}, noHttp, [
          { name: "OPENCODE_CONFIG_DIR", value: config, sensitive: false },
        ]).pipe(Effect.provide(TestProviderHost.layer({ cwd: host })));
        yield* instance.snapshot.resolveMaintenance({ fresh: true });
        const needsScan = instance.needsWorkspaceModelScan!;
        assert.isFalse(yield* needsScan(cwd));
        yield* fs.writeFileString(NodePath.join(project, "opencode.jsonc"), "{}");
        assert.isTrue(yield* needsScan(cwd));
        yield* fs.makeDirectory(NodePath.join(host, ".opencode"));
        assert.isTrue(yield* needsScan(root));
        yield* fs.remove(NodePath.join(host, ".opencode"), { recursive: true });
        yield* fs.makeDirectory(NodePath.join(config, "project", "some-id"), { recursive: true });
        assert.isTrue(yield* needsScan(root));
      }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect("lists a project's own opencode.jsonc models in that project's snapshot", () =>
    Effect.gen(function* () {
      const snapshotFor = yield* makeOpenCode2ProjectInstance("listed");

      const projectSnapshot = yield* snapshotFor(openCode2Project);
      assert.deepStrictEqual(projectSnapshot.models.map((entry) => entry.slug).toSorted(), [
        "opencode/big-pickle",
        "uni/large-gpt",
        "uni/medium-gpt",
      ]);
      const otherSnapshot = yield* snapshotFor("/work/other-project");
      assert.deepStrictEqual(
        otherSnapshot.models.map((entry) => entry.slug),
        ["opencode/big-pickle"],
      );
      assert.strictEqual(otherSnapshot.workspaceModels, undefined);
      assert.strictEqual(otherSnapshot.workspaceModelsPending, undefined);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect.each([{ name: "reads no Go key before usage access is allowed", usageAccess: false }])(
    "$name when the local server has no Console workspace",
    ({ usageAccess }) =>
      Effect.gen(function* () {
        let goUsageReads = 0;
        const usageStarted = yield* Deferred.make<void>();
        const server = HttpClient.make((request) => {
          if (request.url === "https://opencode.ai/zen/go/v1/usage") {
            goUsageReads += 1;
            assert.strictEqual(request.headers.authorization, "Bearer test-go-key");
            const window = { percent: 10, resetsAt: "2026-11-01T00:00:00.000Z" };
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ usage: { rolling: window, weekly: window, monthly: window } }),
              ),
            );
          }
          const path = new URL(request.url).pathname;
          if (path === "/api/experimental/usage/limits") {
            const response = HttpClientResponse.fromWeb(
              request,
              Response.json({ location: { directory: "/work" }, data: null }),
            );
            return Deferred.succeed(usageStarted, undefined).pipe(Effect.as(response));
          }
          const body =
            path === "/api/info"
              ? JSON.parse(OPENCODE_2_RESPONSES["/api/info"].body)
              : { location: { directory: "/work" }, data: [] };
          return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body)));
        });
        const runtime = {
          ...openCode2Runtime,
          startOpenCodeServerProcess: ({
            verify,
          }: Parameters<
            OpenCodeRuntime.OpenCodeRuntime["Service"]["startOpenCodeServerProcess"]
          >[0]) =>
            Effect.gen(function* () {
              const url = "http://127.0.0.1:4096";
              const version = verify ? yield* verify(url) : "2.0.18";
              return { url, version, isRunning: Effect.succeed(true), exitCode: Effect.never };
            }),
        };
        const instance = yield* OpenCodeDriver.create({
          instanceId: ProviderInstanceId.make("opencode-go-key-only"),
          usageAccess: Effect.succeed(usageAccess),
          displayName: undefined,
          environment: [
            {
              name: "OPENCODE_AUTH_CONTENT",
              sensitive: true,
              value: JSON.stringify({ "opencode-go": { type: "api", key: "test-go-key" } }),
            },
            { name: "OPENCODE_API_KEY", sensitive: true, value: "" },
          ],
          enabled: true,
          config: OpenCodeDriver.defaultConfig(),
        }).pipe(
          Effect.provide(TestProviderHost.layer()),
          Effect.provideService(HttpClient.HttpClient, server),
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, runtime),
        );
        const initial = yield* instance.snapshot.streamChanges.pipe(
          Stream.filter((entry) => entry.usageLimits !== undefined),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(usageStarted);
        yield* TestClock.adjust("5 seconds");
        const [snapshot] = Array.from(yield* Fiber.join(initial));
        assert.strictEqual(snapshot?.usageLimits?.unavailable, undefined);
        if (!usageAccess) {
          assert.strictEqual(snapshot?.usageLimits?.needsUsageAccess, true);
          assert.strictEqual(goUsageReads, 0);
          return;
        }
        assert.deepStrictEqual(
          snapshot?.usageLimits?.windows.map((window) => window.kind),
          ["session", "weekly", "monthly"],
        );
        assert.strictEqual(goUsageReads, 1);
      }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );

  it.effect(
    "reads OpenCode 2 workspace usage limits when cold version probe plus server startup exceed 10 seconds",
    () =>
      Effect.gen(function* () {
        let serverStartsCount = 0;
        const meter = { percent: 12, limited: false, resetsAt: Date.parse("2026-12-07T00:00:00Z") };
        const server = HttpClient.make((request) => {
          const path = new URL(request.url).pathname;
          if (path === "/api/experimental/usage/limits") {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  location: { directory: "/work" },
                  data: {
                    workspace: {
                      id: "ws_cold",
                      name: "Workspace",
                      usageURL: "https://opencode.ai/console",
                    },
                    go: { rolling: meter, weekly: meter, monthly: meter },
                    budgets: [],
                  },
                }),
              ),
            );
          }
          const body =
            path === "/api/info"
              ? JSON.parse(OPENCODE_2_RESPONSES["/api/info"].body)
              : { location: { directory: "/work" }, data: [] };
          return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body)));
        });
        const slowColdRuntime = {
          ...openCode2Runtime,
          runOpenCodeCommand: () =>
            Effect.sleep("8 seconds").pipe(
              Effect.as({ stdout: "opencode v2.4.5\n", stderr: "", code: 0 }),
            ),
          startOpenCodeServerProcess: ({
            verify,
          }: Parameters<
            OpenCodeRuntime.OpenCodeRuntime["Service"]["startOpenCodeServerProcess"]
          >[0]) =>
            Effect.gen(function* () {
              serverStartsCount += 1;
              yield* Effect.sleep("4 seconds");
              const url = "http://127.0.0.1:4096";
              const version = verify ? yield* verify(url) : "2.4.5";
              return { url, version, isRunning: Effect.succeed(true), exitCode: Effect.never };
            }),
        };
        const instance = yield* OpenCodeDriver.create({
          instanceId: ProviderInstanceId.make("opencode-cold-start-usage"),
          usageAccess: Effect.succeed(true),
          displayName: undefined,
          environment: [],
          enabled: true,
          config: OpenCodeDriver.defaultConfig(),
        }).pipe(
          Effect.provide(TestProviderHost.layer()),
          Effect.provideService(HttpClient.HttpClient, server),
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, slowColdRuntime),
        );
        const initial = yield* instance.snapshot.streamChanges.pipe(
          Stream.filter((entry) => entry.usageLimits !== undefined),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* TestClock.adjust("8 seconds");
        yield* TestClock.adjust("4 seconds");
        yield* TestClock.adjust("6 seconds");
        const [snapshot] = Array.from(yield* Fiber.join(initial));
        assert.strictEqual(serverStartsCount, 1);
        assert.strictEqual(snapshot?.usageLimits?.unavailable, undefined);
        assert.deepStrictEqual(
          snapshot?.usageLimits?.windows.map((window) => window.kind),
          ["session", "weekly", "monthly"],
        );
      }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

// npm links into opencode-ai for 1.x and @opencode/cli for 2.x.
const npmGlobalInstall = (prefix: string, packagePath: ReadonlyArray<string>, bin: string) => {
  const target = NodePath.join(prefix, "lib", "node_modules", ...packagePath, "bin", bin);
  NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
  NodeFS.writeFileSync(target, "#!/bin/sh\n");
  NodeFS.chmodSync(target, 0o755);
  const link = NodePath.join(prefix, "bin", "opencode");
  NodeFS.mkdirSync(NodePath.dirname(link), { recursive: true });
  NodeFS.symlinkSync(target, link);
  NodeFS.writeFileSync(NodePath.join(prefix, "bin", "npm"), "#!/bin/sh\n", { mode: 0o755 });
  return link;
};
const resolveUpdate = (binaryPath: string) =>
  ProviderMaintenance.resolveProviderMaintenanceCapabilitiesEffect(openCode2Update, {
    binaryPath,
    env: { PATH: NodePath.dirname(binaryPath) },
  }).pipe(
    Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make(() => Effect.die("resolving an update must not spawn")),
    ),
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "updates npm-global OpenCode 2, never a 1.x install, and runs upgrade only for its own installer's path",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "supaterm-opencode-update-" }),
      );
      const v2Prefix = NodePath.join(root, "v2");
      const v2 = yield* resolveUpdate(
        npmGlobalInstall(v2Prefix, ["@opencode", "cli"], "opencode.exe"),
      );
      assert.deepStrictEqual(v2.update?.args, [
        "install",
        "-g",
        "--prefix",
        v2Prefix,
        "--allow-scripts=@opencode/cli",
        "@opencode/cli@latest",
      ]);
      assert.isNull(
        (yield* resolveUpdate(
          npmGlobalInstall(NodePath.join(root, "opencode-1"), ["opencode-ai"], "opencode"),
        )).update,
      );
      const executable = (...segments: ReadonlyArray<string>) => {
        const path = NodePath.join(root, ...segments);
        NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
        NodeFS.writeFileSync(path, "#!/bin/sh\n");
        NodeFS.chmodSync(path, 0o755);
        return path;
      };
      const launcher = executable("launcher", "opencode");
      const native = executable(".opencode", "bin", "opencode");
      assert.isNull((yield* resolveUpdate(launcher)).update);
      const update = (yield* resolveUpdate(native)).update;
      assert.deepStrictEqual(update?.args, ["upgrade", "--method", "curl"]);
      assert.strictEqual(update?.env?.HOME, root);
    }).pipe(Effect.provide(NodeServices.layer)),
);

const versionOutput: { current: string | undefined } = { current: undefined };
const changingRuntime: OpenCodeRuntime.OpenCodeRuntime["Service"] = {
  runOpenCodeCommand: () =>
    versionOutput.current === undefined
      ? Effect.fail(
          new OpenCodeRuntime.OpenCodeRuntimeError({
            operation: "version",
            detail: "no version",
          }),
        )
      : Effect.succeed({ stdout: versionOutput.current, stderr: "", code: 0 }),
  startOpenCodeServerProcess: () => reachedServer("start"),
};
const layerUpdate = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  ProviderLatestVersions.layer,
  TestProviderHost.layer(),
  Layer.succeed(
    ProviderEventLoggers.ProviderEventLoggers,
    ProviderEventLoggers.NoOpProviderEventLoggers,
  ),
  Layer.succeed(OpenCodeRuntime.OpenCodeRuntime, changingRuntime),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.layer(layerUpdate)("OpenCodeDriver updates", (it) => {
  it.effect(
    "refuses OpenCode 1.x with upgrade guidance, then opens sessions through OpenCode 2 after an in-place upgrade",
    () =>
      Effect.gen(function* () {
        versionOutput.current = "1.18.18\n";
        const instance = yield* create({}, noHttp);
        // Let the startup status check claim the refresh permit, then wait behind it so it
        // cannot probe after the upgrade below.
        yield* Effect.yieldNow;
        yield* instance.snapshot.refresh;
        serverStarts.length = 0;
        const modelSelection = { instanceId: instance.instanceId, model: "opencode/big-pickle" };
        const openSession = instance.orchestrationAdapter
          .openSession({
            threadId: ThreadId.make("thread-upgraded"),
            providerSessionId: ProviderSessionId.make("session-upgraded"),
            modelSelection,
            runtimePolicy: { runtimeMode: "full-access", cwd: null },
          })
          .pipe(Effect.scoped, Effect.flip);

        assert.strictEqual(knownProviderFailureMessage(yield* openSession), OPENCODE_1_GUIDANCE);
        const generation = yield* Effect.flip(
          instance.textGeneration.generateThreadTitle({
            cwd: process.cwd(),
            message: "hello",
            modelSelection,
          }),
        );
        assert.strictEqual(generation.detail, OPENCODE_1_GUIDANCE);
        assert.strictEqual((yield* instance.snapshotForCwd!(process.cwd())).status, "error");
        assert.deepStrictEqual(serverStarts, [], "1.x never starts a server");

        versionOutput.current = "opencode v2.2.4\n";
        yield* openSession;
        assert.deepStrictEqual(serverStarts, ["start"], "the OpenCode 2 adapter starts its server");
      }),
  );
});
