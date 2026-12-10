import { describe, expect, it } from "vite-plus/test";
import { openPreferringIroh, openUpgradingToIroh } from "./chooser.ts";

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
  const route = { relayUrl: "https://iroh.example/" };
  it.each([
    {
      name: "hands a host that advertises the new transport to the preferred doorway",
      advertised: async () => route,
      expected: { origin: "preferred", closed: ["legacy"], route },
    },
    {
      name: "keeps the legacy doorway when the host does not advertise the new transport",
      advertised: async () => undefined,
      expected: { origin: "legacy", closed: [], route: undefined },
    },
    {
      name: "keeps the legacy doorway when asking the host fails",
      advertised: async () => {
        throw new Error("timed out");
      },
      expected: { origin: "legacy", closed: [], route: undefined },
    },
  ])("$name", async ({ advertised, expected }) => {
    const closed: Array<string> = [];
    const result = await openUpgradingToIroh({
      legacy: async () => relay("legacy", closed),
      advertised,
      preferred: async () => relay("preferred", closed),
    });
    expect({ origin: result.relay.origin, closed, route: result.route }).toEqual(expected);
  });
});
