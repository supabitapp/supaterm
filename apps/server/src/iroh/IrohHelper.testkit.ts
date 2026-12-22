// oxlint-disable effecttsgo/node-builtin-import -- stands in for the helper's own loopback listeners.
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { irohEndpointIdOfRelayAddress } from "@supaterm/shared/iroh/protocol";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as IrohHelper from "./IrohHelper.ts";
import { openIngress } from "./IrohIngress.ts";

interface Host {
  readonly relayUrls: ReadonlyArray<string>;
  readonly ingress: string;
  readonly secret: string;
}

const hosts = new Map<string, Host>();

/** Has `server` answer dials for the relay address `address`, but only on `relayUrls`. */
export const serveTunnel = Effect.fnUntraced(function* (
  server: NodeHttp.Server,
  address: string,
  relayUrls: ReadonlyArray<string>,
) {
  const endpointId = irohEndpointIdOfRelayAddress(address);
  if (endpointId === null) return yield* Effect.die("not a relay address");
  const ingress = yield* openIngress(server);
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      hosts.set(endpointId, { relayUrls, ingress: ingress.address, secret: ingress.secret }),
    ),
    () => Effect.sync(() => hosts.delete(endpointId)),
  );
});

/** A loopback doorway that hands each connection to the host as the real helper does. */
function openDoorway(endpointId: string, relayUrls: ReadonlyArray<string>) {
  const sockets = new Set<NodeNet.Socket>();
  const listener = NodeNet.createServer((socket) => {
    const host = hosts.get(endpointId);
    if (host === undefined || !Equal.equals(host.relayUrls, relayUrls)) return socket.destroy();
    const upstream = NodeNet.connect(Number(host.ingress.split(":")[1]), "127.0.0.1");
    upstream.write(`${JSON.stringify({ secret: host.secret, endpointId, via: "relay" })}\n`);
    for (const [from, to] of [
      [socket, upstream],
      [upstream, socket],
    ] as const) {
      sockets.add(from);
      from.on("error", () => to.destroy());
      from.on("close", () => {
        sockets.delete(from);
        to.destroy();
      });
      from.pipe(to);
    }
  });
  const opened = new Promise<string>((resolve) => {
    listener.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(listener.address() as NodeNet.AddressInfo).port}`),
    );
  });
  return {
    opened,
    close: () => {
      listener.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

/** A helper whose doorways reach the hosts `serveTunnel` put up. */
export const layerTest = Layer.effect(
  IrohHelper.IrohHelper,
  Effect.gen(function* () {
    const doorways = new Map<string, ReturnType<typeof openDoorway>>();
    let ids = 0;
    const client = createIrohHelperClient(
      ({ onEvent }) => ({
        send: (command) => {
          if (command.type === "start") onEvent({ type: "ready", endpointId: "test" });
          if (command.type === "dial.open") {
            const doorway = openDoorway(command.endpointId, command.relayUrls);
            doorways.set(command.id, doorway);
            void doorway.opened.then((origin) =>
              onEvent({ type: "dial.ready", id: command.id, origin }),
            );
          }
          if (command.type === "dial.close") {
            doorways.get(command.id)?.close();
            doorways.delete(command.id);
          }
        },
        close: () => {},
      }),
      () => String(++ids),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const doorway of doorways.values()) doorway.close();
      }),
    );
    return IrohHelper.IrohHelper.of({ client: Effect.succeed(client) });
  }),
);
