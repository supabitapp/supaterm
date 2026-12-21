#!/usr/bin/env node
// A TCP proxy that behaves like a slow network path, run as its own process so its timers and the
// measured client's never share an event loop. One JSON command per stdin line, one JSON reply per
// stdout line. It delays bytes only; it never touches the machine's network settings.
// oxlint-disable effecttsgo/global-timers, effecttsgo/global-random -- a raw socket proxy whose per-packet timers must not pass through a fiber scheduler.
import * as NodeNet from "node:net";
import * as NodeReadline from "node:readline";

export interface LinkProfile {
  readonly rttMs: number;
  /** Shared by every connection, per direction. */
  readonly mbps: number;
  /** Chance that one 1460-byte segment is lost once. */
  readonly loss: number;
  /** Round trips before the client's first byte leaves: 1 for TCP, 2 with TLS 1.3, 0 in a tunnel. */
  readonly handshakeRtts: number;
}

export interface LinkEvent {
  readonly at: number;
  readonly connection: number;
  readonly what: string;
}

export interface LinkReading {
  readonly events: ReadonlyArray<LinkEvent>;
  readonly bytesUp: number;
  readonly bytesDown: number;
  readonly connections: number;
}

/** `hang` drops what a new connection sends, like an address nobody answers. */
type Reachability = "up" | "hang";

const SEGMENT = 1_460;
const INITIAL_WINDOW = 10;
const MIN_RTO_MS = 200;

const now = () => performance.timeOrigin + performance.now();

/** One direction of one connection: slow start, shared bandwidth, propagation, loss recovery. */
class Direction {
  private window = INITIAL_WINDOW;
  private inFlight = 0;
  private lastDelivery = 0;
  private readonly queue: Array<Buffer> = [];
  private readonly deliveries: Array<{ readonly time: number; readonly run: () => void }> = [];
  private ended = false;
  private readonly profile: LinkProfile;
  private readonly pipe: { freeAt: number };
  private readonly deliver: (chunk: Buffer) => void;
  private readonly finish: () => void;
  private readonly opensAt: number;

  constructor(
    profile: LinkProfile,
    pipe: { freeAt: number },
    deliver: (chunk: Buffer) => void,
    finish: () => void,
    opensAt: number,
  ) {
    this.profile = profile;
    this.pipe = pipe;
    this.deliver = deliver;
    this.finish = finish;
    this.opensAt = opensAt;
  }

  push(chunk: Buffer) {
    for (let at = 0; at < chunk.length; at += SEGMENT) {
      this.queue.push(chunk.subarray(at, at + SEGMENT));
    }
    this.pump();
  }

  end() {
    this.ended = true;
    this.pump();
  }

  private pump() {
    const wait = this.opensAt - now();
    if (wait > 0) {
      setTimeout(() => this.pump(), Math.ceil(wait));
      return;
    }
    while (this.queue.length > 0 && this.inFlight < this.window) {
      const segment = this.queue.shift()!;
      this.inFlight += 1;
      const startedAt = Math.max(now(), this.pipe.freeAt);
      this.pipe.freeAt = startedAt + (segment.length * 8) / (this.profile.mbps * 1_000);
      let arrivesAt = this.pipe.freeAt + this.profile.rttMs / 2;
      if (Math.random() < this.profile.loss) {
        // Segments behind the lost one trigger a fast retransmit; a tail loss waits out the timer.
        const recovery =
          this.queue.length >= 3
            ? this.profile.rttMs
            : Math.max(MIN_RTO_MS, this.profile.rttMs * 1.5) + this.profile.rttMs;
        arrivesAt += recovery;
        this.window = Math.max(INITIAL_WINDOW / 2, Math.floor(this.window / 2));
      }
      this.lastDelivery = Math.max(this.lastDelivery, arrivesAt);
      this.at(this.lastDelivery, () => this.deliver(segment));
      setTimeout(
        () => {
          this.inFlight -= 1;
          this.window += 1;
          this.pump();
        },
        this.lastDelivery - now() + this.profile.rttMs / 2,
      );
    }
    if (this.ended && this.queue.length === 0) {
      this.ended = false;
      this.lastDelivery = Math.max(this.lastDelivery, now() + this.profile.rttMs / 2);
      this.at(this.lastDelivery, this.finish);
    }
  }

  // One queue drained in order: separate timers with rounded delays can fire out of order.
  private at(time: number, run: () => void) {
    this.deliveries.push({ time, run });
    if (this.deliveries.length === 1) this.arm();
  }

  private arm() {
    setTimeout(
      () => {
        while (this.deliveries.length > 0 && this.deliveries[0]!.time <= now() + 0.5) {
          this.deliveries.shift()!.run();
        }
        if (this.deliveries.length > 0) this.arm();
      },
      Math.max(0, this.deliveries[0]!.time - now()),
    );
  }
}

const REQUEST_LINE = /^(GET|POST|OPTIONS|HEAD) (\S+) HTTP/;

function startLink(profile: LinkProfile, upstreamPort: number) {
  let reachability: Reachability = "up";
  let events: Array<LinkEvent> = [];
  let nextId = 0;
  let connections = 0;
  let bytesUp = 0;
  let bytesDown = 0;
  const up = { freeAt: 0 };
  const down = { freeAt: 0 };
  const open = new Map<
    number,
    { client: NodeNet.Socket; upstream?: NodeNet.Socket; socket: boolean; frozen: boolean }
  >();
  const note = (connection: number, what: string) => events.push({ at: now(), connection, what });

  const server = NodeNet.createServer({ noDelay: true }, (client) => {
    const id = ++nextId;
    connections += 1;
    note(id, "connect");
    client.on("error", () => client.destroy());
    if (reachability === "hang") {
      const held = { client, socket: false, frozen: true };
      open.set(id, held);
      client.resume();
      client.on("close", () => open.delete(id));
      return;
    }
    const upstream = NodeNet.connect({ port: upstreamPort, host: "127.0.0.1", noDelay: true });
    const entry = { client, upstream, socket: false, frozen: false };
    open.set(id, entry);
    let sawReply = false;
    const toServer = new Direction(
      profile,
      up,
      (chunk) => {
        if (!entry.frozen && !upstream.destroyed) upstream.write(chunk);
      },
      () => {
        if (!entry.frozen) upstream.end();
      },
      now() + profile.handshakeRtts * profile.rttMs,
    );
    const toClient = new Direction(
      profile,
      down,
      (chunk) => {
        if (entry.frozen || client.destroyed) return;
        if (!sawReply) {
          sawReply = true;
          note(id, "reply");
        }
        client.write(chunk);
      },
      () => {
        if (!entry.frozen) client.end();
      },
      0,
    );
    client.on("data", (chunk) => {
      if (entry.frozen) return;
      const request = REQUEST_LINE.exec(chunk.toString("latin1", 0, 400));
      if (request !== null) {
        const path = request[2]!.split("?", 1)[0]!;
        if (path === "/ws") entry.socket = true;
        sawReply = false;
        note(id, `${request[1]} ${path}`);
      }
      bytesUp += chunk.length;
      toServer.push(chunk);
    });
    upstream.on("data", (chunk) => {
      if (entry.frozen) return;
      bytesDown += chunk.length;
      toClient.push(chunk);
    });
    client.on("end", () => toServer.end());
    upstream.on("end", () => toClient.end());
    client.on("close", () => {
      open.delete(id);
      upstream.destroy();
    });
    upstream.on("error", () => client.resetAndDestroy());
  });

  return {
    server,
    commands: {
      reset: () => {
        events = [];
        bytesUp = 0;
        bytesDown = 0;
        connections = 0;
      },
      read: (): LinkReading => ({ events, bytesUp, bytesDown, connections }),
      /**
       * What a network change does: the open WebSocket goes silent with no close event, while idle
       * HTTP connections close, as Chromium flushes its pool when the address changes.
       */
      freeze: () => {
        for (const entry of open.values()) {
          if (entry.socket) entry.frozen = true;
          else entry.client.resetAndDestroy();
        }
      },
      drop: () => {
        for (const entry of open.values()) entry.client.resetAndDestroy();
      },
      hang: () => {
        reachability = "hang";
        for (const entry of open.values()) entry.client.resetAndDestroy();
      },
      up: () => {
        reachability = "up";
        for (const entry of open.values()) if (entry.frozen) entry.client.resetAndDestroy();
      },
    },
  };
}

export type LinkCommand = keyof ReturnType<typeof startLink>["commands"];

if (import.meta.main) {
  const { profile, upstreamPort } = JSON.parse(process.argv[2]!) as {
    profile: LinkProfile;
    upstreamPort: number;
  };
  const link = startLink(profile, upstreamPort);
  link.server.listen(0, "127.0.0.1", () => {
    const address = link.server.address() as NodeNet.AddressInfo;
    process.stdout.write(`${JSON.stringify({ port: address.port })}\n`);
  });
  const lines = NodeReadline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const reply = link.commands[line as LinkCommand]();
    process.stdout.write(`${JSON.stringify(reply ?? null)}\n`);
  });
  lines.on("close", () => process.exit(0));
}
