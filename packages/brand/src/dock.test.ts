import { assert, describe, it } from "@effect/vitest";

import {
  bodySizeFor,
  makeLaunchIconFrames,
  placeInTile,
  tileScale,
  type LaunchIconLayers,
} from "./dock.ts";

const SIZE = 256;
// The icon's body in a 256px tile: 206px from 25px in, as macOS places it.
const BODY = 206;
// Premultiplied BGRA, as macOS bitmaps are.
const CLEAR = [0, 0, 0, 0] as const;
const KEY = [30, 28, 26, 255] as const;

const fill = (colour: readonly number[]) => {
  const bitmap = Buffer.alloc(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) bitmap.set(colour, i * 4);
  return bitmap;
};
const keycap = (): LaunchIconLayers => ({
  housing: fill(KEY),
  backlight: fill(CLEAR),
  key: fill(KEY),
  edge: fill(CLEAR),
});

// How much a frame brightens the icon over tile rows `from` to `to`.
const brightening = (frame: Uint8Array, icon: Uint8Array, from: number, to: number) => {
  let sum = 0;
  for (let o = from * SIZE * 4; o < to * SIZE * 4; o++) {
    if (o % 4 !== 3) sum += Math.max(0, (frame[o] ?? 0) - (icon[o] ?? 0));
  }
  return sum;
};
// B spans rows 65 to 179 of the tile. 0.38 s into the 1.9 s loop, the strike's front is halfway
// down it, about row 122.
const STRIKING = 0.38;

describe("makeLaunchIconFrames", () => {
  it("is the icon exactly once the glow is back, so the Dock's handoff does not jump", () => {
    const icon = fill(KEY);
    const frames = makeLaunchIconFrames(keycap(), SIZE, icon, "prod");

    frames.render(STRIKING, 0);

    assert.equal(Buffer.compare(frames.render(STRIKING, 1), icon), 0);
  });

  it("runs the strike down B: hot at its front, far brighter than B's lower half", () => {
    const icon = fill(KEY);
    const frame = makeLaunchIconFrames(keycap(), SIZE, icon, "prod").render(STRIKING, 0);
    // Per row: the whole glow swells with the strike, so the lower half brightens a little too.
    const front = brightening(frame, icon, 112, 126) / 14;
    const below = brightening(frame, icon, 150, 180) / 30;

    assert.isAbove(front, 5 * below);
    assert.isAbove(front, 5_000);
  });

  it("leaves B to the edge where the edge covers it", () => {
    const icon = fill(KEY);
    const frames = makeLaunchIconFrames({ ...keycap(), edge: fill(KEY) }, SIZE, icon, "prod");

    assert.equal(Buffer.compare(frames.render(STRIKING, 0), icon), 0);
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
