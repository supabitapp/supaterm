import { expect, it } from "@effect/vitest";

import { makePreviewVideoPace } from "./PreviewVideoPace.ts";

const makeHost = (allowsFullSize: boolean) => {
  const pace = makePreviewVideoPace(allowsFullSize);
  let now = 0;
  const offer = (pageSize: boolean, encodeMs: number, captureMs: number) => {
    now += 40;
    if (!pace.canEncode(now, pageSize)) return "image";
    pace.encoded({ startedAt: now, endedAt: now + encodeMs, pageSize, captureMs });
    return "video";
  };
  return {
    pace,
    /** Scrolls for a second, then draws a few small changes, until `seconds` have passed. */
    browse: (seconds: number, encodeMs: number, captureMs = 10) => {
      for (const until = now + seconds * 1_000; now < until;) {
        for (let i = 0; i < 25; i++) offer(pace.keepsPageSize(), encodeMs, captureMs);
        for (let i = 0; i < 4; i++) offer(true, encodeMs, captureMs);
      }
    },
    scroll: (seconds: number, encodeMs: number) =>
      Array.from({ length: seconds * 25 }, () => offer(pace.keepsPageSize(), encodeMs, 10)),
  };
};

it("returns to full size once a busy host has room for it again", () => {
  const host = makeHost(true);
  host.browse(1, 40);
  expect(host.pace.fullSize()).toBe(false);
  host.browse(7, 5);
  expect(host.pace.fullSize()).toBe(false);
  host.browse(4, 5);
  expect(host.pace.fullSize()).toBe(true);
});

it("stays at the smaller size while capturing full size takes too long", () => {
  const host = makeHost(true);
  host.browse(1, 40);
  host.browse(60, 20, 30);
  expect(host.pace.fullSize()).toBe(false);
});

it("sends images while even smaller motion is slow, and video again afterwards", () => {
  const host = makeHost(false);
  const slow = host.scroll(60, 40);
  expect(slow.filter((sent) => sent === "image").length).toBeGreaterThan(slow.length * 0.9);
  host.scroll(30, 5);
  expect(host.scroll(10, 5)).not.toContain("image");
});
