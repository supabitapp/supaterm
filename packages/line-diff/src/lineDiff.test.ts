import { structuredPatch as jsStructuredPatch } from "diff";
import { describe, expect, it } from "vite-plus/test";

import { structuredPatch } from "./lineDiff.ts";

function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
}

const LINES = ["{", "}", "", "  return x;", "日本", "🚀", "-- a", "++ b", "@@ -1,1 +1,1 @@", "x\r"];

describe("structuredPatch", () => {
  it("matches jsdiff, so an approval shows the edit that will run", () => {
    const next = random(7);
    const document = (length: number) =>
      Array.from({ length }, () => LINES[next(LINES.length)] ?? "");
    for (let round = 0; round < 3_000; round++) {
      const before = document(next(30));
      const after = [...before];
      for (let edit = next(6); edit >= 0; edit--) {
        after.splice(next(after.length + 1), next(3), ...document(next(3)));
      }
      const oldText = before.join("\n") + (next(2) === 0 ? "\n" : "");
      const newText = after.join("\n") + (next(2) === 0 ? "\n" : "");
      const options = { context: next(5), maxEditLength: next(2) === 0 ? 4 : 1_000 };
      expect(structuredPatch("old", "new", oldText, newText, options)).toEqual(
        jsStructuredPatch("old", "new", oldText, newText, undefined, undefined, options),
      );
    }
  });

  it("shows a change between lone surrogates, which UTF-8 cannot tell apart", () => {
    expect(structuredPatch("f", "f", "x \ud800\n", "x \ud801\n")?.hunks[0]?.lines).toEqual([
      "-x \ud800",
      "+x \ud801",
    ]);
  });
});
