const MAX_FRAMES_IN_FLIGHT = 6;
const STALE_AFTER_MS = 2_000;
export const FRAME_INTERVAL_MS = 33;
const FRAMES_TO_SWITCH = 2;
const FRAMES_TO_RAISE_QUALITY = 8;
const FULL_FRAME_LEVEL = -1;
export const MOTION_PROFILES = [
  { scale: 0.5, quality: 50 },
  { scale: 0.35, quality: 40 },
  { scale: 0.25, quality: 35 },
  { scale: 0.2, quality: 30 },
] as const;

// Whether a viewer's link is fast: it carries a frame in less time than frames arrive, so
// several can be unacked without one waiting behind another. An empty message sent ahead of
// a frame on an idle link returns in the link's latency; what the frame takes beyond that is
// its transfer time. Any other link gets one frame at a time, as before this existed.
export const makePreviewFrameWindow = () => {
  let lastAckAt = Number.NEGATIVE_INFINITY;
  let latency = 0;
  let pipelineLevel: number | undefined;
  let contrary = 0;
  let motionLevel = 0;
  let slowFrames = 0;
  let spareFrames = 0;
  const inFlight: Array<
    | { readonly sentAt: number; readonly kind: "probe" }
    | {
        readonly sentAt: number;
        readonly kind: "frame";
        readonly level: number;
        readonly probed: boolean;
      }
  > = [];

  const adjustQuality = (transfer: number, probed: boolean) => {
    slowFrames = probed && transfer > FRAME_INTERVAL_MS ? slowFrames + 1 : 0;
    const current = MOTION_PROFILES[motionLevel]!;
    const larger = MOTION_PROFILES[motionLevel - 1];
    const fits =
      larger &&
      transfer * (larger.scale / current.scale) ** 2 * (larger.quality / current.quality) <
        FRAME_INTERVAL_MS;
    spareFrames = fits ? spareFrames + 1 : 0;
    if (slowFrames === FRAMES_TO_SWITCH && motionLevel < MOTION_PROFILES.length - 1) {
      motionLevel++;
      slowFrames = 0;
    } else if (spareFrames === FRAMES_TO_RAISE_QUALITY) {
      motionLevel--;
      spareFrames = 0;
    }
  };

  const forgetStale = (now: number) => {
    if (now - lastAckAt <= STALE_AFTER_MS) return;
    pipelineLevel = undefined;
    contrary = 0;
    if (inFlight.length > 0) return;
    slowFrames = 0;
    spareFrames = 0;
  };

  return {
    fast: () => pipelineLevel !== undefined,
    motionLevel: () => motionLevel,
    canSend: (now: number) => {
      forgetStale(now);
      if (inFlight.length === 0) return true;
      const level = pipelineLevel;
      if (level === undefined) return false;
      const frames = inFlight.filter((sent) => sent.kind === "frame");
      return frames.length < MAX_FRAMES_IN_FLIGHT && frames.every((frame) => frame.level >= level);
    },
    beginFrame: (now: number, level: number | null) => {
      const probe = inFlight.length === 0;
      if (probe) inFlight.push({ sentAt: now, kind: "probe" });
      inFlight.push({
        sentAt: now,
        kind: "frame",
        level: level ?? FULL_FRAME_LEVEL,
        probed: probe,
      });
      return probe;
    },
    /** Which of the sent messages the viewer's ack answers. */
    acked: (now: number) => {
      const acked = inFlight.shift();
      if (acked === undefined) return undefined;
      lastAckAt = now;
      const roundTrip = now - acked.sentAt;
      if (acked.kind === "probe") {
        latency = roundTrip;
        return "probe" as const;
      }
      const transfer = roundTrip - latency;
      if (acked.level === motionLevel) adjustQuality(transfer, acked.probed);
      // One frame does not decide: a late ack is not a slow link, and an empty message
      // whose ack was held up until its image arrived makes a slow link look fast.
      if (transfer <= FRAME_INTERVAL_MS === (pipelineLevel !== undefined)) {
        contrary = 0;
        if (pipelineLevel !== undefined) pipelineLevel = Math.min(pipelineLevel, acked.level);
      } else if (++contrary >= FRAMES_TO_SWITCH) {
        pipelineLevel = pipelineLevel === undefined ? acked.level : undefined;
        contrary = 0;
      }
      return "frame" as const;
    },
  };
};
