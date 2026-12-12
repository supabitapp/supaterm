import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import type { DesktopRelayViaChange } from "@supaterm/contracts";
import { beforeEach, vi } from "vite-plus/test";
import type { IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { DesktopIrohHelper, DesktopIrohHelperError } from "./DesktopIrohHelper.ts";
import * as RelayGateway from "./DesktopRelayGateway.ts";

const { openLoopbackRelay } = vi.hoisted(() => ({
  openLoopbackRelay: vi.fn<typeof import("@supaterm/shared/relay/tunnelNode").openLoopbackRelay>(),
}));
vi.mock("@supaterm/shared/relay/tunnelNode", () => ({ openLoopbackRelay }));

const address = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const RELAY_URL = "wss://relay.example";
const IROH = {
  relayUrls: ["https://iroh.example/", "https://other.example/"],
  directAddrs: ["192.168.1.20:3773"],
} as const;
const HELPER_ORIGIN = "http://127.0.0.1:5000";
beforeEach(() => openLoopbackRelay.mockReset());

/** A desktop whose helper, when it has one, dials every host to `HELPER_ORIGIN`. */
function desktop(options: {
  readonly helper: boolean;
  readonly answers?: (origin: string) => Promise<boolean>;
}) {
  const dial = vi.fn<IrohHelperClient["dial"]>(async () => ({
    origin: HELPER_ORIGIN,
    close: () => {},
  }));
  const exit = Promise.withResolvers<void>();
  const running: Pick<IrohHelperClient, "dial" | "exited" | "start"> = {
    dial,
    exited: exit.promise,
    start: async () => "started",
  };
  const started: Array<ReadonlyArray<string>> = [];
  const layer = Layer.effect(
    RelayGateway.DesktopRelayGateway,
    RelayGateway.make(options.answers ?? (async () => true)),
  ).pipe(
    Layer.provide(
      Layer.succeed(DesktopIrohHelper, {
        available: options.helper,
        start: (relayUrls) =>
          options.helper
            ? Effect.sync(() => {
                started.push(relayUrls);
                return running as IrohHelperClient;
              })
            : Effect.fail(new DesktopIrohHelperError({ reason: "binary-missing" })),
      }),
    ),
  );
  return { layer, dial, started, exit: exit.resolve };
}
const DesktopRelayGateway = { ...RelayGateway, layer: desktop({ helper: false }).layer };

it.effect("rejects a pending start revoked by stop and closes its listener once", () =>
  Effect.gen(function* () {
    const entered = Promise.withResolvers<void>();
    const prepared = Promise.withResolvers<Awaited<ReturnType<typeof openLoopbackRelay>>>();
    const close = vi.fn(async () => {});
    openLoopbackRelay.mockImplementationOnce(() => {
      entered.resolve();
      return prepared.promise;
    });
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    const opening = yield* gateway
      .start(address, RELAY_URL)
      .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
    yield* Effect.promise(() => entered.promise);
    const stopping = yield* gateway
      .stop(address)
      .pipe(Effect.forkChild({ startImmediately: true }));
    prepared.resolve({ origin: "http://127.0.0.1:4321", close });
    expect((yield* Fiber.join(opening))._tag).toBe("Failure");
    yield* Fiber.join(stopping);
    expect(close).toHaveBeenCalledTimes(1);
  }).pipe(Effect.provide(DesktopRelayGateway.layer)),
);

it.effect("revokes a start waiting behind a close while allowing a later fresh start", () =>
  Effect.gen(function* () {
    const closing = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const oldClose = vi.fn(async () => {
      closing.resolve();
      await closed.promise;
    });
    openLoopbackRelay.mockResolvedValueOnce({ origin: "http://127.0.0.1:4321", close: oldClose });
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    yield* gateway.start(address, RELAY_URL);
    const firstStop = yield* gateway
      .stop(address)
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Effect.promise(() => closing.promise);
    const opening = yield* gateway
      .start(address, RELAY_URL)
      .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
    const secondStop = yield* gateway
      .stop(address)
      .pipe(Effect.forkChild({ startImmediately: true }));
    const newClose = vi.fn(async () => {});
    openLoopbackRelay.mockResolvedValueOnce({ origin: "http://127.0.0.1:4322", close: newClose });
    closed.resolve();
    yield* Fiber.join(firstStop);
    yield* Fiber.join(secondStop);
    expect((yield* Fiber.join(opening))._tag).toBe("Failure");
    expect(openLoopbackRelay).toHaveBeenCalledTimes(1);
    expect(yield* gateway.start(address, RELAY_URL)).toBe("http://127.0.0.1:4322");
    yield* gateway.stop(address);
    expect(oldClose).toHaveBeenCalledTimes(1);
    expect(newClose).toHaveBeenCalledTimes(1);
  }).pipe(Effect.provide(DesktopRelayGateway.layer)),
);

it.effect.each(["binding", "closing"] as const)(
  "disposal revokes a start during %s and drains all closing listeners",
  (state) =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
      const services = yield* Layer.buildWithScope(DesktopRelayGateway.layer, scope);
      const gateway = Context.get(services, DesktopRelayGateway.DesktopRelayGateway);
      const entered = Promise.withResolvers<void>();
      const prepared = Promise.withResolvers<Awaited<ReturnType<typeof openLoopbackRelay>>>();
      const closing = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<void>();
      const close = vi.fn(async () => {
        closing.resolve();
        if (state === "closing") await closed.promise;
      });
      openLoopbackRelay.mockImplementationOnce(() => {
        entered.resolve();
        return prepared.promise;
      });
      const first = yield* gateway
        .start(address, RELAY_URL)
        .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      yield* Effect.promise(() => entered.promise);
      let pending = first;
      if (state === "closing") {
        prepared.resolve({ origin: "http://127.0.0.1:4321", close });
        expect((yield* Fiber.join(first))._tag).toBe("Success");
        yield* gateway.stop(address).pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.promise(() => closing.promise);
        pending = yield* gateway
          .start(address, RELAY_URL)
          .pipe(Effect.result, Effect.forkChild({ startImmediately: true }));
      }
      const disposed = yield* Scope.close(scope, Exit.void).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      expect((yield* gateway.start(address, RELAY_URL).pipe(Effect.result))._tag).toBe("Failure");
      prepared.resolve({ origin: "http://127.0.0.1:4321", close });
      closed.resolve();
      expect((yield* Fiber.join(pending))._tag).toBe("Failure");
      yield* Fiber.join(disposed);
      expect(openLoopbackRelay).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    }),
);

it.effect("a failed close does not prevent reopening or disposal of other environments", () =>
  Effect.gen(function* () {
    const close = vi.fn(async () => {});
    const failedClose = vi.fn(async () => {
      throw new Error("Listener close failed");
    });
    openLoopbackRelay
      .mockResolvedValueOnce({ origin: "http://127.0.0.1:4321", close: failedClose })
      .mockResolvedValueOnce({ origin: "http://127.0.0.1:4322", close: failedClose })
      .mockResolvedValueOnce({ origin: "http://127.0.0.1:4323", close });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
        yield* gateway.start(address, RELAY_URL);
        expect((yield* gateway.stop(address).pipe(Effect.result))._tag).toBe("Failure");
        expect(yield* gateway.start(address, RELAY_URL)).toBe("http://127.0.0.1:4322");
        const other = `https://${"33".repeat(16)}.${"44".repeat(16)}.relay.supaterm.alt/`;
        yield* gateway.start(other, RELAY_URL);
      }).pipe(Effect.provide(DesktopRelayGateway.layer)),
    );
    expect(failedClose).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
  }),
);

it.effect("a repeated start updates direct candidates without reopening the tunnel", () =>
  Effect.gen(function* () {
    const LAN = "ws://192.168.1.20:3773";
    const TAILNET = "ws://100.64.0.7:3773";
    const close = vi.fn(async () => {});
    openLoopbackRelay.mockResolvedValueOnce({ origin: "http://127.0.0.1:4321", close });
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    expect(yield* gateway.start(address, RELAY_URL, [LAN])).toBe("http://127.0.0.1:4321");
    expect(yield* gateway.start(address, RELAY_URL, [TAILNET])).toBe("http://127.0.0.1:4321");
    expect(openLoopbackRelay).toHaveBeenCalledTimes(1);
    expect(openLoopbackRelay.mock.calls[0]![1].directUrls?.()).toEqual([TAILNET]);
    expect(close).not.toHaveBeenCalled();
    yield* gateway.stop(address);
    expect(close).toHaveBeenCalledTimes(1);
  }).pipe(Effect.provide(DesktopRelayGateway.layer)),
);

it.effect("pushes the tunnel's transport as it changes and on each start, until it stops", () =>
  Effect.gen(function* () {
    const identity = address.slice(0, -1);
    openLoopbackRelay.mockResolvedValueOnce({
      origin: "http://127.0.0.1:4321",
      close: async () => {},
    });
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    const changes: Array<DesktopRelayViaChange> = [];
    yield* gateway.subscribe((change) => Effect.sync(() => changes.push(change)));
    yield* gateway.start(address, RELAY_URL);
    const report = openLoopbackRelay.mock.calls[0]![1].onVia!;
    report("direct");
    report("direct");
    report("relay");
    yield* gateway.start(address, RELAY_URL);
    yield* gateway.stop(address);
    report("direct");
    expect(changes.map(({ address, via }) => ({ address, via }))).toEqual([
      { address: identity, via: null },
      { address: identity, via: "direct" },
      { address: identity, via: "relay" },
      { address: identity, via: "relay" },
      { address: identity, via: null },
    ]);
  }).pipe(Effect.provide(DesktopRelayGateway.layer)),
);

it.effect("dials a host known to speak the new transport through the helper first", () => {
  const { layer, dial, started } = desktop({ helper: true });
  return Effect.gen(function* () {
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    const changes: Array<DesktopRelayViaChange> = [];
    yield* gateway.subscribe((change) => Effect.sync(() => changes.push(change)));
    expect(yield* gateway.start(address, RELAY_URL, [], { iroh: IROH })).toBe(HELPER_ORIGIN);
    expect(started).toEqual([IROH.relayUrls]);
    expect(dial.mock.calls[0]![0]).toEqual({
      endpointId: `${"11".repeat(16)}${"22".repeat(16)}`,
      ...IROH,
    });
    expect(openLoopbackRelay).not.toHaveBeenCalled();
    dial.mock.calls[0]![1]!("direct", "192.168.1.8");
    expect(changes.at(-1)).toMatchObject({
      address: address.slice(0, -1),
      via: "iroh-direct",
      peerIp: "192.168.1.8",
    });
    const original = changes.at(-1)?.endpointKey;
    yield* gateway.start(address, RELAY_URL, [], {
      iroh: { relayUrls: ["https://other.example/"] },
    });
    dial.mock.calls[1]![1]!("direct", "100.88.14.7");
    expect(changes.at(-1)?.endpointKey).not.toEqual(original);
    expect(changes.at(-1)?.peerIp).toBe("100.88.14.7");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "dials again through the replacement once the helper it dialed through has exited",
  () => {
    const { layer, dial, exit } = desktop({ helper: true });
    return Effect.gen(function* () {
      const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
      const connect = gateway.start(address, RELAY_URL, [], { iroh: IROH, choosing: "connecting" });
      yield* connect;
      yield* connect;
      expect(dial).toHaveBeenCalledTimes(1);
      exit();
      yield* connect;
      expect(dial).toHaveBeenCalledTimes(2);
      expect(openLoopbackRelay).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer));
  },
);

it.effect("moves a legacy doorway to the new transport once the host answers there", () => {
  let irohAnswers = false;
  const { layer, dial } = desktop({ helper: true, answers: async () => irohAnswers });
  const closeLegacy = vi.fn(async () => {});
  openLoopbackRelay.mockResolvedValueOnce({ origin: "http://127.0.0.1:4321", close: closeLegacy });
  return Effect.gen(function* () {
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    const start = (choosing: "connecting" | "upgrading") =>
      gateway.start(address, RELAY_URL, [], { iroh: IROH, choosing });
    expect(yield* start("connecting")).toBe("http://127.0.0.1:4321");
    expect(yield* start("upgrading")).toBe("http://127.0.0.1:4321");
    expect(closeLegacy).not.toHaveBeenCalled();
    irohAnswers = true;
    expect(yield* start("upgrading")).toBe(HELPER_ORIGIN);
    expect([closeLegacy.mock.calls.length, dial.mock.calls.length]).toEqual([1, 3]);
    expect(yield* start("upgrading")).toBe(HELPER_ORIGIN);
    expect(dial).toHaveBeenCalledTimes(3);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  { name: "a host not known to speak the new transport", helper: true, iroh: undefined },
  { name: "any host when this build has no helper", helper: false, iroh: IROH },
])("opens only the legacy tunnel for $name", ({ helper, iroh }) => {
  const { layer, dial, started } = desktop({ helper });
  openLoopbackRelay.mockResolvedValueOnce({
    origin: "http://127.0.0.1:4321",
    close: async () => {},
  });
  return Effect.gen(function* () {
    const gateway = yield* DesktopRelayGateway.DesktopRelayGateway;
    expect(yield* gateway.start(address, RELAY_URL, [], { iroh, choosing: "connecting" })).toBe(
      "http://127.0.0.1:4321",
    );
    expect([started, dial.mock.calls]).toEqual([[], []]);
  }).pipe(Effect.provide(layer));
});
