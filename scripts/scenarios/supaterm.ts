/// <reference lib="dom" />
// `test` for web scenarios: e2e's web test plus `supaterm`, which seeds state and opens the signed-in
// app. `supaterm-mobile.ts` is the same for the iOS app.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { test as base, type Cookie } from "@e2e-dev/web";
import { CommandId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import type { ProjectMutation } from "@supaterm/contracts/project";
import { WsRpcGroup } from "@supaterm/contracts/rpc";
import type { ClientSettings } from "@supaterm/contracts/settings";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { SOCKET_FRAME_PART_PREFIX } from "@supaterm/shared/socketFrameParts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Cookies from "effect/http/Cookies";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

import { APP_DIR, SCENARIO_HOME } from "../e2e.config.ts";
import { run, ScenarioError } from "./shell.ts";
import { SCENARIO_GIT_ENV } from "./start-app.ts";

// The scenario's own git commands read no developer config either.
Object.assign(Effect.runSync(HostProcess.Environment), SCENARIO_GIT_ENV);

export interface SupatermState {
  /** Creates a git repository holding `files` and adds it as a project. Returns its path. */
  readonly project: (
    title: string,
    files?: Readonly<Record<string, string | Uint8Array>>,
  ) => Promise<string>;
  /**
   * Starts a thread in a project and plays one replayed turn per message before returning.
   * `model` is a dev replay recording: showcase, todo-list, approval, question, multi-turn,
   * command-output.
   */
  readonly thread: (input: {
    readonly project: string;
    readonly title: string;
    readonly messages: ReadonlyArray<string>;
    readonly model?: string;
  }) => Promise<SupatermThread>;
}

export interface SupatermThread {
  readonly threadId: string;
}

interface WaitingThreadInput {
  readonly project: string;
  readonly message: string;
  readonly model: string;
  readonly provider?: string;
  readonly title?: string;
  readonly worktree?: string;
}

export interface Supaterm extends SupatermState {
  readonly waitingThread: (input: WaitingThreadInput) => Promise<SupatermThread>;
  readonly connectEnvironment: (host: string, code: string) => Promise<void>;
  /**
   * Opens the app, signed in, at a path or on a thread `supaterm.thread` returned. Opening the thread
   * by its link is the reliable way to reach it: a sidebar row covers its own title text.
   */
  readonly open: (
    target?: string | SupatermThread,
    settings?: Partial<ClientSettings>,
  ) => Promise<void>;
}

/** e2e's fixtures are promise functions; this is the one place an Effect becomes a promise. */
export const runPromise = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(NodeServices.layer)));

const decodeLaunched = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

const decodeRuntimeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.String, startedAt: Schema.String })),
);

type ServerApi = {
  readonly client: HttpApiClient.ForApi<typeof EnvironmentHttpApi>;
  readonly headers: { readonly authorization: string };
};

/**
 * One API client per running server, signed in once. Each CLI call starts a process that takes
 * about 0.7 s before it does anything, so per-test state goes through the server's HTTP API. A
 * server started again on the same home, as the second server is for each test, gets a new one.
 */
const serverApis = new Map<string, Promise<ServerApi>>();

const uuid = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.uuidV4()),
  Effect.provide(NodeCrypto.layer),
);

/** State for the server on `home`, made through the app's own CLI and API: real events, not inserted rows. */
export function makeState(home: string, env: NodeJS.ProcessEnv = {}) {
  const cli = Effect.fn("scenario.cli")(function* (
    args: ReadonlyArray<string>,
    allowExit: ReadonlyArray<number> = [0],
  ) {
    const hostEnvironment = yield* HostProcess.Environment;
    return yield* run(
      yield* HostProcess.ExecutablePath,
      ["apps/server/src/bin.ts", ...args, "--base-dir", home],
      {
        cwd: APP_DIR,
        env: { PATH: hostEnvironment.PATH, HOME: hostEnvironment.HOME, ...env },
        allowExit,
      },
    );
  });

  // The server writes its origin beside its database once it listens. It also prints its pairing
  // token, which can come first, so a missing file is read again.
  const runtimeState = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* decodeRuntimeState(
      yield* fs.readFileString(path.join(home, "userdata", "server-runtime.json")),
    );
  }).pipe(
    Effect.retry({
      schedule: Schedule.spaced("50 millis"),
      times: 100,
      while: (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
    }),
  );
  const connect = Effect.fn("scenario.connect")(function* (origin: string) {
    const issued = yield* cli(["auth", "session", "issue", "--token-only", "--label", "scenario"]);
    const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: origin });
    return { client, headers: { authorization: `Bearer ${issued.stdout.trim()}` } };
  }, Effect.provide(FetchHttpClient.layer));
  const api = Effect.gen(function* () {
    const { origin, startedAt } = yield* runtimeState;
    const key = `${home}\n${origin}\n${startedAt}`;
    return yield* Effect.tryPromise({
      try: () => {
        const known = serverApis.get(key);
        if (known !== undefined) return known;
        const connecting = runPromise(connect(origin));
        serverApis.set(key, connecting);
        // A failed sign-in is not kept: the next test tries again.
        connecting.catch(() => serverApis.delete(key));
        return connecting;
      },
      catch: (cause) => new ScenarioError({ message: `Could not reach the server API: ${cause}` }),
    });
  });
  const mutate = Effect.fn("scenario.mutate")(function* (mutation: ProjectMutation) {
    const { client, headers } = yield* api;
    return yield* client.projects
      .mutate({ headers, payload: mutation })
      .pipe(
        Effect.mapError((cause) => new ScenarioError({ message: `${mutation.type}: ${cause}` })),
      );
  });
  const project = Effect.fn("scenario.project")(function* (
    title: string,
    files: Readonly<Record<string, string | Uint8Array>>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Its own folder per test: the server and this home outlive one test.
    yield* fs.makeDirectory(path.join(home, "workspaces"), { recursive: true });
    const parent = yield* fs.makeTempDirectory({
      directory: path.join(home, "workspaces"),
      prefix: "w-",
    });
    const workspace = path.join(parent, title);
    for (const [file, content] of Object.entries({ "README.md": "", ...files })) {
      yield* fs.makeDirectory(path.dirname(path.join(workspace, file)), { recursive: true });
      yield* typeof content === "string"
        ? fs.writeFileString(path.join(workspace, file), content)
        : fs.writeFile(path.join(workspace, file), content);
    }
    const git = (args: ReadonlyArray<string>) => run("git", args, { cwd: workspace });
    const author = ["-c", "user.name=Scenario", "-c", "user.email=scenario@example.invalid"];
    yield* git(["init", "--quiet", "--initial-branch=main"]);
    yield* git(["add", "--all"]);
    yield* git([...author, "commit", "--quiet", "--message", "Initial commit"]);
    yield* mutate({
      type: "project.create",
      commandId: CommandId.make(yield* uuid),
      projectId: ProjectId.make(yield* uuid),
      title,
      workspaceRoot: workspace,
    });
    return workspace;
  });

  const thread = Effect.fn("scenario.thread")(function* (input: {
    readonly project: string;
    readonly title: string;
    readonly messages: ReadonlyArray<string>;
    readonly model?: string;
  }) {
    // Exit code 2 means the turn waits for an answer, which a scenario may want to start from.
    const turn = (args: ReadonlyArray<string>) =>
      cli(["thread", ...args, "--wait", "--json"], [0, 2]);
    const [first = "Start", ...rest] = input.messages;
    const replay = ["--provider", "devReplay", "--model", input.model ?? "multi-turn"];
    const started = yield* turn(["start", input.project, first, "--title", input.title, ...replay]);
    const { threadId } = yield* decodeLaunched(started.stdout);
    for (const message of rest) yield* turn(["send", threadId, message]);
    return { threadId } satisfies SupatermThread;
  });

  return {
    cli,
    state: {
      project: (title, files = {}) => runPromise(project(title, files)),
      thread: (input) => runPromise(thread(input)),
    } satisfies SupatermState,
    // The server outlives the test, so the next one must find none of this one's projects,
    // whether the fixture or the app made them; a failed clone goes with its project.
    cleanup: Effect.gen(function* () {
      const { client, headers } = yield* api;
      const { projects } = yield* client.projects
        .snapshot({ headers })
        .pipe(Effect.mapError((cause) => new ScenarioError({ message: `projects: ${cause}` })));
      yield* Effect.forEach(
        projects,
        (project) =>
          Effect.flatMap(uuid, (commandId) =>
            mutate({
              type: "project.delete",
              commandId: CommandId.make(commandId),
              projectId: project.id,
              force: true,
            }),
          ),
        { discard: true },
      );
    }),
  };
}

const sameSite = { lax: "Lax", strict: "Strict", none: "None" } as const;

/**
 * Signs in the way the pairing page does and returns the session cookies. Opening the page
 * instead races its reload after sign-in against the test's next `app.open`.
 */
const signIn = Effect.fn("scenario.signIn")(function* (baseUrl: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const credential = yield* fs.readFileString(path.join(SCENARIO_HOME, "browser-dev-token"));
  const client = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl });
  // Only the cookies are read: a proof runs this against a base server whose body may differ.
  const response = yield* client.auth
    .browserSession({ payload: { credential }, responseMode: "response-only" })
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.retry({
        schedule: Schedule.spaced("500 millis"),
        while: (error) => {
          if (!HttpClientError.isHttpClientError(error)) return false;
          const status = error.response?.status;
          return (
            error.reason._tag === "TransportError" ||
            status === 502 ||
            status === 503 ||
            status === 504
          );
        },
      }),
      Effect.timeout("15 seconds"),
    );
  // Drops the expired cookies that only clear an older session.
  const cookies = Cookies.mergeIntoArray(
    [],
    baseUrl,
    response.cookies,
    yield* Clock.currentTimeMillis,
  );
  return cookies.map(({ name, value, options = {} }): Cookie => ({
    name,
    value,
    // The server sets no Domain and `Path=/`, which is what a cookie for the origin gets.
    url: baseUrl,
    ...(options.expires && { expires: Math.floor(options.expires.getTime() / 1000) }),
    ...(options.httpOnly !== undefined && { httpOnly: options.httpOnly }),
    ...(options.secure !== undefined && { secure: options.secure }),
    ...(options.sameSite && { sameSite: sameSite[options.sameSite] }),
  }));
}, Effect.provide(FetchHttpClient.layer));

/** The id every thread link starts with, asked of the server the app talks to. */
export const environmentId = (baseUrl: string) =>
  HttpClient.get(`${baseUrl}/.well-known/supaterm/environment`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(
      HttpClientResponse.schemaBodyJson(Schema.Struct({ environmentId: Schema.String })),
    ),
    Effect.map((environment) => environment.environmentId),
    Effect.provide(FetchHttpClient.layer),
  );

/** The typed RPC client of the server on `home` at `origin`, signed in through its own CLI. */
export const rpcClient = Effect.fn("scenario.rpcClient")(function* (home: string, origin: string) {
  const issued = yield* makeState(home).cli(["auth", "session", "issue", "--token-only"]);
  const { ticket } = yield* HttpClient.execute(
    HttpClientRequest.post(`${origin}/api/auth/websocket-ticket`).pipe(
      HttpClientRequest.bearerToken(issued.stdout.trim()),
    ),
  ).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ ticket: Schema.String }))),
    Effect.provide(FetchHttpClient.layer),
  );
  // Built into the caller's scope: `Effect.provide` would close the socket once `make` returns.
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket)}`,
        ),
      ),
      Layer.provide(RpcSerialization.layerJson),
      Layer.provide(NodeWS.layerWebSocketConstructor),
    ),
  );
  return yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
});

const waitingThread = Effect.fn("scenario.waitingThread")(function* (
  origin: string,
  input: WaitingThreadInput,
) {
  const { stdout } = yield* makeState(SCENARIO_HOME).cli([
    "thread",
    "start",
    input.project,
    input.message,
    "--provider",
    input.provider ?? "devReplay",
    "--model",
    input.model,
    ...(input.title ? ["--title", input.title] : []),
    ...(input.worktree ? ["--worktree", input.worktree] : []),
    "--json",
  ]);
  const { threadId } = yield* decodeLaunched(stdout);
  const client = yield* rpcClient(SCENARIO_HOME, origin);
  yield* client["orchestration.subscribeThread"]({ threadId }).pipe(
    Stream.filter((item) =>
      item.kind === "snapshot"
        ? item.projection.runtimeRequests.some((request) => request.status === "pending")
        : item.kind === "event" &&
          item.event.type === "runtime-request.updated" &&
          item.event.payload.status === "pending",
    ),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.timeout("30 seconds"),
  );
  return { threadId };
}, Effect.scoped);

declare global {
  interface Window {
    /** Calls `listener` with each whole text frame `socket` receives, its parts joined. */
    readSocketFrames: (
      socket: WebSocket,
      listener: (frame: string, event: MessageEvent) => void,
    ) => void;
  }
}

/** Runs in the page: the server splits a long frame into parts, each but the last prefixed. */
function installSocketFrameReader(partPrefix: string) {
  window.readSocketFrames = (socket, listener) => {
    let pending = "";
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      if (event.data.startsWith(partPrefix)) {
        pending += event.data.slice(partPrefix.length);
        return;
      }
      const frame = pending + event.data;
      pending = "";
      listener(frame, event);
    });
  };
}

export const test = base.extend<{ supaterm: Supaterm }>({
  supaterm: async ({ app, browser, screen }, use) => {
    const { state, cleanup } = makeState(SCENARIO_HOME);
    await browser.addInitScript(installSocketFrameReader, SOCKET_FRAME_PART_PREFIX);
    await use({
      ...state,
      waitingThread: (input) => runPromise(waitingThread(app.baseUrl, input)),
      connectEnvironment: async (host, code) => {
        await screen.getByRole("button", "Connect an environment").tap();
        const dialog = screen.getByRole("dialog", "Connect an environment", { exact: true });
        await dialog.getByRole("button", "Address and code", { exact: true }).tap();
        await dialog.getByRole("textbox", "Host", { exact: true }).fill(host);
        await dialog.getByPlaceholder("PAIRCODE").fill(code);
        await dialog.getByRole("button", "Connect", { exact: true }).tap();
        await dialog.waitFor({ state: "hidden" });
      },
      open: async (target = "/", settings) => {
        if (settings) {
          await browser.addInitScript(
            (value) => localStorage.setItem("supaterm:client-settings:v1", value),
            JSON.stringify(settings),
          );
        }
        const baseUrl = app.baseUrl ?? "";
        await browser.setCookies(await runPromise(signIn(baseUrl)));
        await app.open(
          typeof target === "string"
            ? target
            : `/${await runPromise(environmentId(baseUrl))}/${target.threadId}`,
        );
      },
    });
    await runPromise(cleanup);
  },
});

/** The terminal's select-all and copy keys, which differ between macOS and Linux browsers. */
const SettingsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeSettings = Schema.decodeEffect(SettingsJson);
const encodeSettings = Schema.encodeEffect(SettingsJson);

/** Puts new threads in approval-required mode, where an approval recording holds its turn open. */
export const approvalRequiredThreads = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const settingsPath = (yield* Path.Path).join(SCENARIO_HOME, "userdata/settings.json");
  const original = yield* fs.readFileString(settingsPath);
  const settings = yield* decodeSettings(original);
  return {
    apply: fs.writeFileString(
      settingsPath,
      yield* encodeSettings({
        ...settings,
        defaultRuntimeMode: "approval-required",
      }),
    ),
    restore: fs.writeFileString(settingsPath, original),
  };
});

/** The machine the app and its browser run on. */
export const HOST_PLATFORM = Effect.runSync(HostProcess.Platform);
export const TERMINAL_SELECT_ALL = HOST_PLATFORM === "darwin" ? "Meta+a" : "Control+Shift+A";
export const TERMINAL_COPY = HOST_PLATFORM === "darwin" ? "Meta+c" : "Control+Shift+C";

/** Test option for a web scenario: the native targets skip it. */
export const WEB = { platforms: ["web"] } as const;
