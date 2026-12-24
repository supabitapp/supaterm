import type { IrohRoute } from "@supaterm/contracts/relay";
import { expect, it, vi } from "vite-plus/test";
import { createLoopbackRelayPool, type RelayDoorway, type RelayReport } from "./loopbackPool.ts";

const address = `https://${"a".repeat(32)}.${"b".repeat(32)}.relay.supaterm.alt`;
const otherAddress = `https://${"c".repeat(32)}.${"d".repeat(32)}.relay.supaterm.alt`;
const irohA: IrohRoute = { relayUrls: ["https://iroh-a.example/"] };
const irohB: IrohRoute = { relayUrls: ["https://iroh-a.example/", "https://iroh-b.example/"] };
const keyOf = (iroh: IrohRoute | undefined) => iroh?.relayUrls.length ?? 0;

it("isolates relay lists for one identity while sharing matching routes across tabs", async () => {
  const doorways: Array<{
    readonly route: () => IrohRoute | undefined;
    readonly close: ReturnType<typeof vi.fn<() => Promise<void>>>;
  }> = [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (_address, _report, route) => {
      const origin = `http://127.0.0.1:${40000 + doorways.length}`;
      const close = vi.fn(async () => {});
      doorways.push({ route, close });
      return { prepare: async () => origin, close };
    },
  });
  try {
    const a = await pool.acquire(address, "tab-a", undefined, { iroh: irohA });
    const moved = { ...irohA, homeRelayUrl: "https://iroh-a.example/" };
    expect(await pool.acquire(address + "/", "tab-b", undefined, { iroh: moved })).toBe(a);
    expect(doorways[0]!.route()).toEqual(moved);
    expect(await pool.acquire(address, "tab-b", undefined, { iroh: irohB })).not.toBe(a);
    expect(doorways).toHaveLength(2);
    await pool.release(address, "tab-b");
    expect(doorways[0]!.close).not.toHaveBeenCalled();
    expect(doorways[1]!.close).toHaveBeenCalledOnce();
    await pool.releaseOwner("tab-a");
    expect(doorways[0]!.close).toHaveBeenCalledOnce();
  } finally {
    await pool.dispose();
  }
});

it("releases an owner's relay variants without closing its other environments", async () => {
  const closed: string[] = [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (identity, _report, route) => {
      const name = identity + keyOf(route());
      return {
        prepare: async () => name,
        close: async () => {
          closed.push(name);
        },
      };
    },
  });
  try {
    await pool.acquire(address, "tab", undefined, { iroh: irohA });
    await pool.acquire(address, "tab", undefined, { iroh: irohB });
    await pool.acquire(otherAddress, "tab", undefined, { iroh: irohA });
    await pool.release(address, "tab");
    expect(closed).toEqual([`${address}1`, `${address}2`]);
    await pool.releaseOwner("tab");
    expect(closed).toEqual([`${address}1`, `${address}2`, `${otherAddress}1`]);
  } finally {
    await pool.dispose();
  }
});

it("closes a cancelled preparation without releasing another route's lease", async () => {
  const pending = Promise.withResolvers<RelayDoorway>();
  const opened = Promise.withResolvers<void>();
  const closeA = vi.fn(async () => {});
  const closeB = vi.fn(async () => {});
  const doorwayA = { prepare: async () => "http://127.0.0.1:40000", close: closeA };
  const pool = createLoopbackRelayPool({
    limit: 2,
    open: async (_address, _report, route) => {
      if (keyOf(route()) === 1) {
        opened.resolve();
        return pending.promise;
      }
      return { prepare: async () => "http://127.0.0.1:40001", close: closeB };
    },
  });
  const abort = new AbortController();
  try {
    const preparing = pool.acquire(address, "tab-a", abort.signal, { iroh: irohA });
    const rejected = expect(preparing).rejects.toThrow();
    await opened.promise;
    const originB = await pool.acquire(address, "tab-b", undefined, { iroh: irohB });
    await expect(pool.acquire(otherAddress, "tab-c")).rejects.toThrow(
      "Too many relay environments",
    );
    abort.abort();
    pending.resolve(doorwayA);
    await rejected;
    expect(await pool.acquire(address, "tab-b", undefined, { iroh: irohB })).toBe(originB);
    expect(closeB).not.toHaveBeenCalled();
  } finally {
    pending.resolve(doorwayA);
    await pool.dispose();
  }
  expect(closeA).toHaveBeenCalledOnce();
  expect(closeB).toHaveBeenCalledOnce();
});

it("reports only the path of the acquired doorway, including changes of direct IP", async () => {
  const reports = new Map<number, RelayReport>();
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (_identity, report, route) => {
      reports.set(keyOf(route()), report);
      return { prepare: async () => "http://127.0.0.1:40000", close: async () => {} };
    },
  });
  const first = vi.fn();
  const second = vi.fn();
  try {
    await pool.acquire(address, "desktop", undefined, { iroh: irohA, onVia: first });
    reports.get(1)!({ via: "direct", peerIp: "192.168.1.8" });
    await pool.acquire(address, "desktop", undefined, { iroh: irohB, onVia: second });
    const report = reports.get(2)!;
    report({ via: "direct", peerIp: "100.88.14.7" });
    report({ via: "direct", peerIp: "100.88.14.7" });
    report({ via: "direct", peerIp: "192.168.1.9" });
    report({ via: "relay" });
    await pool.release(address, "desktop");
    report({ via: "direct" });
    expect(first.mock.calls).toEqual([[undefined], [{ via: "direct", peerIp: "192.168.1.8" }]]);
    expect(second.mock.calls).toEqual([
      [undefined],
      [{ via: "direct", peerIp: "100.88.14.7" }],
      [{ via: "direct", peerIp: "192.168.1.9" }],
      [{ via: "relay" }],
    ]);
  } finally {
    await pool.dispose();
  }
});

/** A pool whose doorways open and close only when the test says so. */
function gatedPool() {
  const doorways: Array<{
    readonly opened: PromiseWithResolvers<void>;
    readonly closing: PromiseWithResolvers<void>;
    readonly closed: PromiseWithResolvers<void>;
  }> = [];
  let entered = Promise.withResolvers<void>();
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async () => {
      const gates = {
        opened: Promise.withResolvers<void>(),
        closing: Promise.withResolvers<void>(),
        closed: Promise.withResolvers<void>(),
      };
      const origin = `http://127.0.0.1:${40000 + doorways.push(gates)}`;
      entered.resolve();
      entered = Promise.withResolvers();
      await gates.opened.promise;
      return {
        prepare: async () => origin,
        close: async () => {
          gates.closing.resolve();
          await gates.closed.promise;
        },
      };
    },
  });
  return { pool, doorways, entered: () => entered.promise };
}

it("rejects a preparation its owner released and closes the late doorway", async () => {
  const { pool, doorways, entered } = gatedPool();
  const entering = entered();
  const old = expect(pool.acquire(address, "tab-a")).rejects.toThrow("closed");
  await entering;
  const releasing = pool.release(address, "tab-a");
  doorways[0]!.opened.resolve();
  await old;
  await doorways[0]!.closing.promise;
  doorways[0]!.closed.resolve();
  await releasing;
  await pool.dispose();
});

it("never lets a released preparation borrow its owner's later lease", async () => {
  const { pool, doorways, entered } = gatedPool();
  const entering = entered();
  const old = expect(pool.acquire(address, "tab-a")).rejects.toThrow("closed");
  await entering;
  const other = pool.acquire(address, "tab-b");
  await pool.release(address, "tab-a");
  const fresh = pool.acquire(address, "tab-a");
  doorways[0]!.opened.resolve();
  await old;
  expect(await other).toBe(await fresh);
  expect(doorways).toHaveLength(1);
  doorways[0]!.closed.resolve();
  await pool.dispose();
});

it.each(["released", "aborted"])(
  "never opens a replacement for an owner %s while the last doorway closes",
  async (ended) => {
    const { pool, doorways, entered } = gatedPool();
    const entering = entered();
    const first = pool.acquire(address, "tab-a");
    await entering;
    doorways[0]!.opened.resolve();
    await first;
    const releasing = pool.release(address, "tab-a");
    await doorways[0]!.closing.promise;
    const abort = new AbortController();
    const waiting = expect(pool.acquire(address, "tab-b", abort.signal)).rejects.toThrow();
    const ending = ended === "aborted" ? abort.abort() : pool.release(address, "tab-b");
    doorways[0]!.closed.resolve();
    await releasing;
    await ending;
    await waiting;
    expect(doorways).toHaveLength(1);
    await pool.dispose();
  },
);

it("disposal closes a pending doorway and refuses later ones", async () => {
  const { pool, doorways, entered } = gatedPool();
  const entering = entered();
  const pending = expect(pool.acquire(address, "tab-a")).rejects.toThrow("closed");
  await entering;
  const disposed = pool.dispose();
  await expect(pool.acquire(address, "tab-b")).rejects.toThrow("Relay gateway is closed");
  doorways[0]!.opened.resolve();
  doorways[0]!.closed.resolve();
  await pending;
  await disposed;
  await doorways[0]!.closing.promise;
});
