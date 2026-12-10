// Ported from Hex (https://github.com/anomalyco/hex), MIT License, Copyright (c) 2026 Christopher Langton.

export const ACTION_NAMES = [
  "KEEP",
  "B_OPENER",
  "I_OPENER",
  "S_FILLER",
  "B_FILLER",
  "I_FILLER",
  "E_FILLER",
  "S_RESTART",
  "B_RESTART",
  "I_RESTART",
  "E_RESTART",
  "B_REPARANDUM",
  "I_REPARANDUM",
  "B_CUE",
  "I_CUE",
] as const;

export type Crf = {
  readonly start: readonly number[];
  readonly end: readonly number[];
  readonly trans: readonly (readonly number[])[];
};

type Emissions = ReadonlyArray<ArrayLike<number>>;

const NEG = Number.NEGATIVE_INFINITY;

export const zeroCrf = (size: number): Crf => ({
  start: Array<number>(size).fill(0),
  end: Array<number>(size).fill(0),
  trans: Array.from({ length: size }, () => Array<number>(size).fill(0)),
});

export const isValidCrf = (crf: Crf, size: number) =>
  crf.start.length === size &&
  crf.end.length === size &&
  crf.trans.length === size &&
  crf.trans.every((row) => row.length === size) &&
  [...crf.start, ...crf.end, ...crf.trans.flat()].every(Number.isFinite);

const argmax = (values: readonly number[]) => {
  let best = 0;
  let score = NEG;
  values.forEach((value, index) => {
    if (value > score) {
      best = index;
      score = value;
    }
  });
  return best;
};

const lse = (values: readonly number[]) =>
  values.reduce(
    (a, b) =>
      a === NEG ? b : b === NEG ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b))),
    NEG,
  );

const range = (size: number) => Array.from({ length: size }, (_, index) => index);

export function viterbi(crf: Crf, emissions: Emissions): number[] {
  if (emissions.length === 0) return [];
  const size = crf.start.length;
  const states = range(size);
  let prev = states.map((j) => crf.start[j]! + emissions[0]![j]!);
  const back = emissions.map(() => Array<number>(size).fill(0));
  for (let t = 1; t < emissions.length; t += 1) {
    const row = emissions[t]!;
    prev = states.map((j) => {
      const from = argmax(states.map((i) => prev[i]! + crf.trans[i]![j]!));
      back[t]![j] = from;
      return prev[from]! + crf.trans[from]![j]! + row[j]!;
    });
  }
  const path = Array<number>(emissions.length).fill(0);
  path[path.length - 1] = argmax(states.map((i) => prev[i]! + crf.end[i]!));
  for (let t = path.length - 1; t > 0; t -= 1) path[t - 1] = back[t]![path[t]!]!;
  return path;
}

const forward = (crf: Crf, row: ArrayLike<number>, prev: readonly number[], deleted: boolean) => {
  const states = range(crf.start.length);
  return states.map((j) =>
    deleted && j === 0 ? NEG : row[j]! + lse(states.map((i) => prev[i]! + crf.trans[i]![j]!)),
  );
};

/** Viterbi, then each non-KEEP run survives only if its joint posterior reaches `floor`. */
export function gatedViterbi(crf: Crf, emissions: Emissions, floor: number): number[] {
  const path = viterbi(crf, emissions);
  const n = path.length;
  if (n === 0) return path;
  const states = range(crf.start.length);
  const alpha: number[][] = [states.map((j) => crf.start[j]! + emissions[0]![j]!)];
  for (let t = 1; t < n; t += 1) alpha.push(forward(crf, emissions[t]!, alpha[t - 1]!, false));
  const beta: number[][] = Array.from({ length: n }, () => []);
  beta[n - 1] = [...crf.end];
  for (let t = n - 2; t >= 0; t -= 1) {
    beta[t] = states.map((i) =>
      lse(states.map((j) => crf.trans[i]![j]! + emissions[t + 1]![j]! + beta[t + 1]![j]!)),
    );
  }
  const z = lse(states.map((i) => alpha[n - 1]![i]! + crf.end[i]!));
  if (!Number.isFinite(z)) return Array<number>(n).fill(0);
  let a = 0;
  while (a < n) {
    if (path[a] === 0) {
      a += 1;
      continue;
    }
    let b = a;
    while (b < n && path[b] !== 0) b += 1;
    let restricted = [...alpha[a]!];
    restricted[0] = NEG;
    for (let t = a + 1; t < b; t += 1) restricted = forward(crf, emissions[t]!, restricted, true);
    const mass = lse(states.slice(1).map((j) => restricted[j]! + beta[b - 1]![j]!));
    if (Math.exp(mass - z) < floor) path.fill(0, a, b);
    a = b;
  }
  return path;
}

const begins = (j: number) =>
  j === 0 || j === 1 || j === 3 || j === 4 || j === 7 || j === 8 || j === 11;

function actionAllowed(i: number, j: number): boolean {
  switch (i) {
    case 4:
    case 5:
      return j === 5 || j === 6;
    case 8:
    case 9:
      return j === 9 || j === 10;
    case 11:
    case 12:
      return j === 12 || j === 13;
    case 1:
    case 2:
      return j === 2 || begins(j);
    case 13:
    case 14:
      return j === 14 || begins(j);
    default:
      return begins(j);
  }
}

const UNFINISHED = new Set([4, 5, 8, 9, 11, 12]);

export function actionCrf(weights: Crf, keepBias: number): Crf {
  const states = range(15);
  return {
    start: states.map((j) => (begins(j) ? weights.start[j]! - (j === 0 ? 0 : keepBias) : NEG)),
    end: states.map((j) => (UNFINISHED.has(j) ? NEG : weights.end[j]!)),
    trans: states.map((i) =>
      states.map((j) =>
        actionAllowed(i, j) ? weights.trans[i]![j]! - (i === 0 && j !== 0 ? keepBias : 0) : NEG,
      ),
    ),
  };
}

export function spanCrf(): Crf {
  const states = range(11);
  const inside = (j: number) => j >= 2 && j % 2 === 0;
  return {
    start: states.map((j) => (inside(j) ? NEG : 0)),
    end: states.map(() => 0),
    trans: states.map((i) => states.map((j) => (inside(j) && i !== j && i !== j - 1 ? NEG : 0))),
  };
}
