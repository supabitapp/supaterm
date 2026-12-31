import { FRAME_INTERVAL_MS } from "./PreviewFrameWindow.ts";

const SLOW_FRAMES_TO_STEP_DOWN = 3;
const TIMELY_FRAMES_TO_RETURN = 3;

const makeRetry = (initialWait: number, maxWait: number) => {
  let wait = initialWait;
  let at = 0;
  return {
    due: (now: number) => now >= at,
    postpone: (now: number) => {
      if (now - at > maxWait) wait = initialWait;
      at = now + wait;
      wait = Math.min(wait * 2, maxWait);
    },
    clear: () => {
      at = 0;
    },
  };
};

/**
 * What a host can encode as fast as frames arrive: motion at the page's full size, then smaller
 * motion, then none. Load comes and goes, so each step down can be undone after a growing wait.
 */
export const makePreviewVideoPace = (allowsFullSize: boolean) => {
  const fullSizeRetry = makeRetry(10_000, 300_000);
  const videoRetry = makeRetry(2_000, 30_000);
  let fullSize = allowsFullSize;
  let slowFrames = 0;
  let timelyFrames = 0;

  return {
    fullSize: () => fullSize,
    /** Motion that starts while page-size frames are being timed stays that size. */
    keepsPageSize: () => fullSize || timelyFrames > 0,
    canEncode: (now: number, pageSize: boolean) => {
      if (pageSize && !fullSize) {
        slowFrames = 0;
        videoRetry.clear();
      }
      return videoRetry.due(now);
    },
    /** Reports a delta frame. A keyframe always takes longer, so it says nothing of the rest. */
    encoded: (frame: {
      readonly startedAt: number;
      readonly endedAt: number;
      readonly pageSize: boolean;
      readonly captureMs: number | undefined;
    }) => {
      const encodeMs = frame.endedAt - frame.startedAt;
      slowFrames = encodeMs > FRAME_INTERVAL_MS ? slowFrames + 1 : 0;
      if (slowFrames === SLOW_FRAMES_TO_STEP_DOWN) {
        slowFrames = 0;
        (fullSize ? fullSizeRetry : videoRetry).postpone(frame.endedAt);
        fullSize = false;
        return;
      }
      if (!allowsFullSize || fullSize || !fullSizeRetry.due(frame.endedAt)) return;
      // Full size slows capture more than encoding, and smaller frames predict neither. Those a
      // page draws between motions are full size already, so timing them costs no resize.
      const timely =
        frame.pageSize &&
        frame.captureMs !== undefined &&
        frame.captureMs + encodeMs < FRAME_INTERVAL_MS;
      timelyFrames = timely ? timelyFrames + 1 : 0;
      if (timelyFrames < TIMELY_FRAMES_TO_RETURN) return;
      fullSize = true;
      timelyFrames = 0;
    },
  };
};
