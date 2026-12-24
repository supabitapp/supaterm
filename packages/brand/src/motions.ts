import { compileDotProgram, type DotProgramOptions } from "@supaterm/shared/dotFormula";

const TAU = Math.PI * 2;

export const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

export const smooth = (value: number) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

const outExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
const inCubic = (t: number) => t * t * t;

const bump = (position: number, width: number) => {
  const distance = Math.abs((((position % 1) + 1.5) % 1) - 0.5);
  return smooth(1 - distance / width);
};

const hash = (a: number, b = 0) => {
  let h = Math.imul(a + 1013, 0x45d9f3b) ^ Math.imul(b + 7919, 0x2545f491);
  h = Math.imul(h ^ (h >>> 15), 0x45d9f3b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

const BAYER = (() => {
  let matrix = [[0]];
  for (let k = 0; k < 3; k++) {
    const n = matrix.length;
    const next: Array<Array<number>> = [];
    for (let y = 0; y < 2 * n; y++) {
      const row: Array<number> = [];
      for (let x = 0; x < 2 * n; x++) {
        const quadrant = [
          [0, 2],
          [3, 1],
        ][Math.floor(y / n)]?.[Math.floor(x / n)];
        row.push(4 * (matrix[y % n]?.[x % n] ?? 0) + (quadrant ?? 0));
      }
      next.push(row);
    }
    matrix = next;
  }
  return matrix.map((row) => row.map((value) => (value + 0.5) / 64));
})();

/** Each cell's rank in an 8x8 ordered dither, so effects break up the way the pixels do. */
export const bayer = (i: number, j: number) => BAYER[((j % 8) + 8) % 8]?.[((i % 8) + 8) % 8] ?? 0;

export const MOTIONS = [
  "still",
  "strike",
  "sparkle",
  "lens",
  "rainbow",
  "scan",
  "current",
  "twinkle",
  "drift",
  "resolve",
  "assemble",
  "errshake",
  "errwag",
  "errglitch",
  "errshort",
] as const;
export type MotionName = (typeof MOTIONS)[number];

/** A motion `t` of the way through its loop, at `amplitude` (0.8 is the icon's). */
export interface Motion {
  readonly name: MotionName;
  readonly t: number;
  readonly amplitude: number;
}

/** What B shows in each agent state, and how long one loop of it lasts. */
export const BOLT_STATES = {
  idle: { motion: "still", seconds: 2.4 },
  thinking: { motion: "strike", seconds: 1.9 },
  working: { motion: "lens", seconds: 1.5 },
  error: { motion: "errglitch", seconds: 2.4 },
} as const satisfies Record<string, { readonly motion: MotionName; readonly seconds: number }>;

/** One of B's grid cells where it lands in the 1000-unit frame. */
export interface Cell {
  readonly x: number;
  readonly y: number;
  readonly i: number;
  readonly j: number;
  /** 0 at the top of B, 1 at the bottom. */
  readonly along: number;
  /** Position along the stroke, top to bottom. */
  readonly stroke: number;
  /** One grid cell, in frame units. */
  readonly step: number;
}

/** A cell's slide, how present it is, the pulse passing through it, and its scale. */
export interface CellMove {
  readonly dx: number;
  readonly presence: number;
  readonly glow: number;
  readonly scale: number;
  readonly hue?: number;
}

const REST: CellMove = { dx: 0, presence: 1, glow: 0, scale: 1 };

export const SPARKLE_CYCLES = 2;

const SPARK = `spark = 0.7 * max(0, sin(tau * (${SPARKLE_CYCLES} * t + hash(i, j)))) ** 40;`;
const BAND = "(x * 0.75 + y * 0.25) / 1300";
/** How far the strike's front has crossed B, `t` of the way through the thinking loop. */
const STRIKE_PROGRESS = "smooth((t - 0.06) / 0.28)";

interface MotionFormulas {
  /**
   * What each of B's cells does `t` of the way through the loop, at amplitude `a`: any of `dx`,
   * `presence`, `glow`, `scale` and `hue`. A cell keeps its place, size and ink where the
   * formulas assign nothing.
   */
  readonly cell: string;
  /** How much the whole of B's glow swells, from `t` alone. */
  readonly gain?: string;
  /** Whether a passing pulse may switch B's gap cells on: not in motions that set their own presence. */
  readonly fillsGaps: boolean;
}

const FORMULAS: Record<MotionName, MotionFormulas> = {
  still: { cell: "glow = 0", fillsGaps: false },
  rainbow: { cell: "hue = a <= 0 ? none : 360 * (t - ((i + j) * a) / 26)", fillsGaps: false },
  current: { cell: "glow = bump(stroke - t, 0.2) * a", fillsGaps: true },
  scan: { cell: `glow = bump(${BAND} - t + 0.1, 0.17) * a`, fillsGaps: true },
  errshake: {
    cell: `
      e = t / 0.32 - along * 0.012;
      shaking = e > 0 && e < 1;
      dx = shaking ? round((sin(e * tau * 3) * 2.4 * (1 - e) * a) / 0.8) * step : 0;
      glow = shaking ? 0.5 * a * (1 - e) * (1 - e) : 0`,
    fillsGaps: true,
  },
  errwag: {
    cell: `
      e = t / 0.4;
      swing = (1 - e) * (1 - along);
      dx = e >= 1 ? 0 : round((sin(e * tau * 2.5) * 3.4 * swing * a) / 0.8) * step;
      glow = e >= 1 ? 0 : 0.35 * a * swing`,
    fillsGaps: true,
  },
  errglitch: {
    cell: `
      tick = floor(t * 48);
      e = tick / 48 / 0.42;
      f = 1 - e;
      rows = floor((j + hash(tick, 7) * 3) / 3);
      h = hash(rows, tick);
      tear = h > 1 - 0.22 * f
        ? (hash(rows, tick + 99) > 0.5 ? 1 : -1) * (h > 1 - 0.07 * f ? 2 : 1)
        : 0;
      wag = round((sin(e * tau * 2.5) * 3.4 * f * (1 - along) * a) / 0.8);
      dx = e >= 1 ? 0 : (wag + tear) * step;
      glow = e >= 1 ? 0 : 0.35 * a * f * (1 - along) + (tear != 0 ? 0.3 * a : 0);
      presence = e >= 1 ? 1 : hash(i + j * 61, tick) < (0.07 * f * a) / 0.8 ? 0 : 1`,
    fillsGaps: true,
  },
  errshort: {
    cell: `
      level = t < 0.04 ? 1 - (t / 0.04) * 0.85
        : t < 0.07 ? 0.95
        : t < 0.12 ? 0.95 * (1 - (t - 0.07) / 0.05)
        : t < 0.22 ? 0
        : clamp(((t - 0.22) / 0.25) * 1.5 - (1 - along) * 0.5, 0, 1);
      presence = bayer(i, j) < clamp(1 - ((1 - level) * a) / 0.8, 0, 1) ? 1 : 0`,
    fillsGaps: false,
  },
  lens: {
    cell: `
      b = bump(${BAND} - t + 0.1, 0.17);
      dx = b * a > bayer(i, j) * 0.5 + 0.2 ? -step : 0;
      glow = b * a;
      scale = 1 + 0.1 * a * b`,
    fillsGaps: true,
  },
  drift: {
    cell: `
      e = sin(tau * (t + y / 820));
      f = sin(tau * (2 * t - y / 430));
      dx = a * (e * 62 + f * 22);
      glow = a * 0.6 * smooth((e - 0.55) / 0.45)`,
    fillsGaps: true,
  },
  twinkle: {
    cell: `
      speed = 1 + trunc(hash(j, i) * 3);
      wave = sin(tau * (t * speed + hash(i, j)));
      glow = a * max(0, wave) ** 5`,
    fillsGaps: true,
  },
  sparkle: { cell: `${SPARK} glow = a * spark`, fillsGaps: true },
  strike: {
    cell: `
      front = -0.25 + 1.5 * ${STRIKE_PROGRESS};
      behind = front - (along + (bayer(i, j) - 0.5) * 0.16);
      lit = (behind < 0 ? 0 : exp(-behind / 0.1)) * (1 - smooth((t - 0.36) / 0.3));
      ${SPARK}
      glow = a * max(lit, spark);
      scale = 1 + 0.3 * a * lit * lit * smooth(behind / 0.02)`,
    // With the sides as the front passes, and with the bottom as it lands.
    gain: `
      after = max(0, t - 0.34);
      envelope = smooth(t / 0.06);
      side = 0.95 * envelope * exp(-after / 0.18);
      bottom = envelope * smooth((${STRIKE_PROGRESS} - 0.45) / 0.5) * exp(-after / 0.3);
      gain = 1 + 0.7 * side + 0.35 * bottom`,
    fillsGaps: true,
  },
  resolve: {
    cell: `
      rank = 0.6 * bayer(i, j) + 0.4 * along;
      w = 0.05;
      arrived = clamp(((t / 0.42) * (1 + w) - rank) / w, 0, 1);
      leaving = clamp(((1 - (t - 0.78) / 0.2) * (1 + w) - rank) / w, 0, 1);
      presence = min(arrived, t < 0.78 ? 1 : leaving);
      glow = a * (1 - clamp(((t / 0.42) * (1 + w) - rank) / 0.18, 0, 1));
      scale = 1 + 0.25 * a * (1 - arrived) * arrived * 4`,
    fillsGaps: false,
  },
  assemble: {
    cell: `
      direction = y < 500 ? 1 : -1;
      k = abs(y - 500) / 500;
      h = hash(i, j);
      arrive = outexpo(clamp((t - 0.02 - k * 0.14 - h * 0.1) / 0.42, 0, 1));
      leave = incubic(clamp((t - 0.78 - (1 - k) * 0.06 - h * 0.04) / 0.12, 0, 1));
      dx = direction * ((1 - arrive) * 720 - leave * 720) * (0.4 + 0.6 * a);
      presence = min(1, arrive * 1.15) * (1 - leave);
      glow = a * (1 - arrive) * 0.9 + leave * a`,
    fillsGaps: true,
  },
};

const FORMULA_OPTIONS = {
  functions: {
    hash: [2, hash],
    bayer: [2, bayer],
    bump: [2, bump],
    smooth: [1, smooth],
    outexpo: [1, outExpo],
    incubic: [1, inCubic],
  },
  constants: { tau: TAU, none: Number.NaN },
} satisfies Omit<DotProgramOptions, "inputs">;

const CELL_INPUTS = ["t", "a", "i", "j", "x", "y", "along", "stroke", "step", "n"] as const;

export type CompiledMotion =
  | {
      readonly ok: true;
      /** `cell`'s move at `t` and amplitude `a`, `n` counting B's lit cells from the top left. */
      readonly move: (cell: Cell, n: number, t: number, a: number) => CellMove;
    }
  | { readonly ok: false; readonly problem: string };

/**
 * A motion from formulas over `t`, `a` and a cell's `i`, `j`, `x`, `y`, `along`, `stroke`, `step`
 * and `n`, assigning any of `dx`, `presence`, `glow`, `scale` and `hue`.
 */
export function compileMotion(source: string): CompiledMotion {
  const program = compileDotProgram(source, { ...FORMULA_OPTIONS, inputs: CELL_INPUTS });
  if (!program.ok) return program;
  const { slots, run } = program;
  const dx = program.slotOf("dx");
  const presence = program.slotOf("presence");
  const glow = program.slotOf("glow");
  const scale = program.slotOf("scale");
  const hue = program.slotOf("hue");
  const read = (slot: number | undefined, rest: number) => {
    const value = slot === undefined ? rest : (slots[slot] ?? rest);
    return Number.isFinite(value) ? value : rest;
  };
  return {
    ok: true,
    move: (cell, n, t, a) => {
      slots[0] = t;
      slots[1] = a;
      slots[2] = cell.i;
      slots[3] = cell.j;
      slots[4] = cell.x;
      slots[5] = cell.y;
      slots[6] = cell.along;
      slots[7] = cell.stroke;
      slots[8] = cell.step;
      slots[9] = n;
      run();
      const turned = hue === undefined ? Number.NaN : (slots[hue] ?? Number.NaN);
      const move = {
        dx: read(dx, REST.dx),
        presence: read(presence, REST.presence),
        glow: read(glow, REST.glow),
        scale: read(scale, REST.scale),
      };
      return Number.isFinite(turned) ? { ...move, hue: turned } : move;
    },
  };
}

function compileBuiltIn<A>(compiled: { readonly ok: boolean } & A) {
  if (!compiled.ok) throw new Error("A built-in motion's formulas do not compile.");
  return compiled as Extract<A, { readonly ok: true }>;
}

const moves = new Map<MotionName, Extract<CompiledMotion, { readonly ok: true }>["move"]>();

export const moveCell = (motion: Motion, cell: Cell) => {
  let move = moves.get(motion.name);
  if (move === undefined) {
    move = compileBuiltIn(compileMotion(FORMULAS[motion.name].cell)).move;
    moves.set(motion.name, move);
  }
  return move(cell, -1, motion.t, motion.amplitude);
};

export const fillsGaps = (name: MotionName) => FORMULAS[name].fillsGaps;

let strikeGain: Extract<ReturnType<typeof compileDotProgram>, { readonly ok: true }> | undefined;

/** How much the strike swells B's glow, `t` of the way through the thinking loop. */
export function strikeSwell(t: number) {
  strikeGain ??= compileBuiltIn(
    compileDotProgram(FORMULAS.strike.gain ?? "gain = 1", { ...FORMULA_OPTIONS, inputs: ["t"] }),
  );
  strikeGain.slots[0] = t;
  strikeGain.run();
  return strikeGain.slots[strikeGain.slotOf("gain") ?? 0] ?? 1;
}
