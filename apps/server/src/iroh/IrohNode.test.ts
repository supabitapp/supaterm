import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";
import { expect } from "vite-plus/test";

import { emit, makeFakeHelperSpawner } from "../process/fakeHelper.testkit.ts";
import * as IrohBinary from "./IrohBinary.ts";
import * as IrohNode from "./IrohNode.ts";
import type { HelperCommand } from "./protocol.ts";

const RELAY = "https://iroh.example.test/";
const ENDPOINT = "ab".repeat(32);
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
      expect(opened).toMatchObject({
        type: "open",
        endpointId: ENDPOINT,
        relayUrl: RELAY,
        port: 0,
      });
      const id = opened.type === "open" ? opened.id : "";
      yield* emit(first, {
        version: 1,
        type: "gateway",
        id,
        gateway: { state: "listening", origin: "http://127.0.0.1:5123" },
      });
      expect(yield* Fiber.join(opening)).toBe("http://127.0.0.1:5123");
      yield* emit(first, {
        version: 1,
        type: "gateway",
        id,
        gateway: { state: "connected", via: "direct" },
      });
      expect(yield* Queue.take(reports)).toBe("direct");

      yield* Deferred.succeed(first.exit, 1);
      expect(yield* Queue.take(reports)).toBeUndefined();
      yield* TestClock.adjust("1 second");
      const second = yield* Queue.take(spawned);
      yield* emit(second, { version: 1, type: "hello" });
      expect(yield* Queue.take(second.commands)).toMatchObject({ type: "start", host: {} });
      expect(yield* Queue.take(second.commands)).toEqual({ ...opened, port: 5123 });

      yield* node.unserve;
      yield* Deferred.await(second.killed);
      const third = yield* Queue.take(spawned);
      yield* emit(third, { version: 1, type: "hello" });
      expect(yield* Queue.take(third.commands)).toMatchObject({ type: "start", host: null });
      expect(yield* Queue.take(third.commands)).toEqual({ ...opened, port: 5123 });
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

  it.effect("stays off, starting nothing, until a relay is configured", () =>
    Effect.gen(function* () {
      const { node, spawned } = yield* setup({});
      expect(node.configured).toBe(false);
      yield* node.serve(host);
      expect(yield* node.open(ENDPOINT, () => undefined).pipe(Effect.flip)).toMatchObject({
        reason: "not-configured",
      });
      expect(yield* Queue.size(spawned)).toBe(0);
    }),
  );
});
