import { expect, it, vi } from "vite-plus/test";

import { startShimmerSteps } from "./work-shimmer-steps";

const FRAME_MS = 17;
const SWEEP_MS = 1_350;
const PAUSE_MS = 1_450;

it("finishes each sweep on time when timers only fire on display frames", () => {
  using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const fakeSetTimeout = globalThis.setTimeout;
  using _frames = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    callback: () => void,
    delay = 0,
  ) => {
    const now = vi.getMockedSystemTime()?.getTime() ?? 0;
    return fakeSetTimeout(callback, Math.ceil((now + delay) / FRAME_MS) * FRAME_MS - now);
  }) as typeof setTimeout);
  const values: number[] = [];
  const stop = startShimmerSteps({ setValue: (value) => values.push(value) });
  const valuesDuring = (ms: number) => {
    vi.advanceTimersByTime(ms);
    return values.splice(0);
  };

  const sweep = valuesDuring(SWEEP_MS + FRAME_MS);
  expect(sweep.at(-1)).toBe(1);
  expect(sweep).toEqual(sweep.toSorted((a, b) => a - b));
  expect(valuesDuring(PAUSE_MS - FRAME_MS * 2)).toEqual([]);
  expect(valuesDuring(SWEEP_MS + FRAME_MS * 2).at(-1)).toBe(1);

  stop();
  expect(vi.getTimerCount()).toBe(0);
});
