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
      iroh: true,
      answers: true,
      expected: { origin: "iroh", opened: ["iroh"], closed: [], fellBack: false },
    },
    {
      name: "falls back and closes the new doorway when the host does not answer",
      iroh: true,
      answers: false,
      expected: { origin: "legacy", opened: ["iroh", "legacy"], closed: ["iroh"], fellBack: true },
    },
    {
      name: "never tries the new transport for a host not known to speak it",
      iroh: false,
      answers: true,
      expected: { origin: "legacy", opened: ["legacy"], closed: [], fellBack: false },
    },
  ] as const)("$name", async ({ iroh, answers, expected }) => {
    const opened: Array<string> = [];
    const closed: Array<string> = [];
    let fellBack = false;
    const result = await openPreferringIroh({
      iroh: iroh
        ? async () => {
            opened.push("iroh");
            return relay("iroh", closed);
          }
        : undefined,
      legacy: async () => {
        opened.push("legacy");
        return relay("legacy", closed);
      },
      answers: async () => answers,
      onFallback: () => {
        fellBack = true;
      },
    });
    expect({ origin: result.origin, opened, closed, fellBack }).toEqual(expected);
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
      name: "moves to the new transport when the host advertises it and answers there",
      advertised: route,
      irohOpens: true,
      answers: true,
      expected: { origin: "iroh", closed: ["legacy"], route },
    },
    {
      name: "stays on legacy when the host does not advertise the new transport",
      advertised: undefined,
      irohOpens: true,
      answers: true,
      expected: { origin: "legacy", closed: [], route: undefined },
    },
    {
      name: "stays on legacy when the new doorway cannot open",
      advertised: route,
      irohOpens: false,
      answers: true,
      expected: { origin: "legacy", closed: [], route: undefined },
    },
    {
      name: "stays on legacy and closes the new doorway when the host does not answer there",
      advertised: route,
      irohOpens: true,
      answers: false,
      expected: { origin: "legacy", closed: ["iroh"], route: undefined },
    },
  ] as const)("$name", async ({ advertised, irohOpens, answers, expected }) => {
    const closed: Array<string> = [];
    const result = await openUpgradingToIroh({
      legacy: async () => relay("legacy", closed),
      advertised: async () => advertised,
      iroh: async () => {
        if (!irohOpens) throw new Error("no helper");
        return relay("iroh", closed);
      },
      answers: async () => answers,
    });
    expect({ origin: result.relay.origin, closed, route: result.route }).toEqual(expected);
  });

  it("stays on legacy when asking the host fails", async () => {
    const closed: Array<string> = [];
    const result = await openUpgradingToIroh({
      legacy: async () => relay("legacy", closed),
      advertised: async () => {
        throw new Error("timed out");
      },
      iroh: async () => relay("iroh", closed),
      answers: async () => true,
    });
    expect([result.relay.origin, closed]).toEqual(["legacy", []]);
  });
});
