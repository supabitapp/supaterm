import { expect, it } from "vite-plus/test";
import { actionCrf, gatedViterbi, spanCrf, viterbi, zeroCrf } from "./crf.ts";

const NEG = Number.NEGATIVE_INFINITY;

it("structural masks prevent half fillers, half restarts and cueless repairs", () => {
  const crf = actionCrf(zeroCrf(15), 0);
  for (const [begin, inside, end] of [
    [4, 5, 6],
    [8, 9, 10],
    [11, 12, 13],
  ] as const) {
    const emissions = Array.from({ length: 3 }, () => Array<number>(15).fill(0));
    emissions[0]![begin] = 20;
    emissions[1]![inside] = 20;
    emissions[2]![0] = 10;
    expect(viterbi(crf, emissions)).toEqual([begin, inside, end]);
    expect(crf.end[begin]).toBe(NEG);
    expect(crf.end[inside]).toBe(NEG);
  }
  expect(crf.start[13]).toBe(NEG);
  crf.trans.forEach((row, i) => expect(Number.isFinite(row[13])).toBe(i === 11 || i === 12));
  const span = spanCrf();
  expect(viterbi(span, [[0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0]])).toEqual([0]);
  expect(span.trans[1]![4]).toBe(NEG);
});

it("the posterior gate uses the joint span probability, not token marginals", () => {
  const crf = zeroCrf(2);
  const emissions = [
    [0, 0.5],
    [0, 0.5],
    [5, 0],
  ];
  expect(viterbi(crf, emissions)).toEqual([1, 1, 0]);
  expect(gatedViterbi(crf, emissions, 0.5)).toEqual([0, 0, 0]);
  expect(gatedViterbi(crf, emissions, 0.38)).toEqual([1, 1, 0]);
});

it("viterbi matches exhaustive legal paths and the keep bias applies once per span", () => {
  const crf = actionCrf(zeroCrf(15), 0.7);
  const emissions = Array.from({ length: 3 }, (_, t) =>
    Array.from({ length: 15 }, (_, j) => Math.fround(((t * 17 + j * 7) % 23) / 7)),
  );
  const score = (path: readonly number[]) =>
    crf.start[path[0]!]! +
    crf.end[path[2]!]! +
    path.reduce((sum, state, t) => sum + emissions[t]![state]!, 0) +
    crf.trans[path[0]!]![path[1]!]! +
    crf.trans[path[1]!]![path[2]!]!;
  let best = NEG;
  for (let a = 0; a < 15; a += 1)
    for (let b = 0; b < 15; b += 1)
      for (let c = 0; c < 15; c += 1) best = Math.max(best, score([a, b, c]));
  expect(Math.abs(score(viterbi(crf, emissions)) - best)).toBeLessThan(1e-9);
  expect(crf.trans[0]![4]).toBe(-0.7);
  expect(crf.trans[4]![5]).toBe(0);
  expect(crf.trans[5]![6]).toBe(0);
});
