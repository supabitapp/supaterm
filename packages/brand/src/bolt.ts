import {
  bayer,
  clamp01,
  fillsGaps,
  moveCell,
  type Cell,
  type CellMove,
  type Motion,
} from "./motions.ts";

/**
 * B as the Figma pixels it is drawn from (Deside, node 468:21387): `square` wide on a `pitch`
 * grid in a 1000-unit frame, `#` where a pixel is lit. The app icon's legend is these pixels.
 */
export const BOLT_GRID = {
  left: 290.498,
  top: 116.502,
  pitch: 14.5,
  square: 13.1,
  centerX: 500.048,
  centerY: 500.052,
  width: 419.1,
  height: 767.1,
  rows: [
    "........................###..",
    ".......................#.#.#.",
    "......................#######",
    ".....................#.#.#.##",
    "....................#########",
    "...................#.#.#.#.#.",
    "..................##########.",
    ".................#.#.#.#.##..",
    "................#.#.###.###..",
    "...............#.#.#.#.#.##..",
    "..............###.########...",
    ".............#.#.#.#.#.#.#...",
    "............#.#.###.######...",
    "...........#.#.#.#.#.#.##....",
    "..........#.#.#.#.#######....",
    ".........#.#.#.#.#.#.#.##....",
    "........#.#.#.#.#.#.####.....",
    ".........#.#.#.#.#.#.#.#.....",
    "......#.#.#.#.###.######.....",
    ".......#.#.#.#.#.#.#.#.#.....",
    "....#.#.#.#.#.#.###.###......",
    ".........#...#.#.#.#.##......",
    "..#.#.#.#.#.#.#.#.#####......",
    "...#...#...#.#.#.#.#.##......",
    "#.#.#.#.#.#.#.#.#.#.#######..",
    ".....#...#...#.#.#.#.#.#.#.#.",
    "#.#.#.#.#.#.#.###.###########",
    "...#...#.#.#.#.#.#.#.#.#.#.##",
    "..#.#.#.#.#.#.#.###.#########",
    ".........#...#.#.#.#.#.#.#.#.",
    "......#.#.#.#.#.#.#########..",
    ".......#...#.#.#.#.#.#.#.#...",
    "......#.#.#.#.#.#.#.###.#....",
    ".........#...#.#.#.#.#.#.....",
    "......#.#.#.#.###.###.#......",
    ".......#.#.#.#.#.#.#.#.......",
    "....#.#.#.#.#.#.###.#........",
    ".........#...#.#.#.#.........",
    "....#.#.#.#.#.#.#.#..........",
    ".......#...#.#.#.#...........",
    "....#.#.#.#.#.#.#............",
    ".........#...#.#.............",
    "..#.#.#.#.#.#.#..............",
    ".......#.#.#.#...............",
    "..#.#.#.#.#.#................",
    ".........#...................",
    "..#.#.#.#.#..................",
    "...#...#.....................",
    "#.#.#.#.#....................",
    ".............................",
    "#.#.#.#......................",
    ".............................",
    "..#.#........................",
  ],
} as const;

const ROWS = BOLT_GRID.rows.length;
const COLUMNS = BOLT_GRID.rows[0].length;
const lit = (i: number, j: number) => BOLT_GRID.rows[j]?.[i] === "#";

interface GridCell {
  readonly i: number;
  readonly j: number;
}

/** The lit cells, row by row. */
const LIT_CELLS: ReadonlyArray<GridCell> = BOLT_GRID.rows.flatMap((row, j) =>
  [...row].flatMap((pixel, i) => (pixel === "#" ? [{ i, j }] : [])),
);

const key = (i: number, j: number) => `${i},${j}`;
const anyAround = (test: (i: number, j: number) => boolean, i: number, j: number) => {
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (test(i + a, j + b)) return true;
  return false;
};

/** B's outline, row by row: the lit cells with the gaps between them closed (dilate, then erode). */
const OUTLINE_CELLS = (() => {
  const pad = 3;
  const dilated = new Set<string>();
  for (let j = -pad; j < ROWS + pad; j++) {
    for (let i = -pad; i < COLUMNS + pad; i++) if (anyAround(lit, i, j)) dilated.add(key(i, j));
  }
  const outline: Array<GridCell> = [];
  for (let j = -pad; j < ROWS + pad; j++) {
    for (let i = -pad; i < COLUMNS + pad; i++) {
      if (!anyAround((a, b) => !dilated.has(key(a, b)), i, j)) outline.push({ i, j });
    }
  }
  return outline;
})();

/**
 * The unlit cells a passing pulse can switch on, row by row, each with how dense B is around it:
 * lit cells in the 5x5 around it inside B's outline, 0.15 just outside it.
 */
const GAP_CELLS = (() => {
  const outline = new Set(OUTLINE_CELLS.map(({ i, j }) => key(i, j)));
  const inOutline = (i: number, j: number) => outline.has(key(i, j));
  const gaps: Array<GridCell & { readonly density: number; readonly inOutline: boolean }> = [];
  for (let j = -2; j < ROWS + 2; j++) {
    for (let i = -2; i < COLUMNS + 2; i++) {
      if (lit(i, j)) continue;
      if (inOutline(i, j)) {
        let n = 0;
        for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (lit(i + a, j + b)) n++;
        gaps.push({ i, j, density: n / 25, inOutline: true });
      } else if (anyAround(inOutline, i, j)) {
        gaps.push({ i, j, density: 0.15, inOutline: false });
      }
    }
  }
  return gaps;
})();

/** B's proportions in the 1000-unit frame, and how its pixels are drawn. */
export interface BoltShape {
  readonly width: number;
  readonly height: number;
  /** Horizontal shear per unit of height. */
  readonly lean: number;
  /** Degrees. */
  readonly rotation: number;
  /** A pixel's side as a share of the grid pitch. */
  readonly fill: number;
  /** 0 draws square pixels, 1 round ones. */
  readonly roundness: number;
  /** Keep pulse-lit pixels inside B's outline. */
  readonly staysInside: boolean;
}

export const BOLT_SHAPE: BoltShape = {
  width: BOLT_GRID.width,
  height: BOLT_GRID.height,
  lean: 0,
  rotation: 0,
  fill: BOLT_GRID.square / BOLT_GRID.pitch,
  roundness: 0,
  staysInside: false,
};

/** One of B's pixels in the 1000-unit frame, `glow` of the way from its ink to its pulse colour. */
export interface Square {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly radius: number;
  readonly glow: number;
  readonly hue?: number | undefined;
}

const AT_REST: Motion = { name: "still", t: 0, amplitude: 0 };

// `current` reads the stroke position off a 5-unit grid, so its pulse steps as it was designed to.
const onStrokeGrid = (value: number) => Math.round(Math.min(1000, Math.max(0, value)) / 5) * 5;

/** How one of B's lit pixels moves, `n` counting them from the top left. */
export type DotMove = (cell: Cell, n: number) => CellMove;

/** B's pixels for `motion`, or at rest. A `DotMove` moves the lit pixels and leaves the gaps dark. */
export function drawBolt(
  shape: BoltShape = BOLT_SHAPE,
  motion: Motion | DotMove = AT_REST,
): Square[] {
  const moveDot = typeof motion === "function" ? motion : undefined;
  const active = typeof motion === "function" || motion.name === "still" ? AT_REST : motion;
  const k = shape.height / BOLT_GRID.height;
  const kx = (k * shape.width) / BOLT_GRID.width;
  const angle = (shape.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const unit = BOLT_GRID.pitch * Math.min(k, kx) * shape.fill;

  const cellAt = (i: number, j: number): Cell => {
    const frameX = BOLT_GRID.left + BOLT_GRID.pitch * i + BOLT_GRID.square / 2;
    const frameY = BOLT_GRID.top + BOLT_GRID.pitch * j + BOLT_GRID.square / 2;
    const y0 = (frameY - BOLT_GRID.centerY) * k;
    const x0 = (frameX - BOLT_GRID.centerX) * kx - y0 * shape.lean;
    const x = 500 + x0 * cos - y0 * sin;
    const y = 500 + x0 * sin + y0 * cos;
    const upright = -(onStrokeGrid(x) - 500) * sin + (onStrokeGrid(y) - 500) * cos;
    return {
      x,
      y,
      i,
      j,
      along: clamp01((y - 500) / shape.height + 0.5),
      // The original engine kept stroke positions in a Float32Array; `current`'s steps match it.
      stroke: Math.fround(clamp01((BOLT_GRID.centerY + upright / k - 165) / 670)),
      step: BOLT_GRID.pitch * k,
    };
  };

  const squares: Array<Square> = [];
  const add = (cell: Cell, move: CellMove, size: number) =>
    squares.push({
      x: cell.x - size / 2 + move.dx,
      y: cell.y - size / 2,
      size,
      radius: (size / 2) * shape.roundness,
      glow: move.glow,
      hue: move.hue,
    });

  for (const [n, { i, j }] of LIT_CELLS.entries()) {
    const cell = cellAt(i, j);
    const move = moveDot ? moveDot(cell, n) : moveCell(active, cell);
    if (move.presence < 0.03) continue;
    const size = unit * Math.min(move.presence * move.scale, move.presence > 0.99 ? move.scale : 1);
    if (size >= 0.5) add(cell, move, size);
  }

  if (active.amplitude <= 0 || !fillsGaps(active.name)) return squares;
  for (const gap of GAP_CELLS) {
    if (shape.staysInside && !gap.inOutline) continue;
    const cell = cellAt(gap.i, gap.j);
    const move = moveCell(active, cell);
    if (move.glow < 0.01 || move.presence < 0.03) continue;
    if (gap.density + move.glow * 0.6 <= bayer(gap.i, gap.j)) continue;
    add(cell, move, unit * move.presence * move.scale);
  }
  return squares;
}

/** B as one solid shape: its outline's cells merged into one rectangle per run along a row. */
export function drawBoltSilhouette() {
  const runs: Array<{ x: number; y: number; width: number; height: number }> = [];
  const { left, top, pitch, square, centerX, centerY } = BOLT_GRID;
  let previous: GridCell | undefined;
  for (const cell of OUTLINE_CELLS) {
    const run = runs.at(-1);
    if (run && previous && cell.j === previous.j && cell.i === previous.i + 1) run.width += pitch;
    else {
      runs.push({
        x: left + pitch * cell.i + square / 2 - pitch / 2 - centerX + 500,
        y: top + pitch * cell.j + square / 2 - pitch / 2 - centerY + 500,
        width: pitch,
        height: pitch,
      });
    }
    previous = cell;
  }
  return runs;
}
