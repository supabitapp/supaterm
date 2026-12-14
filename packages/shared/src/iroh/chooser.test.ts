import { describe, expect, it } from "vite-plus/test";
import { advertisedIrohRoute, openPreferringIroh, openUpgradingToIroh } from "./chooser.ts";

const relay = (origin: string, closed: Array<string>) => ({
  origin,
  close: async () => {
    closed.push(origin);
  },
});

describe("openPreferringIroh", () => {
  it.each([
    {
      name: "uses the new transport when the host answers on it",
      answers: true,
      expected: { origin: "iroh", opened: ["iroh"], closed: [] },
    },
    {
      name: "falls back and closes the new doorway when the host does not answer",
      answers: false,
      expected: { origin: "legacy", opened: ["iroh", "legacy"], closed: ["iroh"] },
    },
  ] as const)("$name", async ({ answers, expected }) => {
    const opened: Array<string> = [];
    const closed: Array<string> = [];
    const result = await openPreferringIroh({
      iroh: async () => {
        opened.push("iroh");
        return relay("iroh", closed);
      },
      legacy: async () => {
        opened.push("legacy");
        return relay("legacy", closed);
      },
      answers: async () => answers,
    });
    expect({ origin: result.origin, opened, closed }).toEqual(expected);
  });

  it("falls back when the new doorway cannot open or its check throws", async () => {
    const closed: Array<string> = [];
    const failedOpen = await openPreferringIroh({
      iroh: async () => {
        throw new Error("no helper");
      },
      legacy: async () => relay("legacy", closed),
      answers: async () => true,
    });
    const failedCheck = await openPreferringIroh({
      iroh: async () => relay("iroh", closed),
      legacy: async () => relay("legacy", closed),
      answers: async () => {
        throw new Error("timed out");
      },
    });
    expect([failedOpen.origin, failedCheck.origin, closed]).toEqual(["legacy", "legacy", ["iroh"]]);
  });
});

describe("openUpgradingToIroh", () => {
  const route = { relayUrls: ["https://iroh.example/"] as const };
  it.each([
    {
      name: "hands a host that advertises the new transport to the preferred doorway",
      advertised: async () => route,
      expected: { origin: "preferred", closed: ["legacy"] },
    },
    {
      name: "keeps the legacy doorway when the host does not advertise the new transport",
      advertised: async () => undefined,
      expected: { origin: "legacy", closed: [] },
    },
    {
      name: "keeps the legacy doorway when asking the host fails",
      advertised: async () => {
        throw new Error("timed out");
      },
      expected: { origin: "legacy", closed: [] },
    },
  ])("$name", async ({ advertised, expected }) => {
    const closed: Array<string> = [];
    const result = await openUpgradingToIroh({
      legacy: async () => relay("legacy", closed),
      advertised,
      preferred: async () => relay("preferred", closed),
    });
    expect({ origin: result.origin, closed }).toEqual(expected);
  });

  it("asks again before later connections, once for those that start together", async () => {
    const closed: Array<string> = [];
    const refreshed: Array<string> = [];
    let advertises = false;
    let preferredAlive = true;
    let opened = 0;
    let legacyPath!: (via: "direct" | "relay") => void;
    const paths: Array<string | undefined> = [];
    const doorway = await openUpgradingToIroh({
      report: (path) => paths.push(path?.via),
      legacy: async (report) => {
        legacyPath = report;
        return relay("legacy", closed);
      },
      advertised: async () => (advertises ? route : undefined),
      preferred: async (_, report) => {
        opened += 1;
        if (opened === 1) {
          report(undefined);
          throw new Error("replacement failed");
        }
        report({ via: "iroh-direct" });
        return {
          ...relay("preferred", closed),
          alive: () => preferredAlive,
          refresh: async () => {
            refreshed.push("preferred");
          },
        };
      },
    });
    await doorway.refresh?.();
    expect(doorway.origin).toBe("legacy");
    advertises = true;
    await doorway.refresh?.();
    legacyPath("direct");
    expect(paths).toEqual(["direct"]);
    await Promise.all([doorway.refresh?.(), doorway.refresh?.()]);
    expect({ origin: doorway.origin, opened, closed }).toEqual({
      origin: "preferred",
      opened: 2,
      closed: ["legacy"],
    });
    legacyPath("relay");
    expect(paths).toEqual(["direct", "iroh-direct"]);
    await doorway.refresh?.();
    expect(refreshed).toEqual(["preferred"]);
    expect(doorway.alive?.()).toBe(true);
    preferredAlive = false;
    expect(doorway.alive?.()).toBe(false);
    await doorway.close();
    expect(closed).toEqual(["legacy", "preferred"]);
  });
});

describe("advertisedIrohRoute", () => {
  const descriptor = {
    environmentId: "environment-1",
    label: "Desk",
    platform: { os: "darwin", arch: "arm64" },
    serverVersion: "1.0.0",
    orchestrationProtocolVersion: 1,
    capabilities: {},
  };
  it.each([
    {
      host: "names relays for the new transport",
      reply: Response.json({
        ...descriptor,
        irohRelayUrls: ["https://iroh.example/", "https://other.example/"],
      }),
      expected: { relayUrls: ["https://iroh.example/", "https://other.example/"] },
    },
    { host: "names none", reply: Response.json(descriptor), expected: undefined },
    {
      host: "names one that is not a relay URL",
      reply: Response.json({ ...descriptor, irohRelayUrls: ["wss://iroh.example"] }),
      expected: undefined,
    },
    {
      host: "answers with something else",
      reply: Response.json({ irohRelayUrls: ["https://iroh.example/"] }),
      expected: undefined,
    },
    {
      host: "refuses",
      reply: Response.json(
        { ...descriptor, irohRelayUrls: ["https://iroh.example/"] },
        { status: 503 },
      ),
      expected: undefined,
    },
  ])("reads the route of a host that $host", async ({ reply, expected }) => {
    const asked: Array<string> = [];
    const advertised = advertisedIrohRoute(async (input) => {
      asked.push(String(input));
      return reply;
    });
    expect(await advertised("http://127.0.0.1:4000")).toEqual(expected);
    expect(asked).toEqual(["http://127.0.0.1:4000/.well-known/supaterm/environment"]);
  });
});
