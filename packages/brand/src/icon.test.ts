import { assert, describe, it } from "@effect/vitest";

import keycap from "../art/keycap.svg?raw";

import { recolorCoreHex, recolorHex } from "./channels.ts";
import { ICON_BOLT, KEYCAP_VIEW } from "./icon.ts";
import { drawBolt, BOLT_GRID } from "./bolt.ts";

function artSquares() {
  const reference = /<g id="B">[\s\S]*?xlink:href="#([^"]+)"/.exec(keycap)?.[1];
  const path = new RegExp(`<path id="${reference}" d="([^"]+)"`).exec(keycap)?.[1] ?? "";
  return [...path.matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)/g)].map(([, x, y, right]) => ({
    x: Number(x),
    y: Number(y),
    size: Number(right) - Number(x),
  }));
}

const byPosition = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.y - b.y || a.x - b.x;

describe("the icon's B", () => {
  it("is placed in the keycap art's own view", () => {
    const { x, y, size } = KEYCAP_VIEW;
    assert.include(keycap, `viewBox="${x} ${y} ${size} ${size}"`);
  });

  it("is the keycap art's B, pixel for pixel", () => {
    const scale = ICON_BOLT.height / BOLT_GRID.height;
    const drawn = drawBolt()
      .map((square) => ({
        x: ICON_BOLT.centerX + (square.x - 500) * scale,
        y: ICON_BOLT.centerY + (square.y - 500) * scale,
        size: square.size * scale,
      }))
      .toSorted(byPosition);
    const art = artSquares().toSorted(byPosition);

    assert.equal(drawn.length, art.length);
    drawn.forEach((square, index) => {
      const painted = art[index];
      assert.isDefined(painted);
      assert.approximately(square.x, painted?.x ?? 0, 0.3);
      assert.approximately(square.y, painted?.y ?? 0, 0.3);
      assert.approximately(square.size, painted?.size ?? 0, 0.05);
    });
  });
});

describe("recolorHex", () => {
  it("turns Latest's gold to each channel's, as the channels' icons were painted", () => {
    assert.equal(recolorHex("#FFE254", "nightly"), "#c854ff");
    assert.equal(recolorHex("#FFE254", "dev"), "#54e0ff");
    assert.equal(recolorHex("#FFE254", "prod"), "#ffe254");
  });

  it("leaves the keycap's greys alone, faintly blue ones too", () => {
    assert.equal(recolorHex("#222326", "nightly"), "#222326");
    assert.equal(recolorHex("#C6C7CC", "dev"), "#C6C7CC");
  });
});

describe("recolorCoreHex", () => {
  it("lifts Nightly's B, which an HSV turn leaves too dark to read on the key", () => {
    assert.equal(recolorCoreHex("#FFE254", "nightly"), "#d995ff");
  });

  it("matches recolorHex where the HSV turn already reads", () => {
    assert.equal(recolorCoreHex("#FFE254", "dev"), recolorHex("#FFE254", "dev"));
    assert.equal(recolorCoreHex("#FFE254", "prod"), recolorHex("#FFE254", "prod"));
  });
});
