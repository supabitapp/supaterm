// @effect-diagnostics nodeBuiltinImport:off - one loopback listener in front of the relay and iroh carriers.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { normalizeIrohRelayUrl } from "@supaterm/contracts";
import type { LoopbackRelay } from "@supaterm/shared/relay/loopbackPool";
import { after } from "@supaterm/shared/relay/timer";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";

const DESCRIPTOR_PATH = "/.well-known/supaterm/environment";
const PROBE_PATIENCE_MS = 3_000;
// A first iroh connection takes about a second. Past this, connections stop waiting for it.
const IROH_PATIENCE_MS = 2_500;

type Report = (via: TunnelVia | undefined) => void;

export interface IrohCarrier {
  /** The loopback port that reaches the host over iroh, or nothing while the helper is down. */
  readonly port: () => number | undefined;
  readonly close: () => Promise<void>;
}

/** What is known of the iroh relay a host answers on: its URL, null for none, undefined if never asked. */
export type IrohHint = string | null | undefined;

export interface DualRelayInput {
  /** Opens the relay carrier. It answers connections that name `authority`. */
  readonly relay: (authority: string, report: Report) => Promise<LoopbackRelay>;
  /** Opens the iroh carrier to the host on `relayUrl`. It answers connections that name `authority`. */
  readonly iroh: (relayUrl: string, authority: string, report: Report) => Promise<IrohCarrier>;
  readonly remembered: IrohHint;
  readonly remember: (hint: string | null) => void;
  readonly report: Report;
  /** Told when new connections start going another way. They start on the relay. */
  readonly onCarrier?: (carrier: "iroh" | "relay") => void;
  readonly after?: typeof after;
}

interface IrohRoute {
  readonly relayUrl: string;
  /** Absent while the carrier is still opening. */
  carrier?: IrohCarrier;
}

/** Asks the host, through the relay carrier, which iroh relay it answers on. */
const askHost = (port: number, authority: string, wait: typeof after) =>
  new Promise<IrohHint>((resolve) => {
    const request = NodeHttp.get(
      { host: "127.0.0.1", port, path: DESCRIPTOR_PATH, headers: { host: authority } },
      (response) => {
        const chunks: Array<Buffer> = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", () => settle(undefined));
        response.on("end", () => {
          if (response.statusCode !== 200) return settle(undefined);
          try {
            const descriptor: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const advertised =
              typeof descriptor === "object" && descriptor !== null && "irohRelayUrl" in descriptor
                ? descriptor.irohRelayUrl
                : undefined;
            settle(typeof advertised === "string" ? normalizeIrohRelayUrl(advertised) : null);
          } catch {
            settle(undefined);
          }
        });
      },
    );
    const cancel = wait(PROBE_PATIENCE_MS, () => settle(undefined));
    const settle = (hint: IrohHint) => {
      cancel();
      request.destroy();
      resolve(hint);
    };
    request.on("error", () => settle(undefined));
  });

/**
 * One loopback origin for a host that both carriers stand behind. Each connection goes over iroh
 * while iroh is connected and over the relay otherwise, so a host that leaves iroh, or never
 * joined it, stays reachable. The host says which iroh relay it answers on, and is asked through
 * the relay carrier.
 */
export async function openDualRelay(input: DualRelayInput): Promise<LoopbackRelay> {
  const wait = input.after ?? after;
  const sockets = new Set<NodeNet.Socket>();
  const waiting = new Set<() => void>();
  let closed = false;
  let carrying: "iroh" | "relay" = "relay";
  let asking: Promise<IrohHint> | undefined;
  let relayVia: TunnelVia | undefined;
  let irohVia: TunnelVia | undefined;
  let iroh: IrohRoute | undefined;
  let changes = Promise.resolve();
  let settled = Promise.resolve();

  const publish = () => {
    input.report(irohVia ?? relayVia);
    const next = irohVia === undefined ? "relay" : "iroh";
    if (next === carrying) return;
    carrying = next;
    input.onCarrier?.(next);
  };
  const track = (socket: NodeNet.Socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("close", () => sockets.delete(socket));
  };

  let relayPort: number | undefined;
  const target = () => (irohVia === undefined ? undefined : iroh?.carrier?.port()) ?? relayPort;
  const server = NodeNet.createServer({ allowHalfOpen: true, noDelay: true }, (client) => {
    track(client);
    void settled.then(() => {
      const port = target();
      if (client.destroyed || port === undefined) return client.destroy();
      const carrier = NodeNet.connect({
        port,
        host: "127.0.0.1",
        allowHalfOpen: true,
        noDelay: true,
      });
      track(carrier);
      client.once("close", () => carrier.destroy());
      carrier.once("close", () => client.destroy());
      client.pipe(carrier);
      carrier.pipe(client);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const authority = `127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}`;

  const follow = (hint: string | null) => {
    changes = changes.then(async () => {
      if (hint === (iroh?.relayUrl ?? null)) return;
      const previous = iroh;
      iroh = undefined;
      irohVia = undefined;
      publish();
      await previous?.carrier?.close();
      if (hint === null || closed) return;
      const next: IrohRoute = { relayUrl: hint };
      iroh = next;
      const carrier = await input
        .iroh(hint, authority, (via) => {
          if (iroh !== next) return;
          irohVia = via;
          publish();
          for (const wake of waiting) wake();
        })
        .catch(() => undefined);
      if (carrier === undefined) {
        iroh = undefined;
        return;
      }
      next.carrier = carrier;
    });
    return changes;
  };
  const learn = () => {
    asking ??= (async () => {
      if (relayPort === undefined) return undefined;
      const hint = await askHost(relayPort, authority, wait);
      if (hint === undefined || closed) return undefined;
      input.remember(hint);
      await follow(hint);
      return hint;
    })().finally(() => {
      asking = undefined;
    });
    return asking;
  };

  const relay = await input
    .relay(authority, (via) => {
      const reconnected = relayVia === undefined && via !== undefined;
      relayVia = via;
      publish();
      // A host that came back may have joined iroh, left it, or moved relays while it was away.
      if (reconnected) void learn();
    })
    .catch((error: unknown) => {
      server.close();
      throw error;
    });
  relayPort = Number(new URL(relay.origin).port);

  const untilIrohConnects = () =>
    new Promise<void>((resolve) => {
      if (irohVia !== undefined || iroh?.carrier === undefined) return resolve();
      const done = () => {
        cancel();
        waiting.delete(done);
        resolve();
      };
      const cancel = wait(IROH_PATIENCE_MS, done);
      waiting.add(done);
    });

  settled = (async () => {
    if (input.remembered === null) return void learn();
    if (input.remembered === undefined) {
      if ((await learn()) === null) return;
    } else {
      await follow(input.remembered);
      void learn();
    }
    await untilIrohConnects();
  })().catch(() => undefined);

  return {
    origin: `http://${authority}`,
    close: async () => {
      closed = true;
      for (const wake of waiting) wake();
      server.close();
      for (const socket of sockets) socket.destroy();
      await Promise.all([relay.close(), follow(null)]);
    },
  };
}
