import { describe, expect, it } from "vite-plus/test";
import { openPreferringIroh } from "./chooser.ts";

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
