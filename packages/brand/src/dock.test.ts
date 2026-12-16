import { assert, describe, it } from "@effect/vitest";

import {
  bodySizeFor,
  makeLaunchIconFrames,
  placeInTile,
  SCAN_SECONDS,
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
const BACKLIGHT = [10, 60, 80, 255] as const;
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

const channelAt = (channel: number) => (bitmap: Uint8Array, x: number, at: number) =>
  bitmap[((TOP + Math.round(at * BODY)) * SIZE + x) * 4 + channel] ?? 0;
const blueAt = channelAt(0);
const redAt = channelAt(2);
// The band reaches B's left (x 60) at 0.36 s and its middle (x 128) at 0.75 s; B is clear of it
// at the start of each 1.5 s loop.
const BEFORE = 0.05;
const ON_LEFT = 0.36;
const ON_MIDDLE = 0.75;

describe("makeLaunchIconFrames", () => {
  it("is the icon exactly once the glow is back, so the Dock's handoff does not jump", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);

    frames.render(ON_MIDDLE, 0);

    assert.equal(Buffer.compare(frames.render(ON_MIDDLE, 1), icon), 0);
  });

  it("leaves B as it is until the band reaches it", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(BEFORE, 0);

    assert.equal(Buffer.compare(frame, icon), 0);
  });

  it("turns B toward white where the band is, and leaves the key alone", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(ON_MIDDLE, 0);

    assert.isAbove(blueAt(frame, 128, 0.5), blueAt(icon, 128, 0.5) + 150);
    assert.equal(blueAt(frame, 40, 0.5), blueAt(icon, 40, 0.5));
  });

  it("sweeps the band across B from its left", () => {
    const layers = { ...keycap(), legend: fill(LEGEND) };
    const icon = iconOf(layers);
    const frame = makeLaunchIconFrames(layers, SIZE, icon).render(ON_LEFT, 0);

    assert.isAbove(blueAt(frame, 60, 0.5), blueAt(icon, 60, 0.5) + 150);
    assert.equal(blueAt(frame, 200, 0.5), blueAt(icon, 200, 0.5));
  });

  it("swells the backlight behind B, most as the band leaves it", () => {
    const layers = { ...keycap(), backlight: fill(BACKLIGHT), key: fill(CLEAR) };
    const icon = iconOf(keycap());
    const frames = makeLaunchIconFrames(layers, SIZE, icon);
    const early = redAt(frames.render(BEFORE, 0), 40, 0.5);
    const late = redAt(frames.render(0.6 * SCAN_SECONDS, 0), 40, 0.5);

    assert.isAbove(early, redAt(icon, 40, 0.5));
    assert.isAbove(late, early + 10);
  });

  it("repeats every loop", () => {
    const layers = keycap();
    const icon = iconOf(layers);
    const frames = makeLaunchIconFrames(layers, SIZE, icon);
    const first = Buffer.from(frames.render(ON_MIDDLE, 0));

    assert.equal(Buffer.compare(frames.render(ON_MIDDLE + 2 * SCAN_SECONDS, 0), first), 0);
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
