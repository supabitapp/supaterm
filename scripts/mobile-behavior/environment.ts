// oxlint-disable effecttsgo/node-builtin-import -- the eval owns a server subprocess and a scratch workspace.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { shellArg } from "./target.ts";
import { scriptedFxPath } from "./fake-fx.ts";
import { freePort } from "../metrics/core/run.ts";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts/environment";
import { DEFAULT_MODEL_BY_PROVIDER } from "@supaterm/contracts/model";
import {
  OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadProjection,
} from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { WsRpcGroup } from "@supaterm/contracts/rpc";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const EVAL_INSTANCE = ProviderInstanceId.make("evalbot");
const EVAL_MODEL = "default";

export const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

export class EnvironmentError extends Schema.TaggedError<EnvironmentError>()("EnvironmentError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export const spawnLogged = Effect.fn("environment.spawnLogged")(function* (
  command: ChildProcess.Command,
  logPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const logs = yield* Scope.fork(yield* Effect.scope);
  const handle = yield* spawner.spawn(command);
  yield* handle.all.pipe(Stream.run(fs.sink(logPath)), Effect.ignore, Effect.forkIn(logs));
  return handle;
});

// The server listens before it serves and answers 503 until startup finishes.
const waitForServing = Effect.fn("environment.waitForServing")(function* (origin: string) {
  const http = yield* HttpClient.HttpClient;
  for (let attempt = 0; attempt < 120; attempt++) {
    const status = yield* http.get(`${origin}/.well-known/supaterm/environment`).pipe(
      Effect.map((response) => response.status),
      Effect.orElseSucceed(() => 0),
    );
    if (status !== 0 && status !== 503) return;
    yield* Effect.sleep("500 millis");
  }
  return yield* new EnvironmentError({
    message: `The server at ${origin} never finished starting.`,
  });
});

const runCli = (env: NodeJS.ProcessEnv, args: ReadonlyArray<string>) =>
  Effect.try({
    try: () => {
      const result = NodeChildProcess.spawnSync(
        process.execPath,
        ["apps/server/src/bin.ts", ...args],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
          env,
        },
      );
      if (result.status !== 0) throw new Error(result.stderr);
      return { stdout: result.stdout, stderr: result.stderr };
    },
    catch: (cause) =>
      new EnvironmentError({ message: `bin.ts ${args.join(" ")} failed: ${cause}` }),
  });

function writeScratch(baseDir: string) {
  const workspace = NodePath.join(baseDir, "workspace/acme-app");
  const control = NodePath.join(baseDir, "control");
  NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
  NodeFS.mkdirSync(control, { recursive: true });
  NodeFS.mkdirSync(workspace, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(workspace, "README.md"), "# acme app\n");
  const skill = NodePath.join(workspace, ".fx/skills/eval-notes");
  NodeFS.mkdirSync(skill, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(skill, "SKILL.md"),
    "---\nname: eval-notes\ndescription: Takes notes for the eval.\n---\nTake notes.\n",
  );
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", ["-C", workspace, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=eval", "-c", "user.email=eval@example.com", "commit", "-qm", "init");
  const launcher = NodePath.join(baseDir, "fx");
  NodeFS.writeFileSync(
    launcher,
    `#!/bin/sh\nexec ${shellArg(process.execPath)} ${shellArg(scriptedFxPath)} "$@"\n`,
    { mode: 0o700 },
  );
  NodeFS.writeFileSync(
    NodePath.join(baseDir, "userdata/settings.json"),
    JSON.stringify({
      publicRelayEnabled: false,
      defaultModelSelection: { instanceId: EVAL_INSTANCE, model: EVAL_MODEL },
      providerInstances: {
        ...Object.fromEntries(
          Object.keys(DEFAULT_MODEL_BY_PROVIDER).map((driver) => [
            driver,
            {
              driver,
              enabled: false,
              config: { binaryPath: "/usr/bin/false" },
            },
          ]),
        ),
        [EVAL_INSTANCE]: {
          driver: "fx",
          enabled: true,
          displayName: "Eval Bot",
          environment: [{ name: "SUPATERM_EVAL_FX_CONTROL_DIR", value: control }],
          config: { enabled: true, binaryPath: launcher },
        },
      },
    }),
  );
  return { workspace, control };
}

export const bindHost = (deviceHost: string) =>
  ["127.0.0.1", "10.0.2.2", "localhost"].includes(deviceHost) ? "127.0.0.1" : "0.0.0.0";

export interface EnvironmentOptions {
  readonly prepareWorkspace?: (
    workspace: string,
  ) => Effect.Effect<void, { readonly message: string }>;
  readonly serverEnv?: Readonly<Record<string, string>>;
}

export const startEnvironment = Effect.fn("environment.start")(function* (
  input: {
    readonly baseDir: string;
    readonly deviceHost: string;
  } & EnvironmentOptions,
) {
  const baseDir = NodeFS.mkdtempSync(NodePath.join(input.baseDir, "env-"));
  const { workspace, control } = writeScratch(baseDir);
  if (input.prepareWorkspace)
    yield* input
      .prepareWorkspace(workspace)
      .pipe(
        Effect.mapError(
          (cause) =>
            new EnvironmentError({ message: `Preparing the workspace failed: ${cause.message}` }),
        ),
      );
  const home = NodePath.join(baseDir, "home");
  NodeFS.mkdirSync(home, { recursive: true });
  const { PATH, TMPDIR, LANG, SHELL } = yield* HostProcess.Environment;
  const env = {
    PATH: [NodePath.dirname(process.execPath), PATH].filter(Boolean).join(NodePath.delimiter),
    TMPDIR,
    LANG,
    SHELL,
    ...input.serverEnv,
    HOME: home,
    USERPROFILE: home,
    SUPATERM_HOME: baseDir,
    OTEL_SDK_DISABLED: "true",
  };
  const port = yield* freePort;
  yield* spawnLogged(
    ChildProcess.make(
      process.execPath,
      [
        "apps/server/src/bin.ts",
        "serve",
        "--host",
        bindHost(input.deviceHost),
        "--port",
        String(port),
        "--base-dir",
        baseDir,
        "--no-browser",
        "--log-level",
        "warn",
      ],
      {
        cwd: REPO_ROOT,
        stdin: "ignore",
        extendEnv: false,
        env,
        forceKillAfter: "10 seconds",
      },
    ),
    NodePath.join(baseDir, "server.log"),
  ).pipe(
    Effect.mapError(
      (cause) => new EnvironmentError({ message: "Starting the server failed.", cause }),
    ),
  );
  const origin = `http://127.0.0.1:${port}`;
  yield* waitForServing(origin);
  const issued = yield* runCli(env, [
    "auth",
    "session",
    "issue",
    "--base-dir",
    baseDir,
    "--token-only",
  ]);
  const lastLine = (text: string) =>
    text
      .split("\n")
      .filter((line) => line.trim())
      .at(-1)
      ?.trim();
  const token = lastLine(issued.stdout) ?? lastLine(issued.stderr) ?? "";
  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.setHeader(
          ORCHESTRATION_PROTOCOL_HEADER,
          String(ORCHESTRATION_PROTOCOL_VERSION),
        ),
      ),
    ),
    HttpClient.filterStatusOk,
  );
  const descriptor = yield* http
    .get(`${origin}/.well-known/supaterm/environment`)
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)));
  const shell = () =>
    http
      .get(`${origin}/api/orchestration/shell`)
      .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(OrchestrationV2ShellSnapshot)));
  const createProject = Effect.fn("environment.createProject")(function* (
    title: string,
    workspaceRoot: string,
  ) {
    const projectId = ProjectId.make(yield* uuid);
    yield* http.execute(
      HttpClientRequest.post(`${origin}/api/projects/mutate`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          type: "project.create",
          commandId: yield* uuid,
          projectId,
          title,
          workspaceRoot,
        }),
      ),
    );
    return projectId;
  });
  const projectId = yield* createProject("acme-app", workspace);
  const ticket = yield* http
    .execute(HttpClientRequest.post(`${origin}/api/auth/websocket-ticket`))
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ ticket: Schema.String }))),
    );
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket.ticket)}`,
        ),
      ),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(NodeWS.layerWebSocketConstructor),
    ),
  );
  const client = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
  const environmentId = EnvironmentId.make(descriptor.environmentId);

  const command = Effect.map(uuid, CommandId.make);
  const projection = (threadId: ThreadId) =>
    client["orchestration.getThreadProjection"]({ threadId });

  const create = Effect.fn("environment.create")(function* (
    title: string,
    prompt?: string,
    project: ProjectId = projectId,
  ) {
    const threadId = ThreadId.make(yield* uuid);
    yield* client["orchestration.launchThread"]({
      commandId: yield* command,
      threadId,
      projectId: project,
      title,
      modelSelection: { instanceId: EVAL_INSTANCE, model: EVAL_MODEL },
      runtimeMode: "approval-required",
      workspaceStrategy: { type: "root" },
      ...(prompt === undefined ? {} : { initialMessage: { text: prompt, attachments: [] } }),
    });
    return threadId;
  });

  const launch = (title: string, prompt: string) => create(title, prompt);

  const until = Effect.fn("environment.until")(function* <A>(
    description: string,
    threadId: ThreadId,
    pick: (value: OrchestrationV2ThreadProjection) => A | undefined,
  ) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const found = pick(yield* projection(threadId));
      if (found !== undefined) return found;
      yield* Effect.sleep("200 millis");
    }
    return yield* new EnvironmentError({ message: `Thread ${threadId} never had ${description}.` });
  });

  const send = Effect.fn("environment.send")(function* (threadId: ThreadId, text: string) {
    yield* client["orchestration.dispatchCommand"]({
      type: "message.dispatch",
      commandId: yield* command,
      threadId,
      messageId: MessageId.make(yield* uuid),
      text,
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "server",
    });
  });

  const isSettled = (value: OrchestrationV2ThreadProjection) =>
    value.runs.length > 0 &&
    value.runs.every((run) =>
      ["completed", "failed", "interrupted", "cancelled"].includes(run.status),
    );

  const settled = Effect.fn("environment.settled")(function* (threadId: ThreadId) {
    for (let attempt = 0; attempt < 600; attempt++) {
      const value = yield* projection(threadId);
      if (isSettled(value)) return value;
      yield* Effect.sleep("200 millis");
    }
    return yield* new EnvironmentError({ message: `Thread ${threadId} never settled.` });
  });

  const delivered = Effect.fn("environment.delivered")(function* (
    threadId: ThreadId,
    text: string,
  ) {
    const head = yield* client["orchestration.subscribeThread"]({ threadId }).pipe(
      Stream.filter((item) =>
        item.kind === "snapshot"
          ? item.projection.messages.some((message) => message.text === text)
          : item.kind === "event" &&
            item.event.type === "message.updated" &&
            item.event.payload.text === text,
      ),
      Stream.runHead,
      Effect.timeoutOption("30 seconds"),
    );
    return Option.isSome(Option.flatten(head));
  });

  const completed = Effect.fn("environment.completed")(function* (threadId: ThreadId) {
    const value = yield* settled(threadId);
    if (value.runs.some((run) => run.status !== "completed"))
      return yield* new EnvironmentError({
        message: `Scripted provider did not complete thread ${threadId}.`,
      });
  });

  const longThread = Effect.fn("environment.longThread")(function* (title: string, turns: number) {
    const threadId = yield* launch(title, "Summarize the module. [[eval:stream:400:0]]");
    yield* completed(threadId);
    for (let turn = 1; turn < turns; turn++) {
      const text = `Next part ${turn}. [[eval:stream:${turn % 3 === 0 ? 900 : 300}:0]]`;
      yield* send(threadId, text);
      yield* until("its next message", threadId, (value) =>
        value.messages.some((message) => message.text === text) ? true : undefined,
      );
      yield* completed(threadId);
    }
    return threadId;
  });

  return {
    launchLockable: Effect.fn("environment.launchLockable")(function* (title: string) {
      const root = NodePath.join(baseDir, `workspace/locked-${(yield* uuid).slice(0, 6)}`);
      NodeFS.mkdirSync(root, { recursive: true });
      const project = yield* createProject("locked", root);
      const threadId = yield* create(title, undefined, project);
      const lock = client["server.updateSettings"]({
        patch: {
          projectSettingsOverrides: {
            [project]: { providerInstances: { [EVAL_INSTANCE]: { enabled: false } } },
          },
        },
      });
      return { threadId, lock };
    }),

    archiveAllExcept: Effect.fn("environment.archiveAllExcept")(function* (keep: ThreadId) {
      for (const thread of (yield* shell()).threads) {
        if (thread.id === keep) continue;
        yield* client["orchestration.dispatchCommand"]({
          type: "thread.archive",
          commandId: yield* command,
          threadId: thread.id,
        });
      }
    }),

    interruptAll: Effect.fn("environment.interruptAll")(function* () {
      const threads = (yield* shell()).threads;
      for (const thread of threads)
        for (const run of (yield* projection(thread.id)).runs) {
          if (["completed", "failed", "interrupted", "cancelled"].includes(run.status)) continue;
          yield* client["orchestration.dispatchCommand"]({
            type: "run.interrupt",
            commandId: yield* command,
            threadId: thread.id,
            runId: run.id,
          });
        }
      for (const thread of threads)
        if ((yield* projection(thread.id)).runs.length) yield* settled(thread.id);
    }),
    createEmptyThread: (title: string) => create(title),
    delivered,
    waitForPendingInput: (threadId: ThreadId) =>
      until("a pending question", threadId, (value) =>
        value.runtimeRequests.find((request) => request.status === "pending"),
      ),
    waitForSubagents: (threadId: ThreadId) =>
      until("running subagents", threadId, (value) =>
        value.subagents.length >= 2 ? value.subagents : undefined,
      ),
    origin,
    environmentId,
    archive: (threadId: ThreadId) =>
      command.pipe(
        Effect.flatMap((commandId) =>
          client["orchestration.dispatchCommand"]({ type: "thread.archive", commandId, threadId }),
        ),
        Effect.asVoid,
      ),
    unpin: (threadId: ThreadId) =>
      command.pipe(
        Effect.flatMap((commandId) =>
          client["orchestration.dispatchCommand"]({ type: "thread.unpin", commandId, threadId }),
        ),
        Effect.asVoid,
      ),

    forkSideChat: Effect.fn("environment.forkSideChat")(function* (
      source: ThreadId,
      title: string,
    ) {
      const targetThreadId = ThreadId.make(yield* uuid);
      yield* client["orchestration.dispatchCommand"]({
        type: "thread.fork",
        commandId: yield* command,
        createdBy: "user",
        creationSource: "server",
        sourceThreadId: source,
        targetThreadId,
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        title,
      });
      return targetThreadId;
    }),
    projection,
    launch,
    send,
    settled,
    longThread,
    shell,
    release: (key: string) =>
      Effect.sync(() => NodeFS.writeFileSync(NodePath.join(control, `release-${key}`), "")),
    pairingUrl: () =>
      runCli(env, [
        "auth",
        "pairing",
        "create",
        "--base-dir",
        baseDir,
        "--base-url",
        `http://${input.deviceHost}:${port}`,
        "--ttl",
        "15m",
        "--label",
        "mobile-behavior-eval",
      ]).pipe(
        Effect.flatMap((out) => {
          const url = /Pair URL:\s*(\S+)/.exec(`${out.stdout}\n${out.stderr}`)?.[1];
          return url
            ? Effect.succeed(url)
            : Effect.fail(new EnvironmentError({ message: "No pairing URL in CLI output." }));
        }),
      ),
  };
}, Effect.provide(FetchHttpClient.layer));

export type EvalEnvironment = Effect.Success<ReturnType<typeof startEnvironment>>;
