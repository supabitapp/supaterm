import { assert, describe, it } from "@effect/vitest";

import {
  bodySizeFor,
  keyGold,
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
const HOUSING = [40, 36, 34, 255] as const;
const KEY = [30, 28, 26, 255] as const;
const GOLD = [20, 170, 205, 255] as const;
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

function keycap(): LaunchIconLayers {
  return {
    housing: fill(HOUSING),
    backlight: fill(CLEAR),
    key: fill(KEY),
    gold: fill(CLEAR),
    legend: legendColumn(0.1, 0.9),
    edge: fill(CLEAR),
  };
}

// The icon as macOS renders it: here, the layers stacked, a little lighter than the stack.
const iconOf = (layers: LaunchIconLayers) => {
  const icon = Buffer.from(layers.key);
  for (let o = 0; o < icon.length; o += 4) {
    if (layers.legend[o + 3]) icon.set(LEGEND, o);
    for (let ch = 0; ch < 3; ch++) icon[o + ch] = Math.min(255, (icon[o + ch] ?? 0) + 6);
  }
  return icon;
};

const redAt = (bitmap: Uint8Array, x: number, at: number) =>
  bitmap[((TOP + Math.round(at * BODY)) * SIZE + x) * 4 + 2] ?? 0;
// The loop is 1.9 s: B waits dim at its end, and the front is a little past halfway at 0.38 s.
const WAITING = 1.85;
const STRIKING = 0.38;

describe("makeLaunchIconFrames", () => {
  it("is the icon exactly once the glow is back, so the Dock's handoff does not jump", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);

    frames.render(STRIKING, 0);

    assert.equal(Buffer.compare(frames.render(STRIKING, 1), icon), 0);
  });

  it("dims B while it waits for the strike and leaves the rest of the icon alone", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(WAITING, 0);

    assert.isBelow(redAt(frame, 128, 0.5), 0.5 * redAt(icon, 128, 0.5));
    assert.equal(redAt(frame, 40, 0.5), redAt(icon, 40, 0.5));
  });

  it("runs the strike down B: hot at the front, still dim below it", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(STRIKING, 0);

    assert.equal(redAt(frame, 128, 0.6), 255);
    assert.isBelow(redAt(frame, 128, 0.85), 0.5 * redAt(icon, 128, 0.85));
  });

  it("lights the key's gold edges as the front passes them", () => {
    const layers = { ...keycap(), gold: fill(GOLD) };
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(STRIKING, 0);

    assert.isAbove(redAt(frame, 40, 0.6), redAt(icon, 40, 0.6) + 100);
    assert.equal(redAt(frame, 40, 0.99), redAt(icon, 40, 0.99));
  });
});

describe("keyGold", () => {
  it("keeps the key's colourful pixels, in any hue, and drops its grey face", () => {
    const key = Buffer.from([...KEY, ...GOLD, 205, 170, 20, 255, ...CLEAR]);
    const gold = keyGold(key);

    assert.deepEqual([...gold.subarray(0, 4)], [...CLEAR]);
    assert.deepEqual([...gold.subarray(4, 8)], [...GOLD]);
    assert.deepEqual([...gold.subarray(8, 12)], [205, 170, 20, 255]);
    assert.deepEqual([...gold.subarray(12, 16)], [...CLEAR]);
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
