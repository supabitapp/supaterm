// @effect-diagnostics nodeBuiltinImport:off - stands in for the two carriers with real loopback listeners.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import type { TunnelVia } from "@supaterm/shared/relay/tunnel";
import { expect, it } from "vite-plus/test";

import { IROH_PATIENCE_MS, IROH_RETRY_MS, type IrohHint, openDualRelay } from "./DualRelay.ts";

const IROH_RELAY = "https://iroh.example";

type Answer = object | "silent" | "offline";

/** A listener that names itself to every request, and answers the descriptor as `describe` says. */
async function listen(name: string, describe: () => Answer) {
  const hosts: Array<string | undefined> = [];
  const server = NodeHttp.createServer((request, response) => {
    if (request.url !== "/.well-known/supaterm/environment") return void response.end(name);
    hosts.push(request.headers.host);
    const answer = describe();
    if (answer === "silent") return;
    if (answer === "offline") response.statusCode = 503;
    response.end(JSON.stringify(answer));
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

/** A list whose reader can wait for it to reach a length. */
function awaited<Item>() {
  const items: Array<Item> = [];
  const waiting: Array<() => void> = [];
  return {
    items,
    push: (item: Item) => {
      items.push(item);
      for (const wake of waiting.splice(0)) wake();
    },
    reach: async (count: number) => {
      while (items.length < count) await new Promise<void>((resolve) => waiting.push(resolve));
      return items;
    },
  };
}

async function open(options: {
  readonly remembered: IrohHint;
  /** What the host says of itself when asked over the relay. */
  readonly advertised?: () => Answer;
  /** How the host answers when asked over iroh. */
  readonly overIroh?: () => Answer;
  readonly irohOff?: boolean;
}) {
  const stack = new AsyncDisposableStack();
  const relay = stack.use(await listen("relay", options.advertised ?? (() => ({}))));
  const iroh = stack.use(await listen("iroh", options.overIroh ?? (() => ({}))));
  const timers = awaited<{ readonly milliseconds: number; readonly fire: () => void }>();
  const dialed = awaited<{ relayUrl: string; authority: string; closed: boolean }>();
  const carried = awaited<"iroh" | "relay">();
  const remembered: Array<string | null> = [];
  let reportIroh: (via: TunnelVia | undefined) => void = () => undefined;
  let reportRelay: (via: TunnelVia | undefined) => void = () => undefined;
  const dual = await openDualRelay({
    relay: async (_authority, report) => {
      reportRelay = report;
      return { origin: `http://127.0.0.1:${relay.port}`, close: async () => {} };
    },
    iroh: async (relayUrl, authority, report) => {
      if (options.irohOff) throw new Error("iroh is off");
      const dial = { relayUrl, authority, closed: false };
      reportIroh = report;
      dialed.push(dial);
      return {
        port: () => iroh.port,
        close: async () => {
          dial.closed = true;
        },
      };
    },
    remembered: options.remembered,
    remember: (hint) => remembered.push(hint),
    report: () => undefined,
    onCarrier: carried.push,
    after: (milliseconds, fire) => {
      timers.push({ milliseconds, fire });
      return () => undefined;
    },
  });
  stack.defer(() => dual.close());
  return {
    origin: dual.origin,
    authority: new URL(dual.origin).host,
    relay,
    iroh,
    dialed,
    carried,
    remembered,
    reportIroh: (via: TunnelVia | undefined) => reportIroh(via),
    reportRelay: (via: TunnelVia | undefined) => reportRelay(via),
    /** Lets the next wait of this length run out, once it has started. */
    expire: async (milliseconds: number) => {
      for (let seen = 0; ; seen += 1) {
        const timer = (await timers.reach(seen + 1))[seen]!;
        if (timer.milliseconds !== milliseconds) continue;
        timers.items.splice(0, seen + 1);
        return timer.fire();
      }
    },
    close: () => dual.close(),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it("carries connections over iroh once the host answers there, and over the relay when it stops", async () => {
  let overIroh: Answer = {};
  await using dual = await open({
    remembered: undefined,
    advertised: () => ({ irohRelayUrl: IROH_RELAY }),
    overIroh: () => overIroh,
  });
  expect(await reach(dual.origin)).toBe("iroh");
  expect(dual.dialed.items).toEqual([
    { relayUrl: IROH_RELAY, authority: dual.authority, closed: false },
  ]);
  expect(dual.remembered).toEqual([IROH_RELAY]);
  expect([dual.relay.hosts, dual.iroh.hosts]).toEqual([[dual.authority], [dual.authority]]);

  overIroh = "offline";
  dual.reportIroh("direct");
  dual.reportIroh(undefined);
  expect(await reach(dual.origin)).toBe("relay");

  overIroh = {};
  await dual.expire(IROH_RETRY_MS);
  expect(await reach(dual.origin)).toBe("relay");
  expect(await dual.carried.reach(3)).toEqual(["iroh", "relay", "iroh"]);
  expect(await reach(dual.origin)).toBe("iroh");

  await dual.close();
  expect(dual.dialed.items[0]?.closed).toBe(true);
  expect(await reach(dual.origin)).toBe("refused");
});

it("reaches a host that is not on iroh over the relay, and asks again when it comes back", async () => {
  let advertised = {};
  await using dual = await open({ remembered: undefined, advertised: () => advertised });
  expect(await reach(dual.origin)).toBe("relay");
  expect(dual.dialed.items).toEqual([]);
  expect(dual.remembered).toEqual([null]);

  advertised = { irohRelayUrl: IROH_RELAY };
  dual.reportRelay("relay");
  await dual.carried.reach(1);
  expect(await reach(dual.origin)).toBe("iroh");
  expect(dual.remembered).toEqual([null, IROH_RELAY]);
});

it("stops holding connections for a host that is slow to answer over iroh", async () => {
  await using dual = await open({
    remembered: undefined,
    advertised: () => ({ irohRelayUrl: IROH_RELAY }),
    overIroh: () => "silent",
  });
  const first = reach(dual.origin);
  await dual.expire(IROH_PATIENCE_MS);
  expect(await first).toBe("relay");
});

it("dials what an earlier connection learned before the host answers again", async () => {
  await using dual = await open({ remembered: IROH_RELAY, advertised: () => "silent" });
  expect(await reach(dual.origin)).toBe("iroh");
});

it("follows a host that moved to another iroh relay", async () => {
  await using dual = await open({
    remembered: IROH_RELAY,
    advertised: () => ({ irohRelayUrl: "https://iroh.moved.example" }),
  });
  expect((await dual.dialed.reach(2)).map(({ relayUrl, closed }) => [relayUrl, closed])).toEqual([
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
