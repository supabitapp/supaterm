import { expect, it } from "vite-plus/test";
import { type Action, enforceSafety, isDelete, protectedTerms, surfaceLocked } from "./safety.ts";

const none = protectedTerms([]);

const enforced = (text: string, tagged: ReadonlyArray<readonly [number, Action]>) => {
  const words = text.split(/\s+/u);
  const actions = words.map((): Action => "keep");
  for (const [at, action] of tagged) actions[at] = action;
  enforceSafety(words, actions, Array(words.length).fill(false), none);
  return actions.map(isDelete);
};

it("protects without from every unpaired deletion", () => {
  for (const action of ["filler", "restart", "correction"] as const) {
    for (const word of ["without", "Without,"]) {
      const actions: Action[] = ["keep", action, action, "keep", "keep"];
      enforceSafety(["estimates", word, "it,", "with", "it"], actions, Array(5).fill(false), none);
      expect(actions).toEqual(Array(5).fill("keep"));
    }
  }
});

it("vetoes a whole run atomically and reads the quotative like by its right context", () => {
  for (const [text, keep] of [
    ["she was like we should wait", true],
    ["it was like super flaky", false],
  ] as const) {
    expect(enforced(text, [[2, "filler"]])[2]).toBe(!keep);
  }
  const actions: Action[] = ["restart", "restart", "restart", "keep"];
  enforceSafety(["remove", "not", "this", "please"], actions, Array(4).fill(false), none);
  expect(actions).toEqual(Array(4).fill("keep"));
});

it("lets a paired correction replace digits but never a filler", () => {
  const words = ["15,", "sorry,", "50"];
  const actions: Action[] = ["correction", "correction", "keep"];
  enforceSafety(words, actions, [true, true, false], none);
  expect(isDelete(actions[0]!)).toBe(true);
  enforceSafety(words, actions, Array(3).fill(false), none);
  expect(actions).toEqual(Array(3).fill("keep"));
  for (const word of ["--no-verify", "useState", "x@y.test", "https://x.test", "main.rs", "a_b"]) {
    expect(surfaceLocked(word)).toBe(true);
  }
});

it("keeps I mean after a subordinator as the clause's own words", () => {
  expect(
    enforced("When I mean best flight, I mean if we can", [
      [1, "filler"],
      [2, "filler"],
      [5, "filler"],
      [6, "filler"],
    ]),
  ).toEqual([false, false, false, false, false, true, true, false, false, false]);
  expect(
    enforced("what I mean uh is this", [
      [1, "filler"],
      [2, "filler"],
      [3, "filler"],
    ]),
  ).toEqual([false, false, false, true, false, false]);
  for (const [text, at] of [
    ["I know what you mean, I mean it's hard", 5],
    ["it doesn't mean much, I mean really", 4],
    ["and that I mean was crazy", 2],
    ["when, I mean, we left", 1],
    ["It was, I mean, fine", 2],
  ] as const) {
    const deleted = enforced(text, [
      [at, "filler"],
      [at + 1, "filler"],
    ]);
    expect(deleted[at] && deleted[at + 1]).toBe(true);
  }
});

it("still collapses false starts mid-sentence", () => {
  for (const [text, from, to] of [
    ["so I think, I think we should go", 1, 3],
    ["then we went to the, to the store", 3, 5],
    ["I was going to, I was going to say", 0, 4],
  ] as const) {
    const run = Array.from({ length: to - from }, (_, k) => [from + k, "restart"] as const);
    const deleted = enforced(text, run);
    expect(run.every(([at]) => deleted[at])).toBe(true);
  }
});

it("exempts only the repeated prefix of a bridged repeat", () => {
  const actions: Action[] = ["restart", "restart", "filler", "keep", "keep", "keep"];
  enforceSafety(["can't", "we", "uh", "can't", "we", "ship"], actions, Array(6).fill(false), none);
  expect(isDelete(actions[0]!)).toBe(true);
  enforceSafety(["can't", "we", "15", "can't", "we", "ship"], actions, Array(6).fill(false), none);
  expect(actions).toEqual(Array(6).fill("keep"));
});

it("protects the person's vocabulary word by word", () => {
  const terms = protectedTerms(["Priya Natarajan", "x"]);
  const actions: Action[] = ["keep", "filler", "keep"];
  enforceSafety(["ask", "Priya,", "today"], actions, Array(3).fill(false), terms);
  expect(actions).toEqual(["keep", "keep", "keep"]);
  expect(terms.has("x")).toBe(false);
});
