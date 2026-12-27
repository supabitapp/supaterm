import { expect, it } from "@effect/vitest";

import { makePreviewFrameWindow, MOTION_PROFILES } from "./PreviewFrameWindow.ts";

const FRAME_INTERVAL_MS = 33;

interface Link {
  readonly latencyMs: number;
  readonly transferMs: number;
  readonly motion?: boolean;
  readonly frameBytes?: number;
  /** Every nth ack arrives this much later. */
  readonly lateAck?: { readonly every: number; readonly ms: number };
}

// Offers a frame every 33 ms to a link that takes `transferMs` to carry each one and
// `latencyMs` to return its ack, the way the stream route does: send when the window allows,
// with an empty probe ahead on an idle link, otherwise keep only the newest frame.
const makeLink = (link: Link) => {
  const window = makePreviewFrameWindow();
  const acks: Array<{ readonly at: number; readonly image: boolean }> = [];
  let linkFreeAt = 0;
  let waiting = false;
  let now = 0;
  let sent = 0;
  let acked = 0;
  const transferMs = () => {
    if (!link.motion) return link.transferMs;
    const profile = MOTION_PROFILES[window.motionLevel()]!;
    return Math.ceil(link.transferMs * (profile.scale / MOTION_PROFILES[0].scale) ** 2);
  };
  const write = (probe: boolean) => {
    linkFreeAt = Math.max(linkFreeAt, now) + (probe ? 0 : transferMs());
    acked += 1;
    const late = link.lateAck && acked % link.lateAck.every === 0 ? link.lateAck.ms : 0;
    acks.push({
      at: Math.max(acks.at(-1)?.at ?? 0, linkFreeAt + link.latencyMs + late),
      image: !probe,
    });
  };
  const send = () => {
    sent += 1;
    const level = link.motion ? window.motionLevel() : null;
    if (window.beginFrame(now, level, link.frameBytes ?? 0)) write(true);
    write(false);
  };
  const deliverAcks = () => {
    while (acks.length > 0 && acks[0]!.at <= now) {
      acks.shift();
      window.acked(now);
    }
  };
  return {
    motionLevel: window.motionLevel,
    bitrate: window.bitrate,
    // `replyBacklog` is the most images a reply written at any moment would have waited
    // behind; one frame at a time, as before pipelining, makes it 1.
    stream: (ms: number) => {
      const until = now + ms;
      const sentBefore = sent;
      let mostInFlight = 0;
      let replyBacklog = 0;
      for (; now < until; now += 1) {
        deliverAcks();
        if (now % FRAME_INTERVAL_MS === 0) waiting = true;
        if (waiting && window.canSend(now)) {
          waiting = false;
          send();
        }
        mostInFlight = Math.max(mostInFlight, acks.filter((ack) => ack.image).length);
        const serializedAt = linkFreeAt;
        replyBacklog = Math.max(
          replyBacklog,
          serializedAt > now ? Math.ceil((serializedAt - now) / transferMs()) : 0,
        );
      }
      return { sent: sent - sentBefore, mostInFlight, replyBacklog };
    },
    idle: (ms: number) => {
      waiting = false;
      const until = now + ms;
      for (; now < until || now % FRAME_INTERVAL_MS !== 0; now += 1) deliverAcks();
    },
    change: (next: Link) => {
      link = next;
    },
  };
};

it("a fast link with a long round trip carries every frame instead of one per round trip", () => {
  const link = makeLink({ latencyMs: 200, transferMs: 2 });
  link.stream(1_000);
  // One frame per 202 ms round trip would be 50 frames; the page offers 303.
  expect(link.stream(10_000).sent).toBeGreaterThan(290);
});

it("a slow link carries one frame per round trip, as it did before", () => {
  const link = makeLink({ latencyMs: 10, transferMs: 320 });
  const streamed = link.stream(180_000);
  expect(streamed.mostInFlight).toBe(1);
  expect(streamed.replyBacklog).toBe(1);
  expect(link.motionLevel()).toBe(0);
  // One every 330 ms round trip from the first millisecond.
  expect(streamed.sent).toBe(546);
  link.idle(10_000);
  expect(link.stream(60_000).mostInFlight).toBe(1);
});

it("a link that gets slower goes back to one frame at a time once its acks say so", () => {
  const link = makeLink({ latencyMs: 80, transferMs: 2 });
  expect(link.stream(3_000).mostInFlight).toBeGreaterThan(2);
  link.change({ latencyMs: 80, transferMs: 320 });
  // Frames already sent queue; their late acks end it.
  link.stream(3_000);
  expect(link.stream(120_000).mostInFlight).toBe(1);
});

it("keeps motion quality when occasional late acknowledgements delay pipelined frames", () => {
  const link = makeLink({
    latencyMs: 200,
    transferMs: 20,
    lateAck: { every: 10, ms: 80 },
    motion: true,
  });
  for (let elapsed = 0; elapsed < 5_000; elapsed += 100) {
    link.stream(100);
    expect(link.motionLevel()).toBe(0);
  }
});

it("keeps the largest sustainable motion frames across reading pauses and recovers on a faster link", () => {
  const link = makeLink({ latencyMs: 150, transferMs: 110, motion: true });
  link.stream(5_000);
  const reduced = link.motionLevel();
  expect(MOTION_PROFILES[reduced]!.scale).toBe(0.25);
  expect(link.stream(5_000).sent).toBeGreaterThan(140);
  link.idle(3_000);
  link.stream(100);
  expect(link.motionLevel()).toBe(reduced);
  link.change({ latencyMs: 150, transferMs: 15, motion: true });
  link.stream(5_000);
  expect(link.motionLevel()).toBe(0);
});

it.each([
  { motionMs: 25, fullMs: 170 },
  { motionMs: 150, fullMs: 550 },
])("does not pipeline full frames when only motion fits ($motionMs ms)", ({ motionMs, fullMs }) => {
  const link = makeLink({ latencyMs: 60, transferMs: motionMs, motion: true });
  expect(link.stream(5_000).mostInFlight).toBeGreaterThan(1);
  link.idle(400);
  link.change({ latencyMs: 60, transferMs: fullMs });
  expect(link.stream(3_000).replyBacklog).toBe(1);
});

it("still measures a motion frame that takes longer than the idle timeout to arrive", () => {
  const link = makeLink({ latencyMs: 80, transferMs: 2_500, motion: true });
  link.stream(20_000);
  expect(link.motionLevel()).toBeGreaterThan(0);
});

it("fits video to what the link carries, and gives it back the full rate on a faster link", () => {
  // 40 kB in 128 ms is 2.5 Mbit/s; video takes four fifths of it.
  const link = makeLink({ latencyMs: 60, transferMs: 128, frameBytes: 40_000 });
  expect(link.bitrate()).toBe(4_000_000);
  link.stream(5_000);
  expect(link.bitrate()).toBe(2_000_000);
  link.idle(400);
  link.change({ latencyMs: 60, transferMs: 20, frameBytes: 40_000 });
  link.stream(1_000);
  expect(link.bitrate()).toBe(4_000_000);
});
