import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { ORCHESTRATION_PROTOCOL_VERSION } from "@supaterm/contracts/environment";
import { EnvironmentAuthInvalidError } from "@supaterm/contracts/environmentHttp";
import {
  bootstrapRemoteBearerSession,
  issueRemoteWebSocketTicket,
  resolveRemoteWebSocketConnectionUrl,
} from "./remote.ts";
import { mapRemoteEnvironmentError } from "../connection/errors.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import * as RpcHttp from "../rpc/http.ts";

const isEnvironmentAuthInvalidError = Schema.is(EnvironmentAuthInvalidError);

type FetchCall = readonly [input: RequestInfo | URL, init: RequestInit];

const recordedFetch = (...responses: ReadonlyArray<Response>) => {
  const calls: Array<FetchCall> = [];
  let responseIndex = 0;
  const fetchFn = ((input, init) => {
    calls.push([input, init ?? {}]);
    const response = responses[responseIndex++];
    if (!response) {
      return Promise.reject(new Error("Unexpected fetch call"));
    }
    return Promise.resolve(response);
  }) satisfies typeof fetch;

  return { fetchFn, calls };
};

const provideRemoteHttp = (fetchFn: typeof fetch) =>
  Effect.provide(RpcHttp.layerRemoteHttpClient(fetchFn));

const expectFetchCall = (
  calls: ReadonlyArray<FetchCall>,
  index: number,
  expected: {
    readonly url: string;
    readonly method: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
): void => {
  const call = calls[index - 1];
  expect(call).toBeDefined();
  if (!call) {
    return;
  }

  const [url, init] = call;
  expect(String(url)).toBe(expected.url);
  expect(init).toEqual(
    expect.objectContaining({
      method: expected.method,
    }),
  );
  expect(init.headers).toEqual(expect.objectContaining(expected.headers ?? {}));

  if ("body" in expected) {
    const body = init.body;
    if (typeof body === "string") {
      expect(body).toBe(expected.body);
    } else if (body instanceof Uint8Array) {
      expect(new TextDecoder().decode(body)).toBe(expected.body);
    } else {
      throw new Error("Expected fetch request body");
    }
  }
};

describe("remote environment authorization", () => {
  it.effect("allows a client to explicitly narrow a pairing grant", () =>
    Effect.gen(function* () {
      const fetch = recordedFetch(
        Response.json(
          {
            access_token: "read-only-token",
            issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "orchestration:read",
          },
          { status: 200 },
        ),
      );

      yield* bootstrapRemoteBearerSession({
        httpBaseUrl: "https://remote.example.com/",
        credential: "pairing-token",
        scopes: ["orchestration:read"],
      }).pipe(provideRemoteHttp(fetch.fetchFn));

      expectFetchCall(fetch.calls, 1, {
        url: "https://remote.example.com/oauth/token",
        method: "POST",
        body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange&subject_token=pairing-token&subject_token_type=urn%3Asupaterm%3Aparams%3Aoauth%3Atoken-type%3Aenvironment-bootstrap&requested_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Aaccess_token&scope=orchestration%3Aread",
      });
    }),
  );

  it.effect("explains relay tunnel answers as transient connection failures", () =>
    Effect.gen(function* () {
      const relayAnswer = (code: string, status: number) =>
        new Response(null, { status, headers: { "X-Supaterm-Relay-Error": code } });
      const fetch = recordedFetch(
        relayAnswer("host-offline", 503),
        relayAnswer("relay-unreachable", 502),
        relayAnswer("unknown", 503),
      );
      const fetchDescriptor = fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: "http://127.0.0.1:41234/",
      }).pipe(
        provideRemoteHttp(fetch.fetchFn),
        Effect.mapError(mapRemoteEnvironmentError),
        Effect.flip,
      );

      expect(yield* fetchDescriptor).toMatchObject({
        _tag: "ConnectionTransientError",
        reason: "endpoint-unavailable",
        detail: "The environment is offline. Make sure Supaterm is running on that computer.",
      });
      expect(yield* fetchDescriptor).toMatchObject({
        _tag: "ConnectionTransientError",
        reason: "network",
        detail: "The relay could not be reached.",
      });
      expect(yield* fetchDescriptor).toMatchObject({
        _tag: "ConnectionTransientError",
        reason: "remote-unavailable",
        detail:
          "Remote environment endpoint http://127.0.0.1:41234/.well-known/supaterm/environment returned undeclared status 503.",
      });
    }),
  );

  it.effect("revives declared typed errors from remote auth failures", () =>
    Effect.gen(function* () {
      const fetch = recordedFetch(
        Response.json(
          {
            _tag: "EnvironmentAuthInvalidError",
            code: "auth_invalid",
            reason: "missing_credential",
            traceId: "trace-auth-test",
          },
          { status: 401 },
        ),
      );

      const error = yield* issueRemoteWebSocketTicket({
        httpBaseUrl: "https://remote.example.com/",
        bearerToken: "expired-token",
      }).pipe(provideRemoteHttp(fetch.fetchFn), Effect.flip);

      expect(isEnvironmentAuthInvalidError(error)).toBe(true);
      if (isEnvironmentAuthInvalidError(error)) {
        expect(error.reason).toBe("missing_credential");
        expect(error.traceId).toBe("trace-auth-test");
      }
    }),
  );

  it.effect("falls back to the bare ticket path on a server without the audience route", () =>
    Effect.gen(function* () {
      const fetch = recordedFetch(
        Response.json({ message: "Not Found" }, { status: 404 }),
        Response.json({ ticket: "old-ticket", expiresAt: "2026-05-01T12:05:00.000Z" }),
      );

      const url = yield* resolveRemoteWebSocketConnectionUrl({
        wsBaseUrl: "wss://remote.example.com/",
        httpBaseUrl: "https://remote.example.com/",
        bearerToken: "bearer-token",
      }).pipe(provideRemoteHttp(fetch.fetchFn));

      expect(fetch.calls.map(([target]) => String(target))).toEqual([
        "https://remote.example.com/api/auth/websocket-ticket/rpc",
        "https://remote.example.com/api/auth/websocket-ticket",
      ]);
      expect(new URL(url).searchParams.get("wsTicket")).toBe("old-ticket");
    }),
  );

  it.effect("hedges a hung descriptor request and keeps waiting for a success", () =>
    Effect.gen(function* () {
      const attempts: Array<{
        readonly cache: RequestCache | undefined;
        readonly resolve: (response: Response) => void;
        readonly reject: (error: unknown) => void;
      }> = [];
      const fetchFn = ((_input, init) =>
        new Promise<Response>((resolve, reject) => {
          attempts.push({ cache: init?.cache, resolve, reject });
        })) satisfies typeof fetch;
      const fiber = yield* fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: "http://remote.example.com/",
      }).pipe(provideRemoteHttp(fetchFn), Effect.forkChild({ startImmediately: true }));

      yield* TestClock.adjust(Duration.millis(1_999));
      expect(attempts).toHaveLength(1);
      yield* TestClock.adjust(Duration.millis(1));
      expect(attempts).toHaveLength(2);
      // Chrome holds a second cacheable GET until the first one settles.
      expect(attempts.map(({ cache }) => cache)).toEqual([undefined, "no-store"]);

      attempts[0]?.reject(new TypeError("Network request failed"));
      attempts[1]?.resolve(
        Response.json({
          environmentId: "environment-remote",
          label: "Remote environment",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: {},
        }),
      );
      expect(yield* Fiber.join(fiber)).toMatchObject({ environmentId: "environment-remote" });
    }),
  );
});
