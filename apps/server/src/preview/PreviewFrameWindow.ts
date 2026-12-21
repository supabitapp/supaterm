const MAX_FRAMES_IN_FLIGHT = 6;
const STALE_AFTER_MS = 2_000;
const FRAME_INTERVAL_MS = 33;
const FRAMES_TO_SWITCH = 2;
const FRAMES_TO_RAISE_QUALITY = 8;
const MOTION_PROFILES = [
  { scale: 0.5, quality: 50 },
  { scale: 0.35, quality: 40 },
  { scale: 0.25, quality: 35 },
  { scale: 0.2, quality: 30 },
] as const;

export type PreviewMotionProfile = (typeof MOTION_PROFILES)[number];
export const defaultMotionProfile = MOTION_PROFILES[0];

// Whether a viewer's link is fast: it carries a frame in less time than frames arrive, so
// several can be unacked without one waiting behind another. An empty message sent ahead of
// a frame on an idle link returns in the link's latency; what the frame takes beyond that is
// its transfer time. Any other link gets one frame at a time, as before this existed.
export const makePreviewFrameWindow = () => {
  let lastAckAt = Number.NEGATIVE_INFINITY;
  let latency = Number.POSITIVE_INFINITY;
  let fast = false;
  let contrary = 0;
  let profile = 0;
  let slowFrames = 0;
  let spareFrames = 0;
  const motionProfile = () => MOTION_PROFILES[profile]!;
  const inFlight: Array<
    | { readonly sentAt: number; readonly kind: "probe" }
    | {
        readonly sentAt: number;
        readonly kind: "frame";
        readonly motion: PreviewMotionProfile | null;
        readonly probed: boolean;
      }
  > = [];

  const forgetStale = (now: number) => {
    if (now - lastAckAt <= STALE_AFTER_MS) return;
    latency = Number.POSITIVE_INFINITY;
    fast = false;
    contrary = 0;
    profile = 0;
    slowFrames = 0;
    spareFrames = 0;
  };

  return {
    fast: () => fast,
    motionProfile,
    canSend: (now: number) => {
      forgetStale(now);
      if (inFlight.length === 0) return true;
      return fast && inFlight.filter((sent) => sent.kind !== "probe").length < MAX_FRAMES_IN_FLIGHT;
    },
    sent: (now: number, motion: PreviewMotionProfile | null) => {
      const probe = inFlight.length === 0;
      if (probe) inFlight.push({ sentAt: now, kind: "probe" });
      inFlight.push({ sentAt: now, kind: "frame", motion, probed: probe });
      return probe;
    },
    /** Which of the sent messages the viewer's ack answers. */
    acked: (now: number) => {
      const acked = inFlight.shift();
      if (acked === undefined) return undefined;
      forgetStale(now);
      lastAckAt = now;
      const roundTrip = now - acked.sentAt;
      if (acked.kind === "probe") {
        latency = roundTrip;
        return "probe" as const;
      }
      if (!Number.isFinite(latency)) return "frame" as const;
      const transfer = roundTrip - latency;
      if (acked.motion === motionProfile()) {
        slowFrames = acked.probed && transfer > FRAME_INTERVAL_MS ? slowFrames + 1 : 0;
        spareFrames = transfer < FRAME_INTERVAL_MS / 3 ? spareFrames + 1 : 0;
        if (slowFrames === FRAMES_TO_SWITCH && profile < MOTION_PROFILES.length - 1) {
          profile++;
          slowFrames = 0;
        } else if (spareFrames === FRAMES_TO_RAISE_QUALITY && profile > 0) {
          profile--;
          spareFrames = 0;
        }
      }
      // One frame does not decide: a late ack is not a slow link, and an empty message
      // whose ack was held up until its image arrived makes a slow link look fast.
      if (transfer <= FRAME_INTERVAL_MS === fast) {
        contrary = 0;
      } else if (++contrary >= FRAMES_TO_SWITCH) {
        fast = !fast;
        contrary = 0;
      }
      return "frame" as const;
    },
  };
};
