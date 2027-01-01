import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { HtmlRenderReference } from "@supaterm/shared/htmlRender";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createHtmlRenderHeights } from "./htmlRenderHeights.ts";

const environmentId = EnvironmentId.make("environment");
const render: HtmlRenderReference = {
  attachmentId: "page",
  title: "Report",
  height: 886,
  heights: [
    [520, 1263],
    [640, 886],
    [728, 868],
  ],
};

function openPage(heights: ReturnType<typeof createHtmlRenderHeights>, width = 558) {
  const follow = heights.follow(environmentId, render);
  let shown = true;
  return {
    report: (height: number, byReader = false) => {
      follow({ width, height, byReader }, () => shown);
      vi.advanceTimersByTime(350);
      return heights.frameHeight(environmentId, render, width);
    },
    close: () => void (shown = false),
  };
}

describe("createHtmlRenderHeights", () => {
  afterEach(() => void vi.useRealTimers());

  it("replaces the sampled height at the reported width and the widths around it", () => {
    vi.useFakeTimers();
    const heights = createHtmlRenderHeights();
    expect(heights.frameHeight(environmentId, render, 557.76)).toBe(1263);
    openPage(heights).report(882);
    expect(
      [557.76, 570, 640].map((width) => heights.frameHeight(environmentId, render, width)),
    ).toEqual([882, 882, 886]);
  });

  it("keeps the known height while a page that scrolled back is still drawing", () => {
    vi.useFakeTimers();
    const heights = createHtmlRenderHeights();
    const first = openPage(heights);
    first.report(674);
    first.close();
    const seen: number[] = [];
    heights.subscribe(() => seen.push(heights.frameHeight(environmentId, render, 558)));
    const follow = heights.follow(environmentId, render);
    follow({ width: 558, height: 80, byReader: false }, () => true);
    vi.advanceTimersByTime(100);
    follow({ width: 558, height: 674, byReader: false }, () => true);
    vi.advanceTimersByTime(1000);
    expect(new Set(seen)).toEqual(new Set([674]));
  });

  it("stops a page that chases its frame, across reloads, until the reader resizes it", () => {
    vi.useFakeTimers();
    const heights = createHtmlRenderHeights();
    const page = openPage(heights);
    const chase = [416, 216, 416, 216, 416, 216, 416, 216].map((height) => page.report(height));
    expect(chase.slice(-3)).toEqual([416, 416, 416]);
    page.close();
    const reloaded = openPage(heights);
    expect([216, 500].map((height) => reloaded.report(height))).toEqual([416, 416]);
    expect(reloaded.report(300, true)).toBe(300);
  });

  it("holds a page that grows in steps and starts over at its tallest", () => {
    vi.useFakeTimers();
    const page = openPage(createHtmlRenderHeights());
    const loop = [116, 216, 316, 416, 516];
    const shown = [...loop, ...loop, ...loop].map((height) => page.report(height));
    expect(shown.slice(-4)).toEqual([516, 516, 516, 516]);
  });

  it("follows every open and close by the reader", () => {
    vi.useFakeTimers();
    const page = openPage(createHtmlRenderHeights());
    const toggles = [237, 737, 237, 737, 237, 737, 237, 737, 237];
    expect(toggles.map((height) => page.report(height, true))).toEqual(toggles);
  });
});
