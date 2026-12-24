import * as NodeAssert from "node:assert/strict";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { beforeEach } from "vite-plus/test";
import { settingsSecretLiteral } from "@supaterm/contracts/settingsSecretValue";

import { OpenCodeSettings } from "../settings.ts";
import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import {
  checkOpenCodeProviderStatus,
  makeOpenCode2CatalogWatch,
  makeOpenCode2ModelLoader,
  openCode2ProviderModels,
  type OpenCode2Model,
} from "./status.ts";
import { readOpenCodeGoUsageLimits } from "./usageLimits.ts";
import { probeOpenCodeRuntime } from "./versionProbe.ts";
import {
  OPENCODE_1_RESPONSES,
  OPENCODE_2_RESPONSES,
  replayOpenCodeServer,
} from "./probeResponses.fixture.ts";
import { DEFAULT_VARIANT_CHOICE_ID } from "@supaterm/shared/model";
const decodeOpenCodeSettings = Schema.decodeSync(OpenCodeSettings);

const DEFAULT_VERSION_STDOUT = "opencode v2.0.18\n";

it.effect("reads Go limits with the instance's XDG credentials and preserves reset times", () =>
  Effect.gen(function* () {
    const resetsAt = "2026-09-17T12:00:00.000Z";
    const limits = yield* readOpenCodeGoUsageLimits({
      enabled: true,
      serverUrl: "",
      environment: { XDG_DATA_HOME: "/instance/data", OPENCODE_API_KEY: "env-key" },
    }).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          readFileString: (path) => {
            NodeAssert.equal(path, "/instance/data/opencode/auth.json");
            return Effect.succeed(
              JSON.stringify({ "opencode-go": { type: "api", key: "instance-key" } }),
            );
          },
        }),
      ),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          NodeAssert.equal(request.url, "https://opencode.ai/zen/go/v1/usage");
          NodeAssert.equal(request.headers.authorization, "Bearer instance-key");
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                usage: {
                  rolling: { percent: 0, resetsAt },
                  weekly: { percent: 10, resetsAt },
                  monthly: { percent: 125, resetsAt },
                },
              }),
            ),
          );
        }),
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    NodeAssert.equal(limits.unavailable, undefined);
    NodeAssert.equal(
      limits.credentialFingerprint,
      "aba48e85c981a8edc1c9fb4575121accc7235fa55d0f8689f66f153de5566a37",
    );
    NodeAssert.deepEqual(
      limits.windows.map(({ kind, usedPercent, resetsAt: reset }) => ({
        kind,
        usedPercent,
        reset,
      })),
      [
        { kind: "session", usedPercent: 0, reset: resetsAt },
        { kind: "weekly", usedPercent: 10, reset: resetsAt },
        { kind: "monthly", usedPercent: 100, reset: resetsAt },
      ],
    );
  }),
);

it.effect(
  "uses the selected public Console key for Go limits, falling back only on auth rejection",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dataHome = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${dataHome}/opencode`);
      yield* fs.writeFileString(
        `${dataHome}/opencode/auth.json`,
        JSON.stringify({ "opencode-go": { type: "api", key: "go-key" } }),
      );
      const database = yield* Effect.acquireRelease(
        Effect.sync(() => new NodeSqlite.DatabaseSync(`${dataHome}/opencode/opencode.db`)),
        (database) => Effect.sync(() => database.close()),
      );
      database.exec(
        "CREATE TABLE credential (id text PRIMARY KEY, integration_id text, value text, active integer, time_created integer, time_updated integer)",
      );
      const insert = database.prepare("INSERT INTO credential VALUES (?, ?, ?, ?, ?, ?)");
      const window = { percent: 1, resetsAt: "2026-09-17T12:00:00.000Z" };
      const consoleKey = { type: "key", key: "console-key" };
      const fingerprints = new Map([
        ["console-key", "3e45cfde9158185930d4cc7020a4e390895574fd54bd8f9631d23a336bbf94f0"], // gitleaks:allow
        ["go-key", "d0e590e93fc9bd9353f2b993c0c287391cae505da2a78cb698b75418d2f5367e"], // gitleaks:allow
        ["env-key", "25fc7227fe1c3f8765a8f8bf5dd32d3ea866e9c72464fef182493ef72f85d8a3"], // gitleaks:allow
        ["inline-key", "85649de18e63305548b6407e185f708483727ee6189cc4bc9512ddb17e23e776"], // gitleaks:allow
      ]);
      for (const {
        consoleRow = consoleKey,
        active = 1,
        consoleStatus = 200,
        inline = false,
        environmentKey,
        databaseFile,
        requested,
      } of [
        {
          consoleRow: { ...consoleKey, metadata: { server: "https://opencode.ai/console" } },
          requested: ["console-key"],
        },
        { consoleStatus: 401, requested: ["console-key", "go-key"] },
        { consoleStatus: 403, requested: ["console-key", "go-key"] },
        { consoleStatus: 500, requested: ["console-key"] },
        { active: 0, requested: ["go-key"] },
        { active: 0, environmentKey: "env-key", requested: ["go-key"] },
        { consoleRow: null, environmentKey: "env-key", requested: ["env-key"] },
        {
          consoleRow: {
            type: "oauth",
            methodID: "device",
            access: "token",
            refresh: "refresh",
            expires: 0,
          },
          requested: ["go-key"],
        },
        {
          consoleRow: { ...consoleKey, metadata: { server: "https://console.example" } },
          requested: ["go-key"],
        },
        { inline: true, requested: ["inline-key"] },
        { databaseFile: "selected.db", requested: ["console-key"] },
        { databaseFile: ":memory:", requested: ["go-key"] },
        { active: null, requested: ["console-key"] },
      ]) {
        database.exec("DELETE FROM credential");
        if (consoleRow !== null) {
          insert.run("cred_selected", "opencode", JSON.stringify(consoleRow), active, 2, 2);
          // Legacy selections follow creation order, even when an older key was updated later.
          insert.run(
            "cred_older",
            "opencode",
            JSON.stringify({ type: "key", key: "old-key" }),
            active === null ? null : 0,
            1,
            9,
          );
        }
        insert.run("cred_other", "other", JSON.stringify(consoleKey), 1, 10, 10);
        if (environmentKey !== undefined) {
          const storedGo = JSON.stringify({ type: "key", key: "go-key" });
          insert.run("cred_go", "opencode-go", storedGo, 1, 2, 2);
        }
        if (databaseFile === "selected.db") {
          yield* fs.writeFile(
            `${dataHome}/opencode/selected.db`,
            yield* fs.readFile(`${dataHome}/opencode/opencode.db`),
          );
          database
            .prepare("UPDATE credential SET value = ? WHERE id = 'cred_selected'")
            .run(JSON.stringify({ type: "key", key: "old-key" }));
        }
        const before = yield* fs.readFile(`${dataHome}/opencode/opencode.db`);
        const authorizations: string[] = [];
        const limits = yield* readOpenCodeGoUsageLimits({
          enabled: true,
          serverUrl: "",
          environment: {
            XDG_DATA_HOME: dataHome,
            ...(environmentKey !== undefined ? { OPENCODE_API_KEY: environmentKey } : {}),
            ...(databaseFile !== undefined ? { OPENCODE_DB: databaseFile } : {}),
            ...(inline
              ? { OPENCODE_AUTH_CONTENT: '{"opencode-go":{"type":"api","key":"inline-key"}}' }
              : {}),
          },
        }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              NodeAssert.equal(request.url, "https://opencode.ai/zen/go/v1/usage");
              const key = (request.headers.authorization ?? "").replace("Bearer ", "");
              authorizations.push(key);
              // The legacy key is expired in the regression; it only works in fallback scenarios.
              const status =
                key === "console-key" ? consoleStatus : requested.includes(key) ? 200 : 401;
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    { usage: { rolling: window, weekly: window, monthly: window } },
                    { status },
                  ),
                ),
              );
            }),
          ),
        );
        NodeAssert.deepEqual(authorizations, requested);
        NodeAssert.deepEqual(yield* fs.readFile(`${dataHome}/opencode/opencode.db`), before);
        NodeAssert.deepEqual(
          limits.unavailable,
          consoleStatus === 500
            ? { reason: "probeFailed", message: "OpenCode Go usage request failed (HTTP 500)." }
            : undefined,
        );
        NodeAssert.equal(limits.windows.length, consoleStatus === 500 ? 0 : 3);
        NodeAssert.equal(
          limits.credentialFingerprint,
          consoleStatus === 500 ? undefined : fingerprints.get(requested.at(-1)!),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

const runtimeMock = {
  state: {
    runVersionError: null as Error | null,
    versionStdout: DEFAULT_VERSION_STDOUT,
  },
  reset() {
    this.state.runVersionError = null;
    this.state.versionStdout = DEFAULT_VERSION_STDOUT;
  },
};

const OpenCodeRuntimeTestDouble: OpenCodeRuntime.OpenCodeRuntime["Service"] = {
  startOpenCodeServerProcess: () => Effect.die("A status check must not start a server"),
  runOpenCodeCommand: () =>
    runtimeMock.state.runVersionError
      ? Effect.fail(
          new OpenCodeRuntime.OpenCodeRuntimeError({
            operation: "runOpenCodeCommand",
            detail: runtimeMock.state.runVersionError.message,
            cause: runtimeMock.state.runVersionError,
          }),
        )
      : Effect.succeed({ stdout: runtimeMock.state.versionStdout, stderr: "", code: 0 }),
};

beforeEach(() => {
  runtimeMock.reset();
});

// As the instance registry hands them to the driver: a referenced password is already read.
const makeOpenCodeSettings = (overrides?: Partial<OpenCodeSettings>) => {
  const settings = decodeOpenCodeSettings({
    enabled: true,
    binaryPath: "opencode",
    serverUrl: "",
    serverPassword: "",
    customModels: [],
    ...overrides,
  });
  return { ...settings, serverPassword: settingsSecretLiteral(settings.serverPassword) };
};

const checkProvider = (
  settings: ReturnType<typeof makeOpenCodeSettings>,
  server = replayOpenCodeServer(OPENCODE_2_RESPONSES, settings.serverPassword),
  openCode2Models: Effect.Effect<
    ReadonlyArray<OpenCode2Model>,
    OpenCodeRuntime.OpenCodeRuntimeError
  > = Effect.succeed([]),
) =>
  checkOpenCodeProviderStatus(
    settings,
    probeOpenCodeRuntime(settings).pipe(
      Effect.provideService(HttpClient.HttpClient, server),
      Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, OpenCodeRuntimeTestDouble),
    ),
    openCode2Models,
  );

const checkServerProbeFailure = (serverUrl: string, detail: string) =>
  checkOpenCodeProviderStatus(
    makeOpenCodeSettings({ serverUrl }),
    Effect.fail(
      new OpenCodeRuntime.OpenCodeRuntimeError({ operation: "probeOpenCodeServer", detail }),
    ),
    Effect.succeed([]),
  );

describe("checkOpenCodeProviderStatus", () => {
  it.effect("lists a local OpenCode 2 binary's models in Full access only", () =>
    Effect.gen(function* () {
      const snapshot = yield* checkProvider(
        makeOpenCodeSettings(),
        undefined,
        Effect.succeed([
          { providerID: "opencode", id: "big-pickle", name: "Big Pickle", variants: [] },
          {
            providerID: "opencode",
            id: "space-bunny-free",
            name: "Space Bunny Free",
            variants: [{ id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }],
          },
          {
            providerID: "opencode-go",
            id: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            variants: [{ id: "low" }, { id: "high" }, { id: "max" }],
          },
        ]),
      );

      NodeAssert.equal(snapshot.status, "ready");
      NodeAssert.equal(snapshot.version, "2.0.18");
      NodeAssert.equal("installedVersion" in snapshot, false);
      NodeAssert.deepEqual(snapshot.supportedRuntimeModes, [
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ]);
      NodeAssert.deepEqual(
        snapshot.slashCommands.map((command) => command.name),
        ["compact"],
      );
      NodeAssert.deepEqual(
        snapshot.models.map((model) => model.slug),
        ["opencode/big-pickle", "opencode-go/deepseek-v4.1-flash", "opencode/space-bunny-free"],
      );
      const variant = snapshot.models.find((model) => model.slug === "opencode/space-bunny-free")
        ?.capabilities?.optionDescriptors?.[0];
      NodeAssert.deepEqual(
        variant?.type === "select" ? variant.options.map((option) => option.id) : [],
        [DEFAULT_VARIANT_CHOICE_ID, "low", "medium", "high", "xhigh"],
      );
      NodeAssert.equal(
        variant?.type === "select"
          ? variant.options.find((option) => option.id === "xhigh")?.label
          : undefined,
        "Extra High",
      );
      NodeAssert.equal(
        variant?.type === "select"
          ? variant.options.find((option) => option.isDefault === true)?.id
          : undefined,
        "medium",
      );
      const goVariant = snapshot.models.find(
        (model) => model.slug === "opencode-go/deepseek-v4.1-flash",
      )?.capabilities?.optionDescriptors?.[0];
      const goVariantIds =
        goVariant?.type === "select" ? goVariant.options.map((option) => option.id) : [];
      NodeAssert.deepEqual(goVariantIds, [DEFAULT_VARIANT_CHOICE_ID, "low", "high", "max"]);
      NodeAssert.equal(
        goVariant?.type === "select"
          ? goVariant.options.find((option) => option.isDefault)?.id
          : undefined,
        "high",
        "an OpenCode Go model badges the default reasoning variant Supaterm infers",
      );
    }),
  );

  it.effect("marks older releases of a family and deprecated models as legacy", () =>
    Effect.gen(function* () {
      const releases = [
        ["opencode", "opus-4-5", "claude-opus", "2025-11-24", "active"],
        ["opencode", "opus-5-5", "claude-opus", "2026-09-22", "active"],
        ["opencode", "opus-preview", "claude-opus", "2026-10-01", "deprecated"],
        ["opencode", "flash", "flash", "2026-09-10", "active"],
        ["opencode", "flash-free", "flash", "2026-09-10", "active"],
        ["opencode", "big-pickle", undefined, "2025-10-17", "active"],
        ["openrouter", "opus-4-5", "claude-opus", "2025-11-24", "active"],
        ["openrouter", "~vendor/flash-latest", "flash", "2026-09-10", "active", [1, 5]],
        ["openrouter", "vendor/flash-2", "flash", "2026-11-17", "active", [1, 5]],
        ["opencode", "gemini-4-argon", "gemini", "2026-10-13", "active", [2, 10]],
        ["opencode", "gemini-4-carbon", "gemini", "2026-11-10", "active", [2, 10]],
        ["opencode", "gemini-4-hydrogen", "gemini", "2026-11-12", "active", [1.5, 7.5]],
        ["opencode", "muse-wonder-1.0", "muse", "2026-10-12", "active", [4, 20]],
        ["opencode", "muse-ember-1.0", "muse", "2026-11-09", "active", [0.1, 0.5]],
        ["opencode", "llama-3.1-8b", "llama", "2026-07-23", "active", [0.05, 0.08]],
        ["opencode", "llama-3.3-70b", "llama", "2026-12-06", "active", [0.6, 0.8]],
      ] as const;
      const legacySlugs = (
        models: ReadonlyArray<{ readonly slug: string; readonly isLegacy?: boolean | undefined }>,
      ) => models.flatMap((model) => (model.isLegacy ? [model.slug] : [])).toSorted();
      // One OpenCode `family` can hold several model sizes: Carbon replaces Argon at its price,
      // while Hydrogen, Wonder, Ember and the 8b and 70b Llamas are other sizes.
      const expected = ["opencode/gemini-4-argon", "opencode/opus-4-5", "opencode/opus-preview"];

      const openCode2 = yield* checkProvider(
        makeOpenCodeSettings(),
        undefined,
        Effect.succeed(
          releases.map(([providerID, id, family, releaseDate, status, cost]) => ({
            providerID,
            id,
            name: id,
            variants: [],
            family,
            released: Date.parse(releaseDate),
            deprecated: status === "deprecated",
            ...(cost ? { price: `${cost[0]}/${cost[1]}` } : {}),
          })),
        ),
      );
      NodeAssert.deepEqual(legacySlugs(openCode2.models), expected);
    }),
  );

  it.effect.each([
    { name: "a local binary", settings: {} },
    {
      name: "a configured server",
      settings: { serverUrl: "http://127.0.0.1:9999", serverPassword: "secret-password" },
    },
  ])("reports OpenCode 1.x from $name as installed and unsupported", ({ settings }) =>
    Effect.gen(function* () {
      runtimeMock.state.versionStdout = "1.18.32\n";
      const snapshot = yield* checkProvider(
        makeOpenCodeSettings(settings),
        replayOpenCodeServer(OPENCODE_1_RESPONSES, "secret-password"),
        Effect.die("OpenCode 1.x must not load the OpenCode 2 model list"),
      );

      NodeAssert.equal(snapshot.installed, true);
      NodeAssert.equal(snapshot.version, "1.18.32");
      NodeAssert.equal(snapshot.status, "error");
      NodeAssert.equal(
        snapshot.message,
        "OpenCode 1.x is no longer supported. Run `npm uninstall -g opencode-ai`, then `npm install -g @opencode/cli`, and refresh provider status.",
      );
      NodeAssert.deepEqual(snapshot.models, []);
    }),
  );
});

describe("checkOpenCodeProviderStatus with configured server URL", () => {
  it.effect.each(["401 Unauthorized", "status=403 body={}"])(
    "keeps explicit authentication rejection actionable: %s",
    (detail) =>
      Effect.gen(function* () {
        const snapshot = yield* checkServerProbeFailure("http://127.0.0.1:9999", detail);

        NodeAssert.equal(snapshot.status, "error");
        NodeAssert.equal(snapshot.auth.status, "unauthenticated");
        NodeAssert.equal(
          snapshot.message,
          "OpenCode server rejected authentication. Check the server URL and password.",
        );
      }),
  );

  it.effect("checks a configured OpenCode 2 server through its own version", () =>
    Effect.gen(function* () {
      const settings = makeOpenCodeSettings({
        serverUrl: "http://127.0.0.1:9999",
        serverPassword: "secret-password",
      });
      const snapshot = yield* checkProvider(
        settings,
        replayOpenCodeServer(OPENCODE_2_RESPONSES, "secret-password"),
      );

      NodeAssert.equal(snapshot.status, "warning");
      NodeAssert.equal(snapshot.version, "2.0.18");
      NodeAssert.equal("installedVersion" in snapshot, false);
      NodeAssert.deepEqual(snapshot.supportedRuntimeModes, [
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ]);
    }),
  );

  it.effect("refuses an OpenCode 2 server the compatibility policy rates broken", () =>
    Effect.gen(function* () {
      const settings = makeOpenCodeSettings({
        serverUrl: "http://127.0.0.1:9999",
        serverPassword: "secret-password",
      });
      const snapshot = yield* checkOpenCodeProviderStatus(
        settings,
        probeOpenCodeRuntime(settings).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            replayOpenCodeServer(OPENCODE_2_RESPONSES, "secret-password"),
          ),
          Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, OpenCodeRuntimeTestDouble),
        ),
        Effect.succeed([]),
        () =>
          Effect.succeed({
            status: "broken" as const,
            recommendedVersion: null,
            recommendedRange: ">=2.0.19",
            message:
              "This provider version is known to be incompatible with this Supaterm release.",
          }),
      );

      NodeAssert.equal(snapshot.status, "error");
      NodeAssert.equal(
        snapshot.message,
        "OpenCode 2.0.18 does not work with this Supaterm release. Update OpenCode to >=2.0.19, then retry.",
      );
    }),
  );
});

const model = (id: string): OpenCode2Model => ({
  providerID: "github-copilot",
  id,
  name: id,
  variants: [],
});

it.effect("publishes the catalog OpenCode lists after its startup snapshot had settled", () =>
  Effect.gen(function* () {
    const startup = [model("startup-only")];
    const live = [model("live-only"), model("alternate")];
    let listed = startup;
    const read = Effect.sync(() => listed);
    const events = yield* Queue.unbounded<{ readonly type: string }>();
    const watch = yield* makeOpenCode2CatalogWatch();
    const seen: Array<ReadonlyArray<OpenCode2Model> | undefined> = [];
    yield* Stream.runForEach(watch.changes, (catalog) =>
      Effect.sync(() => seen.push(catalog)),
    ).pipe(Effect.forkScoped);
    const load = yield* makeOpenCode2ModelLoader(
      watch
        .follow("server", Effect.succeed(Stream.fromQueue(events)), read)
        .pipe(Effect.andThen(read)),
    );
    const check = yield* Effect.forkChild(load);
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(yield* Fiber.join(check), startup);

    // Discovery ends long after two reads agreed, and only the event says so.
    yield* TestClock.adjust("6 seconds");
    listed = live;
    yield* Queue.offer(events, { type: "session.updated" });
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), startup);
    yield* Queue.offer(events, { type: "model.updated" });
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), live);

    listed = live.toReversed();
    yield* Queue.offer(events, { type: "model.updated" });
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), listed);
  }),
);

it.effect("keeps the last listed catalog once its server has stopped", () =>
  Effect.gen(function* () {
    const live = [model("live-only")];
    let running = true;
    const read = Effect.suspend(() =>
      running
        ? Effect.succeed(live)
        : Effect.fail(
            new OpenCodeRuntime.OpenCodeRuntimeError({
              operation: "model.list",
              detail: "stopped",
            }),
          ),
    );
    const events = yield* Queue.unbounded<{ readonly type: string }, "closed">();
    const watch = yield* makeOpenCode2CatalogWatch();
    const seen: Array<ReadonlyArray<OpenCode2Model> | undefined> = [];
    yield* Stream.runForEach(watch.changes, (catalog) =>
      Effect.sync(() => seen.push(catalog)),
    ).pipe(Effect.forkScoped);
    const follow = watch.follow("server", Effect.succeed(Stream.fromQueue(events)), read);
    yield* follow;
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), live);

    running = false;
    yield* Queue.offer(events, { type: "model.updated" });
    yield* Queue.fail(events, "closed");
    yield* TestClock.adjust("10 seconds");
    NodeAssert.deepEqual(seen.at(-1), live);

    // The next check's read follows the restarted server instead of the ended stream.
    running = true;
    const restarted = yield* Queue.unbounded<{ readonly type: string }>();
    const next = [model("after-restart")];
    yield* watch.follow(
      "server",
      Effect.succeed(Stream.fromQueue(restarted)),
      Effect.succeed(next),
    );
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), next);
  }),
);

it("uses the first listed OpenCode 2 model when no default is reported", () => {
  const catalog: ReadonlyArray<OpenCode2Model> = [
    { providerID: "openai", id: "gpt-5.5", name: "GPT 5.5", variants: [] },
    { providerID: "anthropic", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", variants: [] },
    {
      providerID: "opencode-go",
      id: "beam-contributor",
      name: "Beam Contributor",
      providerName: "OpenCode Go",
      variants: [],
      price: "0/0",
    },
  ];
  const models = openCode2ProviderModels({ customModels: [] }, catalog);
  NodeAssert.deepEqual(
    models.filter((model) => model.isDefault).map((model) => model.slug),
    ["openai/gpt-5.5"],
  );
});
