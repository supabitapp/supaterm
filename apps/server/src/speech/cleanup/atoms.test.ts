import { describe, expect, it } from "vite-plus/test";
import { atomize, isCjk, modelWords, type Atoms } from "./atoms.ts";

const render = (atoms: Atoms) =>
  atoms.leading + atoms.items.map((atom) => atom.core + atom.trailingSep).join("");

describe("atomize", () => {
  it("keeps the source lossless across script, dash, and code boundaries", () => {
    const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["So—um—the", ["So", "um", "the"]],
      ["嗯，useState很好。", ["嗯", "，", "useState", "很", "好", "。"]],
      ["a--um–b", ["a", "um", "b"]],
      ["--no-verify follow-up", ["--no-verify", "follow-up"]],
      ["https://x.test/a--b?q=中 a@b.test", ["https://x.test/a--b?q=中", "a@b.test"]],
      ["  “hello,”\tworld!  ", ["“hello,”", "world!"]],
      ["𠀀𝒳y 😀", ["𠀀", "𝒳y", "😀"]],
    ];
    for (const [text, expected] of cases) {
      const atoms = atomize(text);
      expect(atoms.items.map((atom) => atom.core)).toEqual(expected);
      expect(render(atoms)).toBe(text);
    }
    expect(modelWords(atomize("So—um— the\u0085x"))).toEqual(["So—", "um—", "the", "x"]);
    expect([isCjk("中"), isCjk("𠀀"), isCjk("a")]).toEqual([true, true, false]);
  });

  it("roundtrips every scalar at every boundary combination", () => {
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp === 0xd800) cp = 0xe000;
      const ch = String.fromCodePoint(cp);
      const text = ` \t甲${ch}—x--${ch}\n`;
      const rebuilt = render(atomize(text));
      if (rebuilt !== text) expect(rebuilt).toBe(text);
    }
  });
});
