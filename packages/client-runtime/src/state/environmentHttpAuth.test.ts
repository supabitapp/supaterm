import { describe, expect, it } from "@effect/vitest";
import type { AuthSessionState } from "@supaterm/contracts/auth";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@supaterm/contracts/environment";
import {
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadTranscript,
} from "@supaterm/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import type * as HttpClient from "effect/http/HttpClient";

import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  type PreparedConnection,
  type PreparedHttpAuthorization,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { layerRemoteHttpClient, type RemoteEnvironmentRequestError } from "../rpc/http.ts";
import * as PullRequestDiffLoader from "./pullRequestDiffHttp.ts";
import {
  executeAuthenticatedEnvironmentHttpRequest,
  withOrchestrationProtocolHeader,
} from "./environmentHttpAuth.ts";
import { fetchEnvironmentPairingWords } from "./auth.ts";
import { fetchEnvironmentSessionState } from "./session.ts";
import { fetchEnvironmentShellSnapshot } from "./shellSnapshotHttp.ts";
import { fetchEnvironmentThreadTranscript } from "./threadTranscriptHttp.ts";
import { fetchEnvironmentBoundedThreadSnapshot } from "./boundedThreadSnapshotHttp.ts";

import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const encodeBoundedSnapshot = Schema.encodeSync(OrchestrationV2ThreadBoundedSnapshot);
const encodeThreadTranscript = Schema.encodeSync(OrchestrationV2ThreadTranscript);

const TARGET = new BearerConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Remote environment",
  connectionId: "connection-1",
});
const ORIGIN = "https://remote.example.test";
const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: ORIGIN,
  socketUrl: "wss://remote.example.test/ws",
  httpAuthorization: { _tag: "Bearer", token: "bearer-token" },
  target: TARGET,
};
const DIFF = {
  projectId: ProjectId.make("project-1"),
  repository: "owner/repository",
  number: 42,
};
const DIFF_RESULT = { patch: "diff --git a/file.ts b/file.ts", truncated: false, nextCursor: null };
const AUTH = {
  policy: "remote-reachable",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["bearer-access-token"],
  sessionCookieName: "supaterm_session",
} satisfies AuthSessionState["auth"];
const SESSION = {
  authenticated: true,
  auth: AUTH,
  scopes: ["orchestration:read", "orchestration:operate"],
  sessionMethod: "bearer-access-token",
} satisfies AuthSessionState;
const UNAUTHENTICATED_SESSION = { authenticated: false, auth: AUTH } satisfies AuthSessionState;
const SHELL = {
  schemaVersion: 1,
  snapshotSequence: 1,
  projects: [],
  threads: [],
  archivedThreads: [],
} satisfies OrchestrationV2ShellSnapshot;
const THREAD = {
  snapshotSequence: 2,
  projection: v2Projection,
} satisfies OrchestrationV2ThreadDetailSnapshot;
const TRANSCRIPT = {
  threadId: v2Projection.thread.id,
  title: v2Projection.thread.title,
  updatedAt: v2Projection.updatedAt,
  items: v2Projection.visibleTurnItems,
} satisfies OrchestrationV2ThreadTranscript;
const BOUNDED_THREAD = {
  ...THREAD,
  historyCursor: "older-page",
  hasMoreHistory: true,
  latestLocalTurnOrdinal: 3,
} satisfies OrchestrationV2ThreadBoundedSnapshot;
const THREAD_HISTORY = {
  snapshotSequence: 2,
  items: [],
  nextCursor: null,
  hasMoreHistory: false,
} satisfies OrchestrationV2ThreadHistoryPage;

function makeHarness(reply: (requestNumber: number) => Response | Promise<Response>) {
  const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
  const fetchFn: typeof fetch = async (request, init) => {
    calls.push({ url: String(request), init: init ?? {} });
    return reply(calls.length);
  };
  return {
    calls,
    input: { prepared: PREPARED },
    layerHttp: layerRemoteHttpClient(fetchFn),
  };
}

// Resolves "settled" instead of hanging when the load finishes without sending another request.
function nextRequestOrSettled(requests: Queue.Queue<number>, load: Fiber.Fiber<unknown, unknown>) {
  return Effect.raceFirst(
    Queue.take(requests).pipe(Effect.as("sent" as const)),
    Fiber.await(load).pipe(Effect.as("settled" as const)),
  );
}

type HttpInput = ReturnType<typeof makeHarness>["input"];
const LOADERS: ReadonlyArray<{
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly response: unknown;
  readonly expected: unknown;
  readonly load: (
    input: HttpInput,
  ) => Effect.Effect<
    unknown,
    RemoteEnvironmentRequestError | PullRequestDiffLoader.PullRequestDiffCredentialRejectedError,
    HttpClient.HttpClient
  >;
}> = [
  {
    name: "PR diff",
    method: "POST",
    path: "/api/pull-requests/diff",
    response: DIFF_RESULT,
    expected: DIFF_RESULT,
    load: (input: HttpInput) =>
      PullRequestDiffLoader.fetchEnvironmentPullRequestDiff({ ...input, diff: DIFF }),
  },
  {
    name: "session permissions",
    method: "GET",
    path: "/api/auth/session",
    response: SESSION,
    expected: SESSION,
    load: fetchEnvironmentSessionState,
  },
  {
    name: "shell snapshot",
    method: "GET",
    path: "/api/orchestration/shell",
    response: SHELL,
    expected: SHELL,
    load: fetchEnvironmentShellSnapshot,
  },
  {
    name: "thread transcript",
    method: "GET",
    path: `/api/orchestration/threads/${TRANSCRIPT.threadId}/transcript`,
    response: encodeThreadTranscript(TRANSCRIPT),
    expected: TRANSCRIPT,
    load: (input: HttpInput) =>
      fetchEnvironmentThreadTranscript({ ...input, threadId: TRANSCRIPT.threadId }),
  },
  {
    name: "bounded thread snapshot",
    method: "GET",
    path: `/api/orchestration/threads/${THREAD.projection.thread.id}/bounded`,
    response: encodeBoundedSnapshot(BOUNDED_THREAD),
    expected: BOUNDED_THREAD,
    load: (input: HttpInput) =>
      fetchEnvironmentBoundedThreadSnapshot({ ...input, threadId: THREAD.projection.thread.id }),
  },
  {
    name: "older thread history",
    method: "GET",
    path: `/api/orchestration/threads/${THREAD.projection.thread.id}/history`,
    response: THREAD_HISTORY,
    expected: THREAD_HISTORY,
    load: (input: HttpInput) =>
      fetchEnvironmentThreadHistoryPage({
        ...input,
        threadId: THREAD.projection.thread.id,
        cursor: "older-page",
      }),
  },
];

describe("authenticated environment HTTP requests", () => {
  it.effect.each(["http://192.168.1.20:4389", "https://remote.example.ts.net"])(
    "uses the learned route origin %s for authenticated HTTP reads",
    (origin) =>
      Effect.gen(function* () {
        const harness = makeHarness(() => Response.json(SHELL));
        const prepared: PreparedConnection = {
          ...PREPARED,
          target: new BearerConnectionTarget({
            ...TARGET,
            connectionId: `learned:${TARGET.environmentId}:${origin}@connection-1`,
          }),
          httpBaseUrl: origin,
          socketUrl: `${origin.replace(/^http/, "ws")}/ws`,
        };
        yield* fetchEnvironmentShellSnapshot({ prepared }).pipe(Effect.provide(harness.layerHttp));
        expect(harness.calls).toHaveLength(1);
        expect(harness.calls[0]!.url).toBe(
          `${origin}/api/orchestration/shell?compactShell=1&compactIds=1`,
        );
        expect(new Headers(harness.calls[0]!.init.headers).get("authorization")).toBe(
          "Bearer bearer-token",
        );
      }),
  );

  it.effect.each(LOADERS)(
    "sends the bearer credential to the prepared endpoint for $name",
    (loader) =>
      Effect.gen(function* () {
        const harness = makeHarness(() => Response.json(loader.response));
        const result = yield* loader.load(harness.input).pipe(Effect.provide(harness.layerHttp));

        expect(result).toEqual(loader.expected);
        expect(harness.calls).toHaveLength(1);
        const call = harness.calls[0]!;
        const url = new URL(call.url);
        expect(url.origin).toBe(ORIGIN);
        expect(url.pathname).toBe(loader.path);
        expect(call.init.method).toBe(loader.method);
        expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer bearer-token");
        expect(call.init.credentials).toBeUndefined();
        if (loader.name === "older thread history") {
          expect(url.searchParams.get("cursor")).toBe("older-page");
        }
      }),
  );

  it.effect(
    "asks for pairing words with the chosen access and returns the host's refusal as it gave it",
    () =>
      Effect.gen(function* () {
        const payload = { label: "Phone", scopes: ["orchestration:read"] } as const;
        const granted = makeHarness(() =>
          Response.json({
            id: "pairing-link",
            words: "amber-lake-fern-moss",
            expiresAt: "2036-04-07T00:05:00.000Z",
          }),
        );
        const words = yield* fetchEnvironmentPairingWords({ ...granted.input, payload }).pipe(
          Effect.provide(granted.layerHttp),
        );
        expect(words).toMatchObject({ id: "pairing-link", words: "amber-lake-fern-moss" });
        expect(DateTime.formatIso(words!.expiresAt)).toBe("2036-04-07T00:05:00.000Z");
        const call = granted.calls[0]!;
        expect(new URL(call.url).searchParams.get("customLookup")).toBe("1");
        expect([new URL(call.url).pathname, call.init.method]).toEqual([
          "/api/relay/pairing-words",
          "POST",
        ]);
        expect(JSON.parse(new TextDecoder().decode(call.init.body as Uint8Array))).toEqual(payload);

        const refused = makeHarness(() =>
          Response.json({ _tag: "RelayPreparationError", reason: "off" }, { status: 503 }),
        );
        expect(
          yield* fetchEnvironmentPairingWords({ ...refused.input, payload }).pipe(
            Effect.provide(refused.layerHttp),
            Effect.flip,
          ),
        ).toMatchObject({ _tag: "RelayPreparationError", reason: "off" });
      }),
  );

  it.effect.each([
    { status: 404, body: {} },
    { status: 503, body: { _tag: "RelayPreparationError", reason: "unavailable" } },
    { status: 503, body: { _tag: "RelayPreparationError", reason: "timeout" } },
    {
      status: 500,
      body: {
        _tag: "EnvironmentInternalError",
        code: "internal_error",
        reason: "pairing_words_offer_failed",
        traceId: "offer",
      },
    },
  ])("allows QR-only pairing when a host cannot publish words ($status)", ({ status, body }) =>
    Effect.gen(function* () {
      const host = makeHarness(() => Response.json(body, { status }));
      expect(
        yield* fetchEnvironmentPairingWords({ ...host.input, payload: {} }).pipe(
          Effect.provide(host.layerHttp),
        ),
      ).toBeNull();
    }),
  );

  it.effect.each([
    { name: "cookie", authorization: null },
    { name: "bearer", authorization: { _tag: "Bearer", token: "bearer-token" } },
  ] satisfies ReadonlyArray<{ name: string; authorization: PreparedHttpAuthorization | null }>)(
    "returns an unauthenticated $name session as-is",
    ({ authorization }) =>
      Effect.gen(function* () {
        const harness = makeHarness(() => Response.json(UNAUTHENTICATED_SESSION));
        const result = yield* fetchEnvironmentSessionState({
          prepared: { ...PREPARED, httpAuthorization: authorization },
        }).pipe(Effect.provide(harness.layerHttp));

        expect(result).toEqual(UNAUTHENTICATED_SESSION);
        expect(harness.calls).toHaveLength(1);
        expect(new Headers(harness.calls[0]!.init.headers).get("authorization")).toBe(
          authorization === null ? null : "Bearer bearer-token",
        );
        expect(harness.calls[0]!.init.credentials).toBe(
          authorization === null ? "include" : undefined,
        );
      }),
  );

  it.effect("reports the request URL when the longest timeout expires", () =>
    Effect.gen(function* () {
      const requested = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const harness = makeHarness(() => {
        requested.resolve();
        return response.promise;
      });
      const pending = yield* fetchEnvironmentSessionState({
        ...harness.input,
        timeoutMs: 60_000,
      }).pipe(Effect.provide(harness.layerHttp), Effect.flip, Effect.forkChild);
      yield* Effect.promise(() => requested.promise);
      yield* TestClock.adjust("60 seconds");

      expect(yield* Fiber.join(pending)).toMatchObject({
        _tag: "RemoteEnvironmentAuthTimeoutError",
        requestUrl: `${ORIGIN}/api/auth/session`,
        timeoutMs: 60_000,
      });
      response.resolve(Response.json(SESSION));
    }),
  );

  it.effect(
    "waits longer for session permissions after the environment is too slow to answer",
    () =>
      Effect.gen(function* () {
        const requests = yield* Queue.unbounded<number>();
        const answered = Promise.withResolvers<void>();
        const harness = makeHarness((requestNumber) => {
          Queue.offerUnsafe(requests, requestNumber);
          return requestNumber === 1
            ? new Promise<Response>(() => {})
            : answered.promise.then(() => Response.json(SESSION));
        });
        const load = yield* fetchEnvironmentSessionState({
          ...harness.input,
          timeoutMs: 1_000,
        }).pipe(Effect.provide(harness.layerHttp), Effect.forkChild({ startImmediately: true }));

        yield* Queue.take(requests);
        yield* TestClock.adjust("1 second");
        expect(yield* nextRequestOrSettled(requests, load)).toBe("sent");
        yield* TestClock.adjust("1500 millis");
        answered.resolve();

        expect(yield* Fiber.await(load)).toStrictEqual(Exit.succeed(SESSION));
        expect(harness.calls).toHaveLength(2);
      }),
  );
});

describe("HTTP origin failure reports", () => {
  const makeSupervisor = Effect.fn("TestHttpOrigin.makeSupervisor")(function* (
    httpBaseUrl: string,
  ) {
    const checks = yield* Ref.make(0);
    const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
      target: TARGET,
      state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
      session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(Option.none()),
      prepared: yield* SubscriptionRef.make(Option.some({ ...PREPARED, httpBaseUrl })),
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
      checkHttpOrigin: Ref.update(checks, (count) => count + 1),
    });
    return { supervisor, checks };
  });
  const requestSession = (
    respond: () => Response | Promise<Response>,
    supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"],
  ) =>
    executeAuthenticatedEnvironmentHttpRequest({
      prepared: PREPARED,
      group: "auth",
      url: (urls) => urls.session(),
      timeoutMs: 1_000,
      request: ({ client, headers }) => client.session({ headers }),
    }).pipe(
      Effect.provide(layerRemoteHttpClient(async () => respond())),
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      Effect.flip,
    );

  it.effect("checks the live HTTP origin only when a request cannot reach it", () =>
    Effect.gen(function* () {
      const { supervisor, checks } = yield* makeSupervisor(ORIGIN);

      // An HTTP 500 proves the origin answered.
      yield* requestSession(() => Response.json({ message: "boom" }, { status: 500 }), supervisor);
      expect(yield* Ref.get(checks)).toBe(0);

      yield* requestSession(() => Promise.reject(new TypeError("Failed to fetch")), supervisor);
      expect(yield* Ref.get(checks)).toBe(1);

      // A session that has already moved to another origin is not checked again.
      const moved = yield* makeSupervisor("https://other.example.test");
      yield* requestSession(
        () => Promise.reject(new TypeError("Failed to fetch")),
        moved.supervisor,
      );
      expect(yield* Ref.get(moved.checks)).toBe(0);
    }),
  );

  it.effect("does not let a blocked registry lookup delay the caller's timeout", () =>
    Effect.gen(function* () {
      const lookupStarted = yield* Deferred.make<void>();
      const lookupInterrupted = yield* Deferred.make<void>();
      const blockedRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
        run: () =>
          Deferred.succeed(lookupStarted, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(lookupInterrupted, undefined)),
          ),
      } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
      const pending = yield* executeAuthenticatedEnvironmentHttpRequest({
        prepared: PREPARED,
        group: "auth",
        url: (urls) => urls.session(),
        timeoutMs: 1_000,
        request: ({ client, headers }) => client.session({ headers }),
      }).pipe(
        Effect.provide(layerRemoteHttpClient(() => new Promise<Response>(() => {}))),
        Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, blockedRegistry),
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(pending))._tag).toBe("RemoteEnvironmentAuthTimeoutError");
      yield* Deferred.await(lookupStarted);
      yield* TestClock.adjust("5 seconds");
      yield* Deferred.await(lookupInterrupted);
    }),
  );
});

describe("orchestration HTTP compatibility header", () => {
  it("announces the current protocol without replacing bearer authentication", () => {
    expect(
      withOrchestrationProtocolHeader({
        authorization: "Bearer access-token",
      }),
    ).toEqual({
      authorization: "Bearer access-token",
      [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
    });
  });
});
