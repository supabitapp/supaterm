// @effect-diagnostics nodeBuiltinImport:off - stands in for the two carriers with real loopback listeners.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
import { expect, it } from "vite-plus/test";

import { type IrohHint, openDualRelay } from "./DualRelay.ts";

const IROH_RELAY = "https://iroh.example";

/** A listener that names itself to every request, and answers the descriptor as `describe` says. */
async function listen(name: string, describe?: () => object | "silent") {
  const hosts: Array<string | undefined> = [];
  const server = NodeHttp.createServer((request, response) => {
    hosts.push(request.headers.host);
    if (request.url !== "/.well-known/supaterm/environment") return void response.end(name);
    const descriptor = describe?.() ?? {};
    if (descriptor !== "silent") response.end(JSON.stringify(descriptor));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    hosts,
    port: (server.address() as NodeNet.AddressInfo).port,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Which carrier answers a new connection to `origin`. */
const reach = (origin: string) =>
  new Promise<string>((resolve) => {
    NodeHttp.get(`${origin}/who`, { agent: false }, (response) => {
      let body = "";
      response.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      response.on("end", () => resolve(body));
    }).on("error", () => resolve("refused"));
  });

async function open(options: {
  readonly remembered: IrohHint;
  readonly advertised?: () => object | "silent";
  readonly irohOff?: boolean;
}) {
  const stack = new AsyncDisposableStack();
  const relay = stack.use(await listen("relay", options.advertised));
  const iroh = stack.use(await listen("iroh"));
  const timers = new Set<() => void>();
  const timing: Array<() => void> = [];
  const dialed: Array<{ relayUrl: string; authority: string; closed: boolean }> = [];
  const dialing: Array<() => void> = [];
  const remembered: Array<string | null> = [];
  const reported: Array<TunnelVia | undefined> = [];
  let connect: (via: TunnelVia | undefined) => void = () => undefined;
  let connectRelay: (via: TunnelVia | undefined) => void = () => undefined;
  const carried: Array<"iroh" | "relay"> = [];
  const dual = await openDualRelay({
    relay: async (_authority, report) => {
      connectRelay = report;
      return { origin: `http://127.0.0.1:${relay.port}`, close: async () => {} };
    },
    iroh: async (relayUrl, authority, report) => {
      if (options.irohOff) throw new Error("iroh is off");
      const dial = { relayUrl, authority, closed: false };
      dialed.push(dial);
      connect = report;
      dialing.shift()?.();
      return {
        port: () => iroh.port,
        close: async () => {
          dial.closed = true;
        },
      };
    },
    remembered: options.remembered,
    remember: (hint) => remembered.push(hint),
    report: (via) => reported.push(via),
    onCarrier: (carrier) => carried.push(carrier),
    after: (_milliseconds, callback) => {
      timers.add(callback);
      timing.shift()?.();
      return () => timers.delete(callback);
    },
  });
  stack.defer(() => dual.close());
  return {
    origin: dual.origin,
    authority: new URL(dual.origin).host,
    relay,
    dialed,
    remembered,
    reported,
    carried,
    connect: (via: TunnelVia | undefined) => connect(via),
    connectRelay: (via: TunnelVia | undefined) => connectRelay(via),
    /** Resolves once iroh has been dialed `count` times. */
    dials: async (count: number) => {
      while (dialed.length < count) await new Promise<void>((resolve) => dialing.push(resolve));
      return dialed;
    },
    /** Fires the timer a wait is running on, once there is one. */
    runOutOfPatience: async () => {
      while (timers.size === 0) await new Promise<void>((resolve) => timing.push(resolve));
      for (const timer of timers) timer();
    },
    close: () => dual.close(),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it("asks a new host, then carries each connection over iroh while it is connected", async () => {
  await using dual = await open({
    remembered: undefined,
    advertised: () => ({ irohRelayUrl: IROH_RELAY }),
  });
  const first = reach(dual.origin);
  expect(await dual.dials(1)).toEqual([
    { relayUrl: IROH_RELAY, authority: dual.authority, closed: false },
  ]);
  dual.connect("direct");
  expect(await first).toBe("iroh");
  expect(dual.remembered).toEqual([IROH_RELAY]);
  expect(dual.relay.hosts).toEqual([dual.authority]);
  expect(dual.reported.at(-1)).toBe("direct");

  dual.connect(undefined);
  expect(await reach(dual.origin)).toBe("relay");
  dual.connect("relay");
  expect(await reach(dual.origin)).toBe("iroh");
  expect(dual.carried).toEqual(["iroh", "relay", "iroh"]);

  await dual.close();
  expect(dual.dialed[0]?.closed).toBe(true);
  expect(await reach(dual.origin)).toBe("refused");
});

it("reaches a host that is not on iroh over the relay, and asks again when it comes back", async () => {
  let advertised = {};
  await using dual = await open({ remembered: undefined, advertised: () => advertised });
  expect(await reach(dual.origin)).toBe("relay");
  expect(dual.dialed).toEqual([]);
  expect(dual.remembered).toEqual([null]);

  advertised = { irohRelayUrl: IROH_RELAY };
  dual.connectRelay("relay");
  await dual.dials(1);
  dual.connect("direct");
  expect(await reach(dual.origin)).toBe("iroh");
  expect(dual.remembered).toEqual([null, IROH_RELAY]);
});

it("stops holding connections for iroh once its patience runs out, and uses it when it arrives", async () => {
  await using dual = await open({
    remembered: undefined,
    advertised: () => ({ irohRelayUrl: IROH_RELAY }),
  });
  const first = reach(dual.origin);
  await dual.dials(1);
  await dual.runOutOfPatience();
  expect(await first).toBe("relay");
  dual.connect("relay");
  expect(await reach(dual.origin)).toBe("iroh");
});

it("dials what an earlier connection learned before the host answers again", async () => {
  await using dual = await open({ remembered: IROH_RELAY, advertised: () => "silent" });
  const first = reach(dual.origin);
  await dual.dials(1);
  dual.connect("direct");
  expect(await first).toBe("iroh");
});

it("follows a host that moved to another iroh relay", async () => {
  await using dual = await open({
    remembered: IROH_RELAY,
    advertised: () => ({ irohRelayUrl: "https://iroh.moved.example" }),
  });
  expect((await dual.dials(2)).map(({ relayUrl, closed }) => [relayUrl, closed])).toEqual([
    [IROH_RELAY, true],
    ["https://iroh.moved.example", false],
  ]);
  expect(dual.remembered).toEqual(["https://iroh.moved.example"]);
});

it("stays on the relay when iroh is off on this machine", async () => {
  await using dual = await open({
    remembered: undefined,
    advertised: () => ({ irohRelayUrl: IROH_RELAY }),
    irohOff: true,
  });
  expect(await reach(dual.origin)).toBe("relay");
});
