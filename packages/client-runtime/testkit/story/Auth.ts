import { EnvironmentId, type ClientConnectionMethod } from "@supaterm/contracts/baseSchemas";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import type {
  ConnectionAttemptError,
  ConnectionBlockedError,
  ConnectionTransientError,
} from "../../src/connection/model.ts";
import type { FakeHost } from "../FakeHost.ts";
import { doStep, expectStep } from "./Actors.ts";
import { createStoryStore, type ClientStoryState, type HostRef, type StoryStep } from "./Runner.ts";

interface CountSnapshot {
  readonly descriptorFetches: number;
  readonly wsTicketFetches: number;
  readonly tokenExchanges: number;
  readonly hostHttpRequests: number;
  readonly sockets: number;
}

interface FailureExpectation {
  readonly tag?: ConnectionAttemptError["_tag"];
  readonly reason?: ConnectionBlockedError["reason"] | ConnectionTransientError["reason"];
  readonly failureCause?: string;
  readonly traceId?: string;
}

type AuthorizeOptions = {
  readonly mode: "bearer";
  readonly bearerToken?: string;
  readonly connectionMethod?: ClientConnectionMethod;
} & { readonly expectFailure?: FailureExpectation };

const authStore = createStoryStore(() => ({
  attempts: new Map<string, Array<Fiber.Fiber<Exit.Exit<unknown, ConnectionAttemptError>>>>(),
  countBaselines: new Map<EnvironmentId, CountSnapshot>(),
  originWsTicketBaselines: new Map<string, number>(),
}));

const takeCountSnapshot = (state: ClientStoryState, ref: HostRef): CountSnapshot => {
  const host = state.host(ref);
  const byPath = (path: string) => host.httpRequests.filter((r) => r.pathname === path).length;
  return {
    descriptorFetches: byPath("/.well-known/supaterm/environment"),
    wsTicketFetches: byPath("/api/auth/websocket-ticket/rpc"),
    tokenExchanges: byPath("/oauth/token"),
    hostHttpRequests: host.httpRequests.length,
    sockets: host.sockets.length,
  };
};

const originWsTicketCount = (state: ClientStoryState, ref: HostRef, origin: string): number =>
  state
    .host(ref)
    .httpRequests.filter(
      (r) => r.url.startsWith(origin) && r.pathname === "/api/auth/websocket-ticket/rpc",
    ).length;

const requireKey = <K, V>(map: Map<K, V>, key: K, label: string): V => {
  const value = map.get(key);
  if (value === undefined) throw new Error(`${label} '${String(key)}' not found`);
  return value;
};

const assertFailureExit = (
  exit: Exit.Exit<unknown, ConnectionAttemptError>,
  expected?: FailureExpectation,
): void => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (!Exit.isFailure(exit) || expected === undefined) return;
  const reason = exit.cause.reasons[0];
  expect(reason?._tag).toBe("Fail");
  if (reason?._tag !== "Fail") return;
  const { tag, ...rest } = expected;
  const match: Record<string, unknown> = { ...rest };
  if (tag !== undefined) match._tag = tag;
  if (Object.keys(match).length > 0) expect(reason.error).toMatchObject(match);
};

const runAuthCall = <A>(
  effect: Effect.Effect<A, ConnectionAttemptError>,
  expectFailure?: FailureExpectation,
  onSuccess?: (value: A) => void,
): Effect.Effect<void, ConnectionAttemptError> =>
  expectFailure !== undefined
    ? Effect.exit(effect).pipe(Effect.map((exit) => assertFailureExit(exit, expectFailure)))
    : effect.pipe(Effect.map((value) => onSuccess?.(value)));

const COUNT_KEYS = [
  ["descriptorFetches", "descriptorFetchesDelta"],
  ["tokenExchanges", "tokenExchangesDelta"],
  ["hostHttpRequests", "hostHttpRequestsDelta"],
  ["sockets", "socketsDelta"],
] as const;

export const Auth = {
  setIdentity(
    ref: HostRef,
    environmentId: EnvironmentId | string | null,
    options?: { readonly origin?: string },
  ): StoryStep {
    return doStep(
      `set identity for ${options?.origin ?? ref.environmentId} -> ${environmentId ?? "original"}`,
      (state) => {
        const host = state.host(ref);
        const nextId =
          environmentId === null
            ? ref.environmentId
            : typeof environmentId === "string"
              ? EnvironmentId.make(environmentId)
              : environmentId;
        if (options?.origin !== undefined) {
          host.endpointBehavior(options.origin).descriptorOverride =
            environmentId === null ? null : { ...host.descriptor, environmentId: nextId };
        } else {
          host.descriptor = { ...host.descriptor, environmentId: nextId };
        }
      },
    );
  },

  setHostFault(
    ref: HostRef,
    patch: {
      readonly wsTicket?: Parameters<FakeHost["setWebSocketTicketFault"]>[0];
      readonly tokenExchange?: Parameters<FakeHost["setTokenExchangeBehavior"]>[0];
    },
  ): StoryStep {
    return doStep(`configure host auth fault on ${ref.environmentId}`, (state) => {
      const host = state.host(ref);
      if (patch.wsTicket !== undefined) host.setWebSocketTicketFault(patch.wsTicket);
      if (patch.tokenExchange !== undefined) host.setTokenExchangeBehavior(patch.tokenExchange);
    });
  },

  rememberCheckedDescriptor(
    ref: HostRef,
    options: {
      readonly keepHost: boolean;
      readonly environmentId?: string;
      readonly none?: boolean;
    },
  ): StoryStep {
    return doStep(`remember checked descriptor for ${ref.environmentId}`, (state) => {
      const host = state.host(ref);
      const descriptor =
        options.none === true
          ? Option.none()
          : Option.some(
              options.environmentId === undefined
                ? host.descriptor
                : { ...host.descriptor, environmentId: EnvironmentId.make(options.environmentId) },
            );
      return state.auth().rememberCheckedDescriptor(host.httpBaseUrl, descriptor, options.keepHost);
    });
  },

  authorize(ref: HostRef, options: AuthorizeOptions): StoryStep {
    return doStep(`authorize (${options.mode}) on ${ref.environmentId}`, (state) => {
      const host = state.host(ref);
      return runAuthCall(
        state.auth().authorizeBearer({
          expectedEnvironmentId: ref.environmentId,
          httpBaseUrl: host.httpBaseUrl,
          wsBaseUrl: host.wsBaseUrl,
          bearerToken: options.bearerToken ?? "tok",
          connectionMethod: options.connectionMethod ?? "direct",
        }),
        options.expectFailure,
      );
    });
  },

  startAttempt(
    ref: HostRef,
    options: {
      readonly as: string;
      readonly kind: "bearer";
      readonly count?: number;
      readonly bearerToken?: string;
      readonly connectionMethod?: ClientConnectionMethod;
    },
  ): StoryStep {
    return doStep(`start ${options.kind} auth '${options.as}' on ${ref.environmentId}`, (state) =>
      Effect.gen(function* () {
        const host = state.host(ref);
        const call: Effect.Effect<unknown, ConnectionAttemptError> = state.auth().authorizeBearer({
          expectedEnvironmentId: ref.environmentId,
          httpBaseUrl: host.httpBaseUrl,
          wsBaseUrl: host.wsBaseUrl,
          bearerToken: options.bearerToken ?? "tok",
          connectionMethod: options.connectionMethod ?? "direct",
        });
        const fibers = yield* Effect.forEach(Array.from({ length: options.count ?? 1 }), () =>
          call.pipe(Effect.exit, Effect.forkScoped),
        );
        authStore.get(state).attempts.set(options.as, fibers);
      }),
    );
  },

  expectAttempt(
    name: string,
    expected: "pending" | { readonly failed: FailureExpectation },
  ): StoryStep {
    return expectStep(`verify auth attempt '${name}'`, (state) =>
      Effect.gen(function* () {
        const fibers = requireKey(authStore.get(state).attempts, name, "Auth attempt");
        if (expected === "pending") {
          for (const fiber of fibers) expect(fiber.pollUnsafe()).toBeUndefined();
          return;
        }
        const exits = yield* Effect.forEach(fibers, Fiber.join);
        for (const exit of exits) assertFailureExit(exit, expected.failed);
      }),
    );
  },

  rememberCounts(ref: HostRef, options?: { readonly origin?: string }): StoryStep {
    return doStep(`remember request counts for ${ref.environmentId}`, (state) => {
      const ctx = authStore.get(state);
      ctx.countBaselines.set(ref.environmentId, takeCountSnapshot(state, ref));
      if (options?.origin !== undefined) {
        ctx.originWsTicketBaselines.set(
          `${ref.environmentId}::${options.origin}`,
          originWsTicketCount(state, ref, options.origin),
        );
      }
    });
  },

  expectCounts(
    ref: HostRef,
    expected: {
      readonly descriptorFetchesDelta?: number;
      readonly wsTicketFetchesDelta?: number;
      readonly tokenExchangesDelta?: number;
      readonly tokenExchangesGreaterThan?: number;
      readonly hostHttpRequestsDelta?: number;
      readonly socketsDelta?: number;
      readonly origin?: string;
    },
  ): StoryStep {
    return expectStep(`verify request counts for ${ref.environmentId}`, (state) => {
      const ctx = authStore.get(state);
      const baseline = requireKey(ctx.countBaselines, ref.environmentId, "Count baseline");
      const current = takeCountSnapshot(state, ref);
      for (const [snapshotKey, expectedKey] of COUNT_KEYS) {
        const delta = expected[expectedKey];
        if (delta !== undefined) expect(current[snapshotKey] - baseline[snapshotKey]).toBe(delta);
      }
      if (expected.wsTicketFetchesDelta !== undefined) {
        const actual =
          expected.origin !== undefined
            ? originWsTicketCount(state, ref, expected.origin) -
              (ctx.originWsTicketBaselines.get(`${ref.environmentId}::${expected.origin}`) ?? 0)
            : current.wsTicketFetches - baseline.wsTicketFetches;
        expect(actual).toBe(expected.wsTicketFetchesDelta);
      }
      if (expected.tokenExchangesGreaterThan !== undefined) {
        expect(current.tokenExchanges - baseline.tokenExchanges).toBeGreaterThan(
          expected.tokenExchangesGreaterThan,
        );
      }
    });
  },
};
