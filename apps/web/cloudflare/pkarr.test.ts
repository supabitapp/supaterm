import { describe, expect, it, vi } from "vite-plus/test";

import pkarr, { PkarrRecord } from "./pkarr";

const hex = (value: string) => Uint8Array.from(value.match(/../g)!, (byte) => parseInt(byte, 16));

// Signed by native/iroh's pairing rendezvous: "waiting" first, then "used", for one name.
const NAME = "tgu78npichtfo3hictnntf98dgha8m5ry8rrecc4jyogu3sq4mgo";
const WAITING = hex(
  "56d11425c821e267c8a6b777340b6bed1bdd6213833e55032249878aff80f006bf5bbad64b3eb7d9" +
    "e257f7701d8b2d17b182433924a11bd7539d51dcc52ee6000006625bef6755920000800000000002" +
    "00000000055f69726f683474677537386e7069636874666f33686963746e6e746639386467686138" +
    "6d357279387272656363346a796f6775337371346d676f00001000010000001e00212072656c6179" +
    "3d68747470733a2f2f69726f682e737570617465726d2e636f6d2fc00c001000010000001e005958" +
    "757365722d646174613d737570617465726d2d706169723a65613461366336336532396335323061" +
    "62656635353037623133326563356639393534373736616562656265376239323432316565613639" +
    "3134343664323263",
);
const USED = hex(
  "ad85f199b90dadfded2abdf577e4378e514e1900e729835bb97405d30f1cf8b9c28444a6e104a0da" +
    "6085aaa83709041657e829b0bf7ff9c7854b6f2b3a4ac5020006625bef6774670000800000000001" +
    "00000000055f69726f683474677537386e7069636874666f33686963746e6e746639386467686138" +
    "6d357279387272656363346a796f6775337371346d676f00001000010000001e001d1c757365722d" +
    "646174613d737570617465726d2d706169723a75736564",
);

function relay(limits: { readonly writes?: boolean; readonly reads?: boolean } = {}) {
  const values = new Map<string, Uint8Array<ArrayBuffer>>();
  let alarm: number | undefined;
  const limited: Array<string> = [];
  const limiter = (allowed: boolean | undefined) => ({
    limit: async ({ key }: { key: string }) => {
      limited.push(key);
      return { success: allowed ?? true };
    },
  });
  const watcher = {
    send: vi.fn(),
    close: vi.fn(),
    readyState: WebSocket.OPEN,
    serializeAttachment: () => {},
    deserializeAttachment: () => null,
  };
  const publisher = {
    ...watcher,
    send: vi.fn(),
    close: vi.fn(),
    deserializeAttachment: () => ({ name: NAME, client: "203.0.113.7" }),
  };
  const record = new PkarrRecord(
    {
      getWebSockets: (tag) => (tag === "watch" ? [watcher] : []),
      acceptWebSocket: () => {},
      storage: {
        get: async (key) => values.get(key),
        put: async (key, value) => void values.set(key, value),
        deleteAll: async () => values.clear(),
        setAlarm: async (time) => void (alarm = time),
      },
    },
    { WRITES: limiter(limits.writes) },
  );
  const env = {
    RECORDS: { getByName: () => record },
    WRITES: limiter(limits.writes),
    READS: limiter(limits.reads),
  };
  const call = (
    method: string,
    name: string,
    body?: Uint8Array<ArrayBuffer>,
    length: number | null = body?.length ?? null,
  ) =>
    pkarr.fetch(
      new Request(`https://pkarr.supaterm.com/pkarr/${name}`, {
        method,
        headers: {
          "cf-connecting-ip": "203.0.113.7",
          ...(length === null ? {} : { "content-length": String(length) }),
        },
        ...(body === undefined ? {} : { body }),
      }),
      env,
    );
  const read = async () => {
    const response = await call("GET", NAME);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : response.status;
  };
  return {
    call,
    read,
    limited,
    record,
    publisher,
    watcher,
    alarm: () => alarm,
    expire: () => record.alarm(),
  };
}

describe("pkarr relay", () => {
  it("shares one record across transports and acknowledges retries without notifying twice", async () => {
    const { call, read, record, publisher, watcher, expire } = relay();
    await call("PUT", NAME, WAITING);
    await record.webSocketMessage(publisher, USED.buffer);
    await record.webSocketMessage(publisher, USED.buffer);
    await record.webSocketMessage(publisher, WAITING.buffer);
    expect(publisher.send.mock.calls).toEqual([["stored"], ["stored"], ["stale"]]);
    expect(await read()).toEqual(USED);
    await expire();
    expect(watcher.send.mock.calls).toEqual([[WAITING], [USED], ["missing"]]);
  });

  it("refuses writes from watchers, forged packets, and rate-limited publishers", async () => {
    const { record, publisher, watcher, read } = relay();
    await record.webSocketMessage(watcher, WAITING.buffer);
    expect(watcher.close).toHaveBeenCalledWith(1008, "invalid publish");
    const tampered = WAITING.slice();
    tampered[0]! ^= 1;
    await record.webSocketMessage(publisher, tampered.buffer);
    expect(publisher.close).toHaveBeenCalledWith(1008, "invalid signature");
    expect(await read()).toBe(404);
    const refused = relay({ writes: false });
    await refused.record.webSocketMessage(refused.publisher, WAITING.buffer);
    expect(refused.publisher.close).toHaveBeenCalledWith(1008, "rate limited");
    expect(refused.limited).toEqual(["203.0.113.7"]);
  });

  it("stores a record iroh signed and hands it back unchanged", async () => {
    const { call, read } = relay();
    expect(await read()).toBe(404);
    expect((await call("PUT", NAME, WAITING)).status).toBe(204);
    expect(await read()).toEqual(WAITING);
    // Pages on other origins read it too.
    const found = await call("GET", NAME);
    expect(found.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("replaces a record with a newer one and keeps it when an older one arrives later", async () => {
    const { call, read } = relay();
    await call("PUT", NAME, WAITING);
    expect((await call("PUT", NAME, USED)).status).toBe(204);
    expect(await read()).toEqual(USED);
    expect((await call("PUT", NAME, WAITING)).status).toBe(204);
    expect(await read()).toEqual(USED);
  });

  it("refuses a record not signed by the key it is filed under", async () => {
    const { call, read } = relay();
    const tampered = WAITING.slice();
    tampered[tampered.length - 1]! ^= 1;
    const otherName = `y${NAME.slice(1)}`;
    expect((await call("PUT", NAME, tampered)).status).toBe(400);
    expect((await call("PUT", otherName, WAITING)).status).toBe(400);
    expect((await call("PUT", NAME, WAITING.subarray(0, 71))).status).toBe(400);
    expect(await read()).toBe(404);
  });

  it.each([
    ["a name that is not a key", "not-a-key", 400],
    ["a key whose spare bits are set", `${NAME.slice(0, 51)}e`, 400],
    ["another path", "", 404],
  ])("answers %s with %i", async (_case, name, status) => {
    expect((await relay().call("GET", name)).status).toBe(status);
  });

  it("reads no body larger than any record, or of unknown length", async () => {
    const { call } = relay();
    expect((await call("PUT", NAME, new Uint8Array(1073))).status).toBe(413);
    expect((await call("PUT", NAME, WAITING, 100_000_000)).status).toBe(413);
    expect((await call("PUT", NAME, WAITING, null)).status).toBe(411);
  });

  it("limits each client by its address", async () => {
    const writer = relay({ writes: false });
    expect((await writer.call("PUT", NAME, WAITING)).status).toBe(429);
    const reader = relay({ reads: false });
    expect((await reader.call("GET", NAME)).status).toBe(429);
    expect([...writer.limited, ...reader.limited]).toEqual(["203.0.113.7", "203.0.113.7"]);
  });

  it("forgets a record an hour after its last write", async () => {
    using now = vi.spyOn(Date, "now").mockReturnValue(0);
    const { call, read, alarm, expire } = relay();
    await call("PUT", NAME, WAITING);
    now.mockReturnValue(5_000);
    await call("PUT", NAME, USED);
    expect(alarm()).toBe(5_000 + 60 * 60 * 1000);
    await expire();
    expect(await read()).toBe(404);
  });
});
