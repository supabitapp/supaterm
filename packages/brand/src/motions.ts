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
  "lens",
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

/** How far the strike's front has crossed B, `t` of the way through the thinking loop. */
const strikeProgress = (t: number) => smooth((t - 0.06) / 0.28);

/**
 * How brightly the strike lights what B sits on, `t` of the way through the thinking loop: the
 * sides as the front passes, the bottom as it lands, the front's own heat, and B behind it.
 */
export function strikeEnvelope(t: number) {
  const progress = strikeProgress(t);
  const after = Math.max(0, t - 0.34);
  const envelope = smooth(t / 0.06);
  return {
    progress,
    side: 0.95 * envelope * Math.exp(-after / 0.18),
    bottom: envelope * smooth((progress - 0.45) / 0.5) * Math.exp(-after / 0.3),
    hot: envelope * (t < 0.34 ? 1 : Math.exp(-after / 0.08)),
    // B lights behind the front, and dims again late in the loop for the next strike.
    lit: smooth((t - 0.04) / 0.04) * (1 - smooth((t - 0.78) / 0.22)),
  };
}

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
}

const REST: CellMove = { dx: 0, presence: 1, glow: 0, scale: 1 };

/** How far across the band of `scan` and `lens` the point (x, y) of the 1000-unit frame lies. */
export const bandPosition = (x: number, y: number) => (x * 0.75 + y * 0.25) / 1300;

/** How brightly the band lights a point at `position`, `t` of the way through its loop. */
export const bandLight = (position: number, t: number) => bump(position - t + 0.1, 0.17);

const MOVES: Record<MotionName, (cell: Cell, t: number, a: number) => CellMove> = {
  still: () => REST,
  current: (cell, t, a) => ({ ...REST, glow: bump(cell.stroke - t, 0.2) * a }),
  scan: (cell, t, a) => ({ ...REST, glow: bandLight(bandPosition(cell.x, cell.y), t) * a }),
  errshake: (cell, t, a) => {
    const e = t / 0.32 - cell.along * 0.012;
    if (e <= 0 || e >= 1) return REST;
    return {
      ...REST,
      dx: Math.round((Math.sin(e * TAU * 3) * 2.4 * (1 - e) * a) / 0.8) * cell.step,
      glow: 0.5 * a * (1 - e) * (1 - e),
    };
  },
  errwag: (cell, t, a) => {
    const e = t / 0.4;
    if (e >= 1) return REST;
    const swing = (1 - e) * (1 - cell.along);
    return {
      ...REST,
      dx: Math.round((Math.sin(e * TAU * 2.5) * 3.4 * swing * a) / 0.8) * cell.step,
      glow: 0.35 * a * swing,
    };
  },
  errglitch: (cell, t, a) => {
    const tick = Math.floor(t * 48);
    const e = tick / 48 / 0.42;
    if (e >= 1) return REST;
    const f = 1 - e;
    const row = cell.j;
    const bandOfRows = Math.floor((row + hash(tick, 7) * 3) / 3);
    const h = hash(bandOfRows, tick);
    const tear =
      h > 1 - 0.22 * f
        ? (hash(bandOfRows, tick + 99) > 0.5 ? 1 : -1) * (h > 1 - 0.07 * f ? 2 : 1)
        : 0;
    return {
      ...REST,
      dx:
        (Math.round((Math.sin(e * TAU * 2.5) * 3.4 * f * (1 - cell.along) * a) / 0.8) + tear) *
        cell.step,
      glow: 0.35 * a * f * (1 - cell.along) + (tear ? 0.3 * a : 0),
      presence: hash(cell.i + row * 61, tick) < (0.07 * f * a) / 0.8 ? 0 : 1,
    };
  },
  errshort: (cell, t, a) => {
    const level =
      t < 0.04
        ? 1 - (t / 0.04) * 0.85
        : t < 0.07
          ? 0.95
          : t < 0.12
            ? 0.95 * (1 - (t - 0.07) / 0.05)
            : t < 0.22
              ? 0
              : clamp01(((t - 0.22) / 0.25) * 1.5 - (1 - cell.along) * 0.5);
    return {
      ...REST,
      presence: bayer(cell.i, cell.j) < clamp01(1 - ((1 - level) * a) / 0.8) ? 1 : 0,
    };
  },
  lens: (cell, t, a) => {
    const b = bandLight(bandPosition(cell.x, cell.y), t);
    return {
      dx: b * a > bayer(cell.i, cell.j) * 0.5 + 0.2 ? -cell.step : 0,
      presence: 1,
      glow: b * a,
      scale: 1 + 0.1 * a * b,
    };
  },
  drift: (cell, t, a) => {
    const e = Math.sin(TAU * (t + cell.y / 820));
    const f = Math.sin(TAU * (2 * t - cell.y / 430));
    return { ...REST, dx: a * (e * 62 + f * 22), glow: a * 0.6 * smooth((e - 0.55) / 0.45) };
  },
  twinkle: (cell, t, a) => {
    const speed = 1 + Math.trunc(hash(cell.j, cell.i) * 3);
    const wave = Math.sin(TAU * (t * speed + hash(cell.i, cell.j)));
    return { ...REST, glow: a * Math.max(0, wave) ** 5 };
  },
  strike: (cell, t, a) => {
    const front = -0.25 + 1.5 * strikeProgress(t);
    const behind = front - (cell.along + (bayer(cell.i, cell.j) - 0.5) * 0.16);
    const lit = (behind < 0 ? 0 : Math.exp(-behind / 0.1)) * (1 - smooth((t - 0.36) / 0.3));
    const sparkle = 0.7 * Math.max(0, Math.sin(TAU * (2 * t + hash(cell.i, cell.j)))) ** 40;
    return {
      ...REST,
      glow: a * Math.max(lit, sparkle),
      scale: 1 + 0.3 * a * lit * lit * smooth(behind / 0.02),
    };
  },
  resolve: (cell, t, a) => {
    const rank = 0.6 * bayer(cell.i, cell.j) + 0.4 * cell.along;
    const w = 0.05;
    const arrived = clamp01(((t / 0.42) * (1 + w) - rank) / w);
    const leaving = clamp01(((1 - (t - 0.78) / 0.2) * (1 + w) - rank) / w);
    return {
      dx: 0,
      presence: Math.min(arrived, t < 0.78 ? 1 : leaving),
      glow: a * (1 - clamp01(((t / 0.42) * (1 + w) - rank) / 0.18)),
      scale: 1 + 0.25 * a * (1 - arrived) * arrived * 4,
    };
  },
  assemble: (cell, t, a) => {
    const direction = cell.y < 500 ? 1 : -1;
    const k = Math.abs(cell.y - 500) / 500;
    const h = hash(cell.i, cell.j);
    const arrive = outExpo(clamp01((t - 0.02 - k * 0.14 - h * 0.1) / 0.42));
    const leave = inCubic(clamp01((t - 0.78 - (1 - k) * 0.06 - h * 0.04) / 0.12));
    return {
      dx: direction * ((1 - arrive) * 720 - leave * 720) * (0.4 + 0.6 * a),
      presence: Math.min(1, arrive * 1.15) * (1 - leave),
      glow: a * (1 - arrive) * 0.9 + leave * a,
      scale: 1,
    };
  },
};

export const moveCell = (motion: Motion, cell: Cell) =>
  MOVES[motion.name](cell, motion.t, motion.amplitude);

/** Motions that set their own presence, so a passing pulse must not switch extra cells on. */
export const fillsGaps = (name: MotionName) =>
  name !== "still" && name !== "resolve" && name !== "errshort";
