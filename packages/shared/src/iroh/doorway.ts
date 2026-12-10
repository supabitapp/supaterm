import type { LoopbackRelay } from "../relay/loopbackPool.ts";
import type { TunnelVia } from "../relay/tunnel.ts";
import { type IrohRoute, openPreferringIroh } from "./chooser.ts";
import type { IrohHelperClient } from "./helperClient.ts";
import { irohEndpointIdOfRelayAddress } from "./protocol.ts";

type Transport = "iroh" | "legacy";
type Report = (via: TunnelVia | undefined) => void;

/** A doorway on the new transport dies with its helper. A dead one is opened again, not checked. */
export interface IrohDoorway extends LoopbackRelay {
  readonly alive?: () => boolean;
}

/**
 * Opens a doorway to the host at `address` through a running helper. The helper
 * makes its home on the relay of the first host it reaches, so it never talks to
 * a relay nobody here chose.
 */
export async function dialIrohDoorway(
  running: IrohHelperClient,
  address: string,
  route: IrohRoute,
  report?: Report,
  port?: number,
): Promise<IrohDoorway> {
  const endpointId = irohEndpointIdOfRelayAddress(address);
  if (endpointId === null) throw new Error("Not a relay address");
  await running.start(route.relayUrl);
  const dialed = await running.dial(
    { endpointId, ...route, ...(port === undefined ? {} : { port }) },
    report,
  );
  let alive = true;
  void running.exited.then(() => {
    alive = false;
  });
  return { origin: dialed.origin, alive: () => alive, close: async () => dialed.close() };
}

interface Door extends LoopbackRelay {
  readonly transport: Transport;
  readonly alive: () => boolean;
  via: TunnelVia | undefined;
}

/**
 * A doorway outlives many connections, so each choice of transport serves one:
 * `refresh` chooses again before every later connection. A choice made while the
 * host was down then cannot strand later connections on the legacy transport.
 */
export async function openPreferredDoorway(input: {
  readonly iroh: (report: Report) => Promise<IrohDoorway>;
  readonly legacy: (report: Report) => Promise<LoopbackRelay>;
  readonly answers: (origin: string) => Promise<boolean>;
  readonly report: Report;
}) {
  let current: Door | undefined;
  let choosing: Promise<void> | undefined;
  let origin = "";
  let unused = true;
  let closed = false;

  const open = async (transport: Transport): Promise<Door> => {
    let door: Door | undefined;
    let early: TunnelVia | undefined;
    const relay: IrohDoorway = await input[transport]((via) => {
      if (door === undefined) early = via;
      else {
        door.via = via;
        if (current === door) input.report(via);
      }
    });
    let closing: Promise<void> | undefined;
    door = {
      transport,
      origin: relay.origin,
      alive: relay.alive ?? (() => true),
      via: early,
      close: () => (closing ??= relay.close()),
    };
    return door;
  };

  const choose = async (): Promise<void> => {
    const previous = current;
    const kept = (transport: Transport) => () =>
      previous?.transport === transport && previous.alive()
        ? Promise.resolve(previous)
        : open(transport);
    try {
      const next = await openPreferringIroh({
        iroh: kept("iroh"),
        legacy: kept("legacy"),
        answers: input.answers,
      });
      if (previous !== next) await previous?.close().catch(() => {});
      current = next;
      origin = next.origin;
      unused = true;
      input.report(next.via);
      if (closed) await next.close();
    } catch (error) {
      await previous?.close().catch(() => {});
      current = undefined;
      input.report(undefined);
      throw error;
    }
  };
  const chooseOnce = () =>
    (choosing ??= choose().finally(() => {
      choosing = undefined;
    }));

  await chooseOnce();
  return {
    get origin() {
      return origin;
    },
    /** False once the doorway in use is gone, as when its helper exited. The next `refresh` opens another. */
    alive: () => current?.alive() ?? false,
    transport: () => current?.transport,
    refresh: async () => {
      if (closed) throw new Error("Relay doorway closed");
      if (!unused || choosing !== undefined || current?.alive() !== true) await chooseOnce();
      unused = false;
    },
    close: async () => {
      closed = true;
      await choosing?.catch(() => {});
      await current?.close();
    },
  };
}
