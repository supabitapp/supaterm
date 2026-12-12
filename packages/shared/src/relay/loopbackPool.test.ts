import type { IrohRoute } from "@supaterm/contracts";
import { expect, it, vi } from "vite-plus/test";
import {
  createLoopbackRelayPool,
  type LoopbackRelay,
  type RelayVia,
  type TransportChoice,
} from "./loopbackPool.ts";

const address = `https://${"a".repeat(32)}.${"b".repeat(32)}.relay.supaterm.alt`;
const otherAddress = `https://${"c".repeat(32)}.${"d".repeat(32)}.relay.supaterm.alt`;
const relayA = "wss://relay-a.example";
const relayB = "wss://relay-b.example";

it("isolates relay servers for one identity while sharing matching routes across tabs", async () => {
  const endpoints: Array<{ relayUrl: string; origin: string; close: ReturnType<typeof vi.fn> }> =
    [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (_address, relayUrl) => {
      const endpoint = {
        relayUrl,
        origin: `http://127.0.0.1:${40000 + endpoints.length}`,
        close: vi.fn(async () => {}),
      };
      endpoints.push(endpoint);
      return endpoint;
    },
  });
  try {
    const a = await pool.acquire(address, "tab-a", relayA);
    expect(await pool.acquire(address + "/", "tab-b", relayA)).toBe(a);
    const b = await pool.acquire(address, "tab-b", relayB);
    expect(b).not.toBe(a);
    expect(endpoints.map((endpoint) => endpoint.relayUrl)).toEqual([relayA, relayB]);
    await pool.release(address, "tab-b");
    expect(endpoints[0]!.close).not.toHaveBeenCalled();
    expect(endpoints[1]!.close).toHaveBeenCalledOnce();
    expect(await pool.acquire(address, "tab-a", relayA)).toBe(a);
    await pool.releaseOwner("tab-a");
    expect(endpoints[0]!.close).toHaveBeenCalledOnce();
  } finally {
    await pool.dispose();
  }
});

it("releases an owner's relay variants without closing its other environments", async () => {
  const closed: string[] = [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (identity, relayUrl) => ({
      origin: identity + relayUrl,
      close: async () => {
        closed.push(identity + relayUrl);
      },
    }),
  });
  try {
    await pool.acquire(address, "tab", relayA);
    await pool.acquire(address, "tab", relayB);
    await pool.acquire(otherAddress, "tab", relayA);
    await pool.release(address, "tab");
    expect(closed).toEqual([address + relayA, address + relayB]);
    await pool.releaseOwner("tab");
    expect(closed).toEqual([address + relayA, address + relayB, otherAddress + relayA]);
  } finally {
    await pool.dispose();
  }
});

it("closes a cancelled preparation without releasing another relay's lease", async () => {
  const pending = Promise.withResolvers<LoopbackRelay>();
  const opened = Promise.withResolvers<void>();
  const closeA = vi.fn(async () => {});
  const closeB = vi.fn(async () => {});
  const pool = createLoopbackRelayPool({
    limit: 2,
    open: async (_address, relayUrl) => {
      if (relayUrl === relayA) {
        opened.resolve();
        return pending.promise;
      }
      return { origin: "http://127.0.0.1:40001", close: closeB };
    },
  });
  const abort = new AbortController();
  try {
    const preparing = pool.acquire(address, "tab-a", relayA, undefined, abort.signal);
    const rejected = expect(preparing).rejects.toThrow();
    await opened.promise;
    const originB = await pool.acquire(address, "tab-b", relayB);
    await expect(pool.acquire(otherAddress, "tab-c", relayA)).rejects.toThrow(
      "Too many relay environments",
    );
    abort.abort();
    pending.resolve({ origin: "http://127.0.0.1:40000", close: closeA });
    await rejected;
    expect(await pool.acquire(address, "tab-b", relayB)).toBe(originB);
    expect(closeB).not.toHaveBeenCalled();
  } finally {
    pending.resolve({ origin: "http://127.0.0.1:40000", close: closeA });
    await pool.dispose();
  }
  expect(closeA).toHaveBeenCalledOnce();
  expect(closeB).toHaveBeenCalledOnce();
});

it("updates direct candidates for the next dial without reopening the endpoint", async () => {
  const direct: Array<() => ReadonlyArray<string>> = [];
  const close = vi.fn(async () => {});
  const pool = createLoopbackRelayPool({
    limit: 2,
    open: async (_address, _relayUrl, directUrls) => {
      direct.push(directUrls);
      return { origin: "http://127.0.0.1:40000", close };
    },
  });
  try {
    expect(await pool.acquire(address, "desktop", relayA, ["ws://10.0.0.2:3773"])).toBe(
      "http://127.0.0.1:40000",
    );
    expect(await pool.acquire(address, "desktop", relayA, ["ws://192.168.1.20:3773"])).toBe(
      "http://127.0.0.1:40000",
    );
    expect(await pool.acquire(address, "desktop", relayA)).toBe("http://127.0.0.1:40000");
    expect(direct).toHaveLength(1);
    expect(direct[0]!()).toEqual(["ws://192.168.1.20:3773"]);
    expect(close).not.toHaveBeenCalled();
    await pool.release(address, "desktop");
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await pool.dispose();
  }
});

it("publishes each address's transport until its endpoint closes", async () => {
  const reports = new Map<string, (via: RelayVia | undefined) => void>();
  const published: Array<[string, RelayVia | undefined]> = [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (identity, _relayUrl, _directUrls, report) => {
      reports.set(identity, report);
      return { origin: "http://127.0.0.1:40000", close: async () => {} };
    },
    onVia: (identity, path) => published.push([identity, path?.via]),
  });
  try {
    await pool.acquire(address, "desktop", relayA);
    await pool.acquire(otherAddress, "desktop", relayA);
    const report = reports.get(address)!;
    report("direct");
    const seen: Array<RelayVia | undefined> = [];
    await pool.acquire(address, "browser", relayA, undefined, undefined, {
      onVia: (via) => seen.push(via),
    });
    report("direct");
    reports.get(otherAddress)!("relay");
    expect(pool.path(address + "/")?.via).toBe("direct");
    report(undefined);
    report("relay");
    await pool.release(address, "browser");
    await pool.release(address, "desktop");
    report("direct");
    expect(seen).toEqual(["direct", undefined, "relay"]);
    expect(published).toEqual([
      [address, "direct"],
      [otherAddress, "relay"],
      [address, undefined],
      [address, "relay"],
      [address, undefined],
    ]);
    expect(pool.path(address)).toBeUndefined();
    expect(pool.path(otherAddress)?.via).toBe("relay");
  } finally {
    await pool.dispose();
  }
  expect(published.at(-1)).toEqual([otherAddress, undefined]);
});

it("keeps one doorway per relay list for the new transport, which chooses again only when asked", async () => {
  const irohA = ["https://iroh-a.example/"] as const;
  const irohB = ["https://iroh-a.example/", "https://iroh-b.example/"] as const;
  const doorways: Array<{
    relayUrls: ReadonlyArray<string> | undefined;
    addrs: () => unknown;
    refreshed: number;
    upgraded: number;
  }> = [];
  const pool = createLoopbackRelayPool({
    limit: 4,
    open: async (_address, _relayUrl, _directUrls, _report, iroh) => {
      const doorway = {
        relayUrls: iroh()?.relayUrls,
        addrs: () => iroh()?.directAddrs,
        refreshed: 0,
        upgraded: 0,
      };
      const index = doorways.push(doorway);
      return {
        get origin() {
          return `http://127.0.0.1:${40000 + index}/${doorway.refreshed}`;
        },
        ...(doorway.relayUrls === undefined
          ? {}
          : {
              refresh: async () => {
                doorway.refreshed++;
              },
              upgrade: async () => {
                doorway.upgraded++;
              },
            }),
        close: async () => {},
      };
    },
  });
  const acquire = (iroh?: IrohRoute, choosing?: TransportChoice) =>
    pool.acquire(address, "tab", relayA, undefined, undefined, { iroh, choosing });
  try {
    const legacy = await acquire();
    const marked = await acquire({ relayUrls: irohA });
    expect(marked).not.toBe(legacy);
    const moved = { relayUrls: irohA, directAddrs: ["10.0.0.2:3773"] };
    expect(await acquire(moved)).toBe(marked);
    expect(await acquire({ relayUrls: irohB })).not.toBe(marked);
    expect(await acquire(undefined, "connecting")).toBe(legacy);
    expect(await acquire(undefined, "upgrading")).toBe(legacy);
    expect(await acquire(moved, "connecting")).toBe("http://127.0.0.1:40002/1");
    expect(await acquire(moved, "upgrading")).toBe("http://127.0.0.1:40002/1");
    expect(
      doorways.map(({ relayUrls, addrs, refreshed, upgraded }) => [
        relayUrls,
        addrs(),
        refreshed,
        upgraded,
      ]),
    ).toEqual([
      [undefined, undefined, 0, 0],
      [irohA, moved.directAddrs, 1, 1],
      [irohB, undefined, 0, 0],
    ]);
  } finally {
    await pool.dispose();
  }
});
