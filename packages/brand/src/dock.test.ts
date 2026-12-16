import { assert, describe, it } from "@effect/vitest";

import {
  bodySizeFor,
  CURRENT_SECONDS,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconLayers,
} from "./dock.ts";

const SIZE = 256;
// The icon's body in a 256px tile: 206px from 25px in, as macOS places it.
const TOP = 25;
const BODY = 206;
// Premultiplied BGRA, as macOS bitmaps are.
const CLEAR = [0, 0, 0, 0] as const;
const KEY = [30, 28, 26, 255] as const;
const LEGEND = [20, 180, 210, 255] as const;

const fill = (colour: readonly number[]) => {
  const bitmap = Buffer.alloc(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) bitmap.set(colour, i * 4);
  return bitmap;
};
// A column of B down the middle of the body, from `from` to `to` of its height.
const legendColumn = (from: number, to: number) => {
  const bitmap = fill(CLEAR);
  for (let y = TOP + Math.round(from * BODY); y < TOP + Math.round(to * BODY); y++) {
    for (let x = 120; x < 136; x++) bitmap.set(LEGEND, (y * SIZE + x) * 4);
  }
  return bitmap;
};

const keycap = (): LaunchIconLayers => ({ legend: legendColumn(0.1, 0.9), edge: fill(CLEAR) });

// The icon as macOS renders it: here, B on the key, a little lighter than the layers.
const iconOf = ({ legend }: LaunchIconLayers) => {
  const icon = fill(KEY);
  for (let o = 0; o < icon.length; o += 4) {
    if (legend[o + 3]) icon.set(LEGEND, o);
    for (let ch = 0; ch < 3; ch++) icon[o + ch] = Math.min(255, (icon[o + ch] ?? 0) + 6);
  }
  return icon;
};

const blueAt = (bitmap: Uint8Array, x: number, at: number) =>
  bitmap[((TOP + Math.round(at * BODY)) * SIZE + x) * 4] ?? 0;
// The pulse lights B's column 0.3 of the way down the body at 0.3 s, and halfway down at 1.2 s.
const HIGH = 0.3;
const LOW = 0.5;
const AT_HIGH = 0.3;
const AT_LOW = 1.2;

describe("makeLaunchIconFrames", () => {
  it("is the icon exactly once the glow is back, so the Dock's handoff does not jump", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);

    frames.render(AT_HIGH, 0);

    assert.equal(Buffer.compare(frames.render(AT_HIGH, 1), icon), 0);
  });

  it("runs the pulse down B, turning it toward white where it is", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);
    const early = Buffer.from(frames.render(AT_HIGH, 0));
    const late = frames.render(AT_LOW, 0);

    assert.isAbove(blueAt(early, 128, HIGH), blueAt(icon, 128, HIGH) + 150);
    assert.equal(blueAt(early, 128, LOW), blueAt(icon, 128, LOW));
    assert.isAbove(blueAt(late, 128, LOW), blueAt(icon, 128, LOW) + 150);
    assert.equal(blueAt(late, 128, HIGH), blueAt(icon, 128, HIGH));
  });

  it("leaves everything but B alone, and B where the edge covers it", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(AT_HIGH, 0);
    const covered = makeLaunchIconFrames({ ...layers, edge: fill(KEY) }, SIZE, icon);

    assert.equal(blueAt(frame, 40, HIGH), blueAt(icon, 40, HIGH));
    assert.equal(Buffer.compare(covered.render(AT_HIGH, 0), icon), 0);
  });

  it("repeats every loop", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);
    const first = Buffer.from(frames.render(AT_LOW, 0));

    assert.equal(Buffer.compare(frames.render(AT_LOW + 2 * CURRENT_SECONDS, 0), first), 0);
  });
});

describe("placeInTile", () => {
  it("puts the body on whole pixels of a larger tile and averages it down", () => {
    assert.equal(tileScale(256), 1);
    assert.equal(tileScale(128), 2);
    assert.equal(bodySizeFor(128, 2), BODY);

    const tile = placeInTile(Buffer.alloc(BODY * BODY * 4, 255), BODY, 128, 2);
    const alphaAt = (y: number) => tile[(y * 128 + 64) * 4 + 3];

    // The body starts 25px into the 256px tile: half of row 12 at 128px, all of row 13.
    assert.equal(alphaAt(11), 0);
    assert.equal(alphaAt(12), 128);
    assert.equal(alphaAt(13), 255);
    assert.equal(alphaAt(115), 128);
    assert.equal(alphaAt(116), 0);
  });
});
