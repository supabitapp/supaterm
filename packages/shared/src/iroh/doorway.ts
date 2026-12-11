import type { LoopbackRelay, RelayVia } from "../relay/loopbackPool.ts";
import type { TunnelVia } from "../relay/tunnel.ts";
import { openPreferringIroh } from "./chooser.ts";
import type { IrohDoorway } from "./dial.ts";

type Transport = "iroh" | "legacy";
type Report = (via: TunnelVia | undefined) => void;

interface Door extends LoopbackRelay {
  readonly transport: Transport;
  readonly alive: () => boolean;
  via: TunnelVia | undefined;
}

const pathOf = (door: Door): RelayVia | undefined =>
  door.via === undefined || door.transport === "legacy" ? door.via : `iroh-${door.via}`;

/**
 * A doorway outlives many connections, so each choice of transport serves one:
 * `refresh` chooses again before every later connection. A choice made while the
 * host was down then cannot strand later connections on the legacy transport.
 */
export async function openPreferredDoorway(input: {
  readonly iroh: (report: Report) => Promise<IrohDoorway>;
  readonly legacy: (report: Report) => Promise<LoopbackRelay>;
  readonly answers: (origin: string) => Promise<boolean>;
  /** Hears the path of the doorway in use, which names its transport. */
  readonly report: (via: RelayVia | undefined) => void;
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
        if (current === door) input.report(pathOf(door));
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
      current = next;
      origin = next.origin;
      unused = previous !== next;
      input.report(pathOf(next));
      if (previous !== next) await previous?.close().catch(() => {});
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
    /**
     * The host just said it answers on the new transport. A doorway on the legacy one tries
     * the new one again, and closes the legacy doorway under its connections only once the
     * new one answers. One on the new transport stays, and so does one whose choice no
     * connection has used yet.
     */
    upgrade: async () => {
      if (closed) throw new Error("Relay doorway closed");
      if (current?.transport === "legacy" && !unused) await chooseOnce();
    },
    close: async () => {
      closed = true;
      await choosing?.catch(() => {});
      await current?.close();
    },
  };
}
