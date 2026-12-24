import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { DesktopRelayViaChange } from "@supaterm/contracts/ipc";
import type { IrohRoute } from "@supaterm/contracts/relay";
import { createIrohHelperClient, type IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import type { IrohCommand, IrohEvent } from "@supaterm/shared/iroh/protocol";
import { DesktopIrohHelper, DesktopIrohHelperError } from "./DesktopIrohHelper.ts";
import { DesktopRelayGateway, layer } from "./DesktopRelayGateway.ts";

const address = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt/`;
const IROH: IrohRoute = {
  relayUrls: ["https://iroh.example/", "https://other.example/"],
  directAddrs: ["192.168.1.20:3773"],
};

/** A desktop whose helper answers every dial, and is replaced after it exits. */
function desktop() {
  const sent: Array<IrohCommand> = [];
  const relays: Array<ReadonlyArray<string>> = [];
  let ids = 0;
  let running:
    | {
        readonly client: IrohHelperClient;
        readonly emit: (event: IrohEvent) => void;
        readonly exit: () => void;
      }
    | undefined;
  const start = (relayUrls: ReadonlyArray<string>) =>
    Effect.sync(() => {
      relays.push(relayUrls);
      if (running) return running.client;
      let emit: (event: IrohEvent) => void = () => {};
      let exit = () => {};
      const client = createIrohHelperClient(
        ({ onEvent, onExit }) => {
          emit = onEvent;
          exit = onExit;
          return {
            send: (command) => {
              sent.push(command);
              if (command.type === "start") onEvent({ type: "ready", endpointId: "desktop" });
              if (command.type === "dial.open")
                onEvent({
                  type: "dial.ready",
                  id: command.id,
                  origin: `http://127.0.0.1:${5000 + Number(command.id)}`,
                });
            },
            close: () => {},
          };
        },
        () => String(++ids),
      );
      running = { client, emit, exit };
      return client;
    });
  return {
    layer: layer.pipe(Layer.provide(Layer.succeed(DesktopIrohHelper, { start }))),
    relays,
    dials: () => sent.filter((command) => command.type === "dial.open"),
    closed: () => sent.flatMap((command) => (command.type === "dial.close" ? [command.id] : [])),
    path: (id: string, via: "relay" | "direct", peerIp?: string) =>
      running!.emit({ type: "dial.path", id, via, ...(peerIp ? { peerIp } : {}) }),
    exit: () => {
      const { exit } = running!;
      running = undefined;
      exit();
    },
  };
}

it.effect("dials through the helper and pushes each doorway's path until it stops", () => {
  const test = desktop();
  return Effect.gen(function* () {
    const gateway = yield* DesktopRelayGateway;
    const changes: Array<DesktopRelayViaChange> = [];
    yield* gateway.subscribe((change) => Effect.sync(() => changes.push(change)));
    expect(yield* gateway.start(address, IROH)).toBe("http://127.0.0.1:5001");
    expect(yield* gateway.start(address, IROH)).toBe("http://127.0.0.1:5001");
    expect(test.relays).toEqual([IROH.relayUrls]);
    expect(test.dials()).toMatchObject([
      { endpointId: `${"11".repeat(16)}${"22".repeat(16)}`, ...IROH },
    ]);
    test.path("1", "direct", "192.168.1.8");
    const first = changes.at(-1);
    expect(first).toMatchObject({
      address: address.slice(0, -1),
      via: "direct",
      peerIp: "192.168.1.8",
    });
    yield* gateway.start(address, { relayUrls: ["https://other.example/"] });
    test.path("2", "relay");
    expect(changes.at(-1)).toMatchObject({ via: "relay" });
    expect(changes.at(-1)?.endpointKey).not.toEqual(first?.endpointKey);
    yield* gateway.stop(address);
    expect(changes.at(-1)).toEqual({ address: address.slice(0, -1), via: null });
    expect(test.closed()).toEqual(["1", "2"]);
  }).pipe(Effect.provide(test.layer));
});

it.effect(
  "dials again through the replacement once the helper it dialed through has exited",
  () => {
    const test = desktop();
    return Effect.gen(function* () {
      const gateway = yield* DesktopRelayGateway;
      yield* gateway.start(address, IROH);
      test.exit();
      yield* Effect.promise(() => Promise.resolve());
      expect(yield* gateway.start(address, IROH)).toBe("http://127.0.0.1:5002");
    }).pipe(Effect.provide(test.layer));
  },
);

it.effect("fails to start when this build has no helper", () =>
  Effect.gen(function* () {
    const gateway = yield* DesktopRelayGateway;
    expect(yield* gateway.start(address).pipe(Effect.flip)).toMatchObject({ operation: "start" });
  }).pipe(
    Effect.provide(
      layer.pipe(
        Layer.provide(
          Layer.succeed(DesktopIrohHelper, {
            start: () => Effect.fail(new DesktopIrohHelperError({ reason: "binary-missing" })),
          }),
        ),
      ),
    ),
  ),
);
