// @effect-diagnostics nodeBuiltinImport:off - stands in for the helper's own listeners.
import * as NodeNet from "node:net";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";
import { expect } from "vite-plus/test";

import { emit, makeFakeHelperSpawner } from "../process/fakeHelper.testkit.ts";
import * as IrohBinary from "./IrohBinary.ts";
import * as IrohNode from "./IrohNode.ts";
import type { PairingCodeStatus } from "@supaterm/contracts";
import type { HelperCommand } from "./protocol.ts";

const RELAY = "https://iroh.example.test/";
const ENDPOINT = "ab".repeat(32);
const LINK = "https://example.test/pair#token=one-time";
const host: IrohNode.IrohHostConfig = {
  secret: new Uint8Array(32).fill(7),
  ingressAddress: "127.0.0.1:4100",
  ingressSecret: "ingress-secret-for-tests",
};

const setup = Effect.fn(function* (environment: Record<string, string>) {
  const { spawned, spawner } = yield* makeFakeHelperSpawner<HelperCommand>();
  const node = yield* IrohNode.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(IrohBinary.IrohBinary, {
          resolve: Effect.succeedSome("/bin/supaterm-iroh"),
        }),
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    ),
    Effect.provideService(HostProcess.Environment, { HOME: "/home/alice", ...environment }),
  );
  return { node, spawned };
});

/** A listener that answers every connection with `name`, where a helper would be listening. */
const listenAs = (name: string) =>
  Effect.acquireRelease(
    Effect.callback<NodeNet.Server>((resume) => {
      const server = NodeNet.createServer((socket) => socket.end(name));
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => server.close()),
  ).pipe(
    Effect.map((server) => `http://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}`),
  );

/** What a client connecting to `origin` is told, or nothing when it is turned away. */
const answerFrom = (origin: string) =>
  Effect.callback<string>((resume) => {
    let answer = "";
    const socket = NodeNet.connect(Number(new URL(origin).port), "127.0.0.1");
    socket.on("data", (chunk) => {
      answer += chunk.toString("utf8");
    });
    socket.on("error", () => undefined);
    socket.on("close", () => resume(Effect.succeed(answer)));
  });

it.layer(NodeServices.layer)("IrohNode", (it) => {
  it.effect("keeps a gateway's address across a helper crash and follows the relay setting", () =>
    Effect.gen(function* () {
      const { node, spawned } = yield* setup({ SUPATERM_IROH_RELAY_URL: RELAY });
      expect(node.configured).toBe(true);
      yield* node.serve(host);
      const first = yield* Queue.take(spawned);
      expect(first.env).toEqual({ HOME: "/home/alice" });
      yield* emit(first, { version: 1, type: "hello" });
      expect(yield* Queue.take(first.commands)).toEqual({
        version: 1,
        type: "start",
        relays: [{ url: RELAY, quicPort: 7842 }],
        direct: true,
        host: {
          secretKey: Buffer.from(host.secret).toString("base64url"),
          ingressAddress: host.ingressAddress,
          ingressSecret: host.ingressSecret,
        },
        verbose: false,
      });

      const reports = yield* Queue.unbounded<string | undefined>();
      const opening = yield* node
        .open(ENDPOINT, (via) => Queue.offerUnsafe(reports, via))
        .pipe(Effect.forkScoped);
      const opened = yield* Queue.take(first.commands);
      expect(opened).toMatchObject({ type: "open", endpointId: ENDPOINT, relayUrl: RELAY });
      const id = opened.type === "open" ? opened.id : "";
      const listening = (origin: string) => ({
        version: 1,
        type: "gateway",
        id,
        gateway: { state: "listening", origin },
      });
      yield* emit(first, listening(yield* listenAs("first helper")));
      const origin = yield* Fiber.join(opening);
      expect(opened).toMatchObject({ authority: new URL(origin).host });
      expect(yield* answerFrom(origin)).toBe("first helper");
      yield* emit(first, {
        version: 1,
        type: "gateway",
        id,
        gateway: { state: "connected", via: "direct" },
      });
      expect(yield* Queue.take(reports)).toBe("direct");

      yield* Deferred.succeed(first.exit, 1);
      expect(yield* Queue.take(reports)).toBeUndefined();
      expect(yield* answerFrom(origin)).toBe("");
      yield* TestClock.adjust("1 second");
      const second = yield* Queue.take(spawned);
      yield* emit(second, { version: 1, type: "hello" });
      expect(yield* Queue.take(second.commands)).toMatchObject({ type: "start", host: {} });
      expect(yield* Queue.take(second.commands)).toEqual(opened);
      yield* emit(second, listening(yield* listenAs("second helper")));
      yield* emit(second, {
        version: 1,
        type: "gateway",
        id,
        gateway: { state: "connected", via: "relay" },
      });
      expect(yield* Queue.take(reports)).toBe("relay");
      expect(yield* answerFrom(origin)).toBe("second helper");

      yield* node.unserve;
      yield* Deferred.await(second.killed);
      const third = yield* Queue.take(spawned);
      yield* emit(third, { version: 1, type: "hello" });
      expect(yield* Queue.take(third.commands)).toMatchObject({ type: "start", host: null });
      expect(yield* Queue.take(third.commands)).toEqual(opened);
    }),
  );

  it.effect("sends a gateway's close when its scope ends", () =>
    Effect.gen(function* () {
      const { node, spawned } = yield* setup({
        SUPATERM_IROH_RELAY_URL: RELAY,
        SUPATERM_IROH_DIRECT: "0",
      });
      const closing = yield* Effect.scoped(
        Effect.gen(function* () {
          const opening = yield* node.open(ENDPOINT, () => undefined).pipe(Effect.forkScoped);
          const helper = yield* Queue.take(spawned);
          yield* emit(helper, { version: 1, type: "hello" });
          expect(yield* Queue.take(helper.commands)).toMatchObject({
            type: "start",
            direct: false,
            host: null,
          });
          const opened = yield* Queue.take(helper.commands);
          const id = opened.type === "open" ? opened.id : "";
          yield* emit(helper, {
            version: 1,
            type: "gateway",
            id,
            gateway: { state: "listening", origin: "http://127.0.0.1:5200" },
          });
          yield* Fiber.join(opening);
          return { helper, id };
        }),
      );
      expect(yield* Queue.take(closing.helper.commands)).toEqual({
        version: 1,
        type: "close",
        id: closing.id,
      });
    }),
  );

  it.effect(
    "offers a link behind a code until its reader leaves, and re-offers after a crash",
    () =>
      Effect.gen(function* () {
        const { node, spawned } = yield* setup({ SUPATERM_IROH_RELAY_URL: RELAY });
        const statuses = yield* Queue.unbounded<PairingCodeStatus>();
        const reading = yield* node.offer(LINK).pipe(
          Stream.runForEach((status) => Queue.offer(statuses, status)),
          Effect.forkScoped,
        );
        const first = yield* Queue.take(spawned);
        yield* emit(first, { version: 1, type: "hello" });
        yield* Queue.take(first.commands);
        const offered = yield* Queue.take(first.commands);
        expect(offered).toMatchObject({ type: "offer", payload: LINK });
        const id = offered.type === "offer" ? offered.id : "";
        const waiting = (code: string) => ({
          version: 1,
          type: "offer",
          id,
          offer: { state: "waiting", code },
        });
        yield* emit(first, waiting("one-two-three"));
        expect(yield* Queue.take(statuses)).toEqual({ state: "waiting", code: "one-two-three" });

        yield* Deferred.succeed(first.exit, 1);
        yield* TestClock.adjust("1 second");
        const second = yield* Queue.take(spawned);
        yield* emit(second, { version: 1, type: "hello" });
        yield* Queue.take(second.commands);
        expect(yield* Queue.take(second.commands)).toEqual(offered);
        yield* emit(second, waiting("four-five-six"));
        expect(yield* Queue.take(statuses)).toEqual({ state: "waiting", code: "four-five-six" });
        yield* emit(second, {
          version: 1,
          type: "offer",
          id,
          offer: { state: "claimed" },
        });
        expect(yield* Queue.take(statuses)).toEqual({ state: "claimed" });

        yield* Deferred.succeed(second.exit, 1);
        yield* TestClock.adjust("2 seconds");
        const third = yield* Queue.take(spawned);
        yield* emit(third, { version: 1, type: "hello" });
        yield* Queue.take(third.commands);
        yield* Fiber.interrupt(reading);
        expect(yield* Queue.take(third.commands)).toEqual({ version: 1, type: "close", id });
      }),
  );

  it.effect("claims a typed code and says why when the helper cannot", () =>
    Effect.gen(function* () {
      const { node, spawned } = yield* setup({ SUPATERM_IROH_RELAY_URL: RELAY });
      const claiming = yield* node.claim("one two three").pipe(Effect.forkScoped);
      const helper = yield* Queue.take(spawned);
      yield* emit(helper, { version: 1, type: "hello" });
      yield* Queue.take(helper.commands);
      const claimed = yield* Queue.take(helper.commands);
      expect(claimed).toMatchObject({ type: "claim", code: "one two three" });
      const id = claimed.type === "claim" ? claimed.id : "";
      yield* emit(helper, {
        version: 1,
        type: "claim",
        id,
        claim: { state: "received", payload: LINK },
      });
      expect(yield* Fiber.join(claiming)).toBe(LINK);
      expect(yield* Queue.take(helper.commands)).toEqual({ version: 1, type: "close", id });

      const failing = yield* node.claim("seven eight nine").pipe(Effect.flip, Effect.forkScoped);
      const retried = yield* Queue.take(helper.commands);
      yield* emit(helper, {
        version: 1,
        type: "claim",
        id: retried.type === "claim" ? retried.id : "",
        claim: { state: "failed", reason: "used" },
      });
      expect(yield* Fiber.join(failing)).toMatchObject({ reason: "used" });
    }),
  );

  it.effect("stays off, starting nothing, until a relay is configured", () =>
    Effect.gen(function* () {
      const { node, spawned } = yield* setup({});
      expect(node.configured).toBe(false);
      yield* node.serve(host);
      expect(yield* node.open(ENDPOINT, () => undefined).pipe(Effect.flip)).toMatchObject({
        reason: "not-configured",
      });
      expect(yield* Stream.runCollect(node.offer(LINK))).toEqual([
        { state: "ended", reason: "unavailable" },
      ]);
      expect(yield* node.claim("one two three").pipe(Effect.flip)).toMatchObject({
        reason: "unavailable",
      });
      expect(yield* Queue.size(spawned)).toBe(0);
    }),
  );
});
