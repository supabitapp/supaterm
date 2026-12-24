// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- drives agent-device and the Hermes inspector; the probe types its own JSON.

import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import * as NodeWS from "@effect/platform-node/NodeWS";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Socket from "effect/socket/Socket";

import type { DeviceTarget } from "./target.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const InspectorTargets = Schema.Array(
  Schema.Struct({
    appId: Schema.String,
    webSocketDebuggerUrl: Schema.String,
  }),
);

export class DeviceError extends Schema.TaggedError<DeviceError>()("DeviceError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export const APP_ID = "com.supaterm.mobile.dev";
export const SCHEME = "supaterm-dev";

export interface ProbeState {
  readonly deviceType: "phone" | "duo-folded" | "duo-unfolded" | "pad";
  readonly route: {
    readonly name: string | null;
    readonly params: Record<string, unknown>;
    readonly columns: boolean;
  } | null;
  readonly feed: FeedSample | null;
  readonly composer: {
    readonly key: string | null;
    readonly draft: string | null;
    readonly editors: ReadonlyArray<{ readonly value: string; readonly expanded: boolean }>;
    readonly error: string | null;
    readonly keyboard: boolean;
  };
  readonly floatingStatus: string | null;
  readonly catalogReady: boolean;
  readonly environments: ReadonlyArray<string>;
  readonly threads: Record<string, string>;
  readonly homeList: ReadonlyArray<{
    readonly type: string;
    readonly threadId?: string;
    readonly count?: number;
    readonly expanded?: boolean;
  }> | null;
}

export interface FeedSample {
  readonly at?: number;
  readonly threadId: string;
  readonly ready: boolean;
  readonly shown?: boolean;
  readonly scroll?: number;
  readonly viewport?: number;
  readonly content?: number;
  readonly fromEnd?: number;
  readonly atEnd?: boolean;
  readonly following?: boolean | null;
  readonly count?: number;
  readonly rows?: Record<string, number>;
}

export interface Recording {
  readonly js: ReadonlyArray<number>;
  readonly ui: ReadonlyArray<number>;
  readonly feed: ReadonlyArray<FeedSample>;
  readonly motion?: ReadonlyArray<Record<string, number>>;
}

export interface AxNode {
  readonly ref?: string;
  readonly type?: string;
  readonly label?: string;
  readonly value?: string;
  readonly kind?: string;
  readonly editable?: boolean;
  readonly enabled?: boolean;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

interface DeviceOptions {
  readonly target: DeviceTarget;
  readonly metro: string;
  readonly deviceMetro: URL;
  readonly platform: "ios" | "android";
}

export function makeDevice(options: DeviceOptions) {
  const keyboardArgs = options.platform === "android" ? ["--no-test-ime"] : [];
  const run = (args: ReadonlyArray<string>, timeoutMs = 90_000) =>
    Effect.tryPromise({
      try: async (signal) =>
        (
          await execFile(
            options.target.command,
            [...args, ...(args[0] === "open" ? keyboardArgs : []), ...options.target.targetArgs],
            {
              encoding: "utf8",
              timeout: timeoutMs,
              maxBuffer: 16 * 1024 * 1024,
              signal,
            },
          )
        ).stdout,
      catch: (cause) => {
        const output = cause as { readonly stdout?: string; readonly stderr?: string };
        const reason = `${output.stderr ?? ""}${output.stdout ?? ""}`.trim() || "no command output";
        return new DeviceError({
          message: `agent-device ${args[0]} failed: ${reason.slice(-400)}`,
        });
      },
    }).pipe(Effect.withSpan("device.agentDevice", { attributes: { command: args[0] } }));

  const evaluate = Effect.fn("device.evaluate")(
    function* (expression: string) {
      const targets = yield* HttpClient.get(`${options.metro}/json/list`).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(InspectorTargets)),
        Effect.provide(FetchHttpClient.layer),
        Effect.mapError(
          (cause) =>
            new DeviceError({ message: `Metro at ${options.metro} did not answer.`, cause }),
        ),
      );
      const matches = targets.filter((entry) => entry.appId === APP_ID);
      const target = matches[0];
      if (!target || matches.length !== 1)
        return yield* new DeviceError({
          message: `Expected one app on Metro, found ${matches.length}.`,
        });
      const socket = yield* Socket.makeWebSocket(target.webSocketDebuggerUrl, {
        headers: { host: options.deviceMetro.host, origin: options.deviceMetro.origin },
        openTimeout: "10 seconds",
      });
      const writer = yield* socket.writer;
      const reader = yield* socket.reader;
      yield* writer.write(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true, awaitPromise: true },
        }),
      );
      while (true) {
        for (const frame of yield* reader.pull) {
          const reply = JSON.parse(
            typeof frame === "string" ? frame : new TextDecoder().decode(frame),
          ) as {
            id?: number;
            result?: { result?: { value?: unknown }; exceptionDetails?: unknown };
          };
          if (reply.id !== 1) continue;
          if (reply.result?.exceptionDetails)
            return yield* new DeviceError({
              message: `Probe call ${expression.split("(")[0]} threw an exception.`,
            });
          return reply.result?.result?.value;
        }
      }
    },
    Effect.scoped,
    Effect.provide(NodeWS.layerWebSocketConstructor),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.fail(new DeviceError({ message: "The inspector did not answer." })),
    }),
    Effect.mapError((error) =>
      error._tag === "DeviceError"
        ? error
        : new DeviceError({ message: `Inspector: ${error.message}` }),
    ),
  );

  const record = Effect.fn("device.record")(function* (expression: string) {
    yield* evaluate(`
      globalThis.__supatermRecording = null;
      ${expression}.then(
        value => { globalThis.__supatermRecording = { value }; },
        error => { globalThis.__supatermRecording = { error: String(error) }; },
      );
      true
    `);
    const deadline = (yield* Clock.currentTimeMillis) + 20_000;
    while ((yield* Clock.currentTimeMillis) < deadline) {
      const result = (yield* evaluate("globalThis.__supatermRecording")) as
        | { value: string | boolean }
        | { error: string }
        | null;
      if (!result) {
        yield* Effect.sleep("50 millis");
        continue;
      }
      if ("error" in result) return yield* new DeviceError({ message: result.error });
      return result.value;
    }
    return yield* new DeviceError({ message: "The recording did not finish." });
  });

  const state = evaluate("__supatermBehavior.state()").pipe(
    Effect.flatMap((value) =>
      Effect.try({
        try: () => JSON.parse(String(value)) as ProbeState,
        catch: () =>
          new DeviceError({ message: "The mobile behavior probe did not return state." }),
      }),
    ),
  );

  const waitFor = Effect.fn("device.waitFor")(function* (
    description: string,
    predicate: (state: ProbeState) => boolean,
    timeoutMs = 15_000,
  ) {
    const deadline = (yield* Clock.currentTimeMillis) + timeoutMs;
    let last: ProbeState | null = null;
    while ((yield* Clock.currentTimeMillis) < deadline) {
      last = yield* state.pipe(Effect.orElseSucceed(() => null));
      if (last && predicate(last)) return last;
      yield* Effect.sleep("250 millis");
    }
    return yield* new DeviceError({
      message: `Timed out waiting for ${description}. Last route: ${last?.route?.name ?? "unknown"}`,
    });
  });

  const nodes = run(["snapshot", "--json"]).pipe(
    Effect.map((out) => (JSON.parse(out) as { data: { nodes: ReadonlyArray<AxNode> } }).data.nodes),
  );

  const center = (node: AxNode) => ({
    x: Math.round(node.rect!.x + node.rect!.width / 2),
    y: Math.round(node.rect!.y + node.rect!.height / 2),
  });

  return {
    run,
    evaluate,
    state,
    waitFor,
    nodes,
    center,
    removeEnvironment: (id: string) =>
      evaluate(`__supatermBehavior.removeEnvironment(${JSON.stringify(id)})`),
    pair: (url: string) => evaluate(`__supatermBehavior.pair(${JSON.stringify(url)})`),
    open: (path: string) => run(["open", APP_ID, `${SCHEME}://${path}`]),
    openUrl: (url: string) =>
      run(["open", APP_ID, url]).pipe(
        Effect.mapError(
          (error) =>
            new DeviceError({ message: error.message.replaceAll(url, `${SCHEME}://[redacted]`) }),
        ),
      ),

    reload: Effect.fn("device.reload")(function* (ready: (state: ProbeState) => boolean) {
      yield* evaluate("__supatermBehavior.reload()").pipe(Effect.ignore);
      yield* Effect.sleep("2 seconds");
      yield* waitFor(
        "the paired environment after reload",
        (value) => value.catalogReady && value.route !== null && value.environments.length > 0,
        60_000,
      );
      yield* run(["open", APP_ID, `${SCHEME}://`]);
      return yield* waitFor("Home or the split layout", ready, 60_000);
    }),
    recordStart: (mode: "feed" | "motion") =>
      record(`__supatermBehavior.recordStart(${JSON.stringify(mode)})`),
    recordStop: record("__supatermBehavior.recordStop()").pipe(
      Effect.map((value) => JSON.parse(String(value)) as Recording),
    ),
    press: (selector: string) => run(["press", selector]),
    pressAt: (x: number, y: number) => run(["press", String(x), String(y)]),
    longPress: (selector: string) => run(["longpress", selector, "800"]),
    type: (text: string) => run(["type", text]),
    swipe: (x: number, y1: number, y2: number) =>
      run(["swipe", String(x), String(y1), String(x), String(y2)]),

    acceptOpenPrompt: run(["alert", "accept"], 15_000),
    home: run(["home"]),
    back: run(["back"]),
  };
}

export type Device = ReturnType<typeof makeDevice>;
