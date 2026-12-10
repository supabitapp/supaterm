/** The bolt on the app icon's screen, one character per LED. */
export const BOLT = [
  "......#######.",
  ".....#########",
  "....##########",
  "...###########",
  "...##########.",
  "..##########..",
  "..#########...",
  ".#########....",
  ".#########....",
  "#############.",
  "##############",
  "##############",
  "#############.",
  ".###########..",
  ".....######...",
  "....#######...",
  "....######....",
  "....#####.....",
  "...#####......",
  "...####.......",
  "...###........",
  "...##.........",
  "...#..........",
] as const;

export const BOLT_CELLS: ReadonlyArray<readonly [column: number, row: number]> = BOLT.flatMap(
  (row, r) => Array.from(row).flatMap((cell, c) => (cell === "#" ? [[c, r] as const] : [])),
);

export const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** How fast a thinking LED sparks, in radians a second. */
export const sparkRate = (column: number, row: number) => 1.5 + hash(row, column) * 2.5;

/** Where a thinking LED starts in its spark cycle, in radians. */
export const sparkPhase = (column: number, row: number) => hash(column, row) * 6.28;

/** A thinking LED's light `radians` into its spark cycle: dim, with one brief spark. */
export const sparkLevel = (radians: number) => 0.22 + 0.78 * Math.max(0, Math.sin(radians)) ** 12;

/** A thinking LED idles dim and sparks at its own pace, `t` seconds in. */
export const thinkingLevel = (column: number, row: number, t: number) =>
  sparkLevel(t * sparkRate(column, row) + sparkPhase(column, row));

/**
 * The thinking bolt on a launching app icon. A rainbow runs down the bolt, one turn of hue per
 * period over this many cells along the diagonal. At icon size the studio's dim thinking face
 * reads as an unlit icon, so LEDs dim only this share of the way.
 */
export const LAUNCH_ICON_THINKING = {
  huePeriodSeconds: 2.4,
  hueWavelengthCells: 14,
  dimming: 0.4,
} as const;
