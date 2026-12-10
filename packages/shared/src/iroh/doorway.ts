import type { LoopbackRelay } from "../relay/loopbackPool.ts";
import type { TunnelVia } from "../relay/tunnel.ts";
import { openPreferringIroh } from "./chooser.ts";

type Transport = "iroh" | "legacy";
type Report = (via: TunnelVia | undefined) => void;

/** A doorway on the new transport dies with its helper. A dead one is opened again, not checked. */
export interface IrohDoorway extends LoopbackRelay {
  readonly alive?: () => boolean;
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
}): Promise<
  LoopbackRelay & {
    readonly refresh: () => Promise<void>;
    /** False once the doorway in use is gone, as when its helper exited. The next `refresh` opens another. */
    readonly alive: () => boolean;
    readonly transport: () => "iroh" | "legacy" | undefined;
  }
> {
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
