// @effect-diagnostics nodeBuiltinImport:off - one loopback listener in front of the relay and iroh carriers.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { normalizeIrohRelayUrl } from "@supaterm/contracts";
import type { LoopbackRelay } from "@supaterm/shared/relay/loopbackPool";
import { after } from "@supaterm/shared/relay/timer";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";

const DESCRIPTOR_PATH = "/.well-known/supaterm/environment";
const RELAY_ASK_MS = 3_000;
// The helper spends five seconds on a host it cannot find before it answers that it is offline.
const IROH_ASK_MS = 6_000;
// A first iroh connection takes about a second. Past this, connections stop waiting for it.
export const IROH_PATIENCE_MS = 2_500;
export const IROH_RETRY_MS = 30_000;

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
  via: TunnelVia | undefined;
  /** Whether the host last answered a request sent over iroh. Only then do connections use it. */
  works: boolean;
  asking?: Promise<void>;
  /** Set after iroh failed, so a host it cannot reach is not asked on every connection. */
  resting: boolean;
}

/** Asks the host, through the carrier on `port`, which iroh relay it answers on. */
const askHost = (port: number, authority: string, patience: number, wait: typeof after) =>
  new Promise<IrohHint>((resolve) => {
    const request = NodeHttp.get(
      {
        host: "127.0.0.1",
        port,
        path: DESCRIPTOR_PATH,
        headers: { host: authority },
        agent: false,
      },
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
    const cancel = wait(patience, () => settle(undefined));
    const settle = (hint: IrohHint) => {
      cancel();
      request.destroy();
      resolve(hint);
    };
    request.on("error", () => settle(undefined));
  });

/**
 * One loopback origin for a host, with both carriers behind it. A connection goes over iroh only
 * while the host has answered a request sent that way, and over the relay otherwise. The helper
 * dials on demand, so a request is the proof, not the helper's connection state.
 */
export async function openDualRelay(input: DualRelayInput): Promise<LoopbackRelay> {
  const wait = input.after ?? after;
  const sockets = new Set<NodeNet.Socket>();
  let closed = false;
  let carrying: "iroh" | "relay" = "relay";
  let learning: Promise<IrohHint> | undefined;
  let relayVia: TunnelVia | undefined;
  let relayPort: number | undefined;
  let iroh: IrohRoute | undefined;
  let changes = Promise.resolve();
  let settled = Promise.resolve();

  const irohPort = () => (iroh?.works ? iroh.carrier?.port() : undefined);
  const publish = () => {
    const next = irohPort() === undefined ? "relay" : "iroh";
    input.report(next === "iroh" ? (iroh?.via ?? relayVia) : relayVia);
    if (next === carrying) return;
    carrying = next;
    input.onCarrier?.(next);
  };
  const track = (socket: NodeNet.Socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("close", () => sockets.delete(socket));
  };

  const server = NodeNet.createServer({ allowHalfOpen: true, noDelay: true }, (client) => {
    track(client);
    void settled.then(() => {
      if (iroh !== undefined && !iroh.works) void askOverIroh(iroh);
      const port = irohPort() ?? relayPort;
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

  /** Sends the host a request over iroh, unless one is out or iroh just failed. */
  const askOverIroh = (route: IrohRoute) => {
    const port = route.carrier?.port();
    if (port === undefined || route.resting) return route.asking;
    route.asking ??= askHost(port, authority, IROH_ASK_MS, wait).then((answer) => {
      delete route.asking;
      if (iroh !== route) return;
      route.works = answer !== undefined;
      if (!route.works) {
        route.resting = true;
        wait(IROH_RETRY_MS, () => {
          route.resting = false;
        });
      }
      publish();
    });
    return route.asking;
  };

  const follow = (hint: string | null) => {
    changes = changes.then(async () => {
      if (hint === (iroh?.relayUrl ?? null)) return;
      const previous = iroh;
      iroh = undefined;
      publish();
      await previous?.carrier?.close();
      if (hint === null || closed) return;
      const next: IrohRoute = { relayUrl: hint, via: undefined, works: false, resting: false };
      iroh = next;
      const carrier = await input
        .iroh(hint, authority, (via) => {
          if (iroh !== next) return;
          const dropped = next.via !== undefined && via === undefined;
          next.via = via;
          if (dropped) {
            // Whatever ended the connection may have ended iroh for this host, so it proves itself again.
            next.works = false;
            void askOverIroh(next);
          }
          publish();
        })
        .catch(() => undefined);
      if (carrier === undefined) {
        iroh = undefined;
        return;
      }
      next.carrier = carrier;
      void askOverIroh(next);
    });
    return changes;
  };
  const learn = () => {
    learning ??= (async () => {
      if (relayPort === undefined) return undefined;
      const hint = await askHost(relayPort, authority, RELAY_ASK_MS, wait);
      if (hint === undefined || closed) return undefined;
      input.remember(hint);
      await follow(hint);
      return hint;
    })().finally(() => {
      learning = undefined;
    });
    return learning;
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

  const untilIrohAnswers = () =>
    new Promise<void>((resolve) => {
      const asking = iroh?.asking;
      if (asking === undefined) return resolve();
      const cancel = wait(IROH_PATIENCE_MS, resolve);
      void asking.then(() => {
        cancel();
        resolve();
      });
    });

  settled = (async () => {
    if (input.remembered === null) return void learn();
    if (input.remembered === undefined) {
      if ((await learn()) === null) return;
    } else {
      await follow(input.remembered);
      void learn();
    }
    await untilIrohAnswers();
  })().catch(() => undefined);

  return {
    origin: `http://${authority}`,
    close: async () => {
      closed = true;
      server.close();
      for (const socket of sockets) socket.destroy();
      await Promise.all([relay.close(), follow(null)]);
    },
  };
}
