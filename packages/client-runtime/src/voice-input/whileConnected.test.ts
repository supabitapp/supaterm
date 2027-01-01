import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { whileConnected } from "./whileConnected.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const live = (name: string) => AsyncResult.success(Option.some({ name }));

function request() {
  const registry = AtomRegistry.make();
  const sessionAtom = Atom.make<AsyncResult.AsyncResult<Option.Option<object>>>(live("first")).pipe(
    Atom.keepAlive,
  );
  const response = Promise.withResolvers<string>();
  const caller = new AbortController();
  const result = whileConnected({
    registry,
    sessionAtom,
    signal: caller.signal,
    disconnected: () => new Error("disconnected"),
    run: (signal) => {
      signal.addEventListener("abort", () => response.reject(new Error("aborted")));
      return response.promise;
    },
  }).catch((error: Error) => error.message);
  return { registry, sessionAtom, response, caller, result };
}

it("ends a stalled request as disconnected once its session is lost", async () => {
  const { registry, sessionAtom, result } = request();
  registry.set(sessionAtom, AsyncResult.success(Option.none()));
  expect(await result).toBe("disconnected");
});

it("lets a healthy request finish after the session moves to a better route", async () => {
  const { registry, sessionAtom, response, result } = request();
  registry.set(sessionAtom, live("better route"));
  await vi.advanceTimersByTimeAsync(5_000);
  response.resolve("hello");
  expect(await result).toBe("hello");
});

it("ends a stalled request whose dead session was replaced without a visible disconnect", async () => {
  const { registry, sessionAtom, result } = request();
  registry.set(sessionAtom, live("after a long background"));
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await result).toBe("disconnected");
});

it("reports the caller's cancellation as itself", async () => {
  const { caller, result } = request();
  caller.abort();
  expect(await result).toBe("aborted");
});
