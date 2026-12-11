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
  const records = new Map<string, PkarrRecord>();
  const alarms = new Map<string, number>();
  const recordFor = (name: string) => {
    let record = records.get(name);
    if (record === undefined) {
      const values = new Map<string, unknown>();
      record = new PkarrRecord({
        storage: {
          get: async (key) => values.get(key),
          put: async (key, value) => void values.set(key, value),
          deleteAll: async () => values.clear(),
          setAlarm: async (time) => void alarms.set(name, time),
        },
      });
      records.set(name, record);
    }
    return record;
  };
  const env = {
    RECORDS: {
      idFromName: (name: string) => name,
      get: (name: unknown) => recordFor(name as string),
    },
    WRITES: { limit: async () => ({ success: limits.writes ?? true }) },
    READS: { limit: async () => ({ success: limits.reads ?? true }) },
  };
  const call = (method: string, name: string, body?: Uint8Array<ArrayBuffer>) =>
    pkarr.fetch(
      new Request(
        `https://pkarr.supaterm.com/pkarr/${name}`,
        body === undefined ? { method } : { method, body },
      ),
      env,
    );
  const read = async () => {
    const response = await call("GET", NAME);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : response.status;
  };
  return { call, read, alarms, expire: () => recordFor(NAME).alarm() };
}

describe("pkarr relay", () => {
  it("stores a record iroh signed and hands it back unchanged", async () => {
    const { call, read } = relay();
    expect(await read()).toBe(404);
    expect((await call("PUT", NAME, WAITING)).status).toBe(204);
    expect(await read()).toEqual(WAITING);
  });

  it("keeps the newer record when an older one arrives later", async () => {
    const { call, read } = relay();
    await call("PUT", NAME, USED);
    expect((await call("PUT", NAME, WAITING)).status).toBe(204);
    expect(await read()).toEqual(USED);
    await call("PUT", NAME, WAITING);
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

  it("refuses a payload larger than any record", async () => {
    const { call } = relay();
    expect((await call("PUT", NAME, new Uint8Array(1073))).status).toBe(413);
  });

  it("answers 429 to a client over its limit", async () => {
    expect((await relay({ writes: false }).call("PUT", NAME, WAITING)).status).toBe(429);
    expect((await relay({ reads: false }).call("GET", NAME)).status).toBe(429);
  });

  it("forgets a record an hour after its last write", async () => {
    using _now = vi.spyOn(Date, "now").mockReturnValue(0);
    const { call, read, alarms, expire } = relay();
    await call("PUT", NAME, WAITING);
    expect(alarms.get(NAME)).toBe(60 * 60 * 1000);
    await expire();
    expect(await read()).toBe(404);
  });
});
