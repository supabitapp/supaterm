export const AGENT_KEY_COUNT = 6;

export type ThreadStatus = "idle" | "working" | "unread" | "awaiting" | "error";
export type ActionKey = "fast" | "approve" | "decline" | "fork" | "mic" | "send";
/** An agent key by its position, 0 to 5, or one of the keys that act on the focused thread. */
export type DemoKey = number | ActionKey;
export type Voice = "idle" | "recording" | "transcribing";

export interface DemoThread {
  readonly status: ThreadStatus;
  /** When the thread entered `status`. */
  readonly since: number;
  /** How many turns it has finished, which picks how the next one ends. */
  readonly turns: number;
}

export interface Demo {
  readonly threads: ReadonlyArray<DemoThread>;
  /** The agent key whose thread is on screen. */
  readonly selected: number;
  readonly selectedAt: number;
  readonly voice: Voice;
  readonly voiceAt: number;
}

/** The colors Supaterm lights an agent key with, `0xrrggbb`. */
export const STATUS_COLORS: Readonly<Record<ThreadStatus, number>> = {
  idle: 0xffffff,
  working: 0x304ffe,
  unread: 0x00ff4c,
  awaiting: 0xff6d00,
  error: 0xff0033,
};

const WORK_MS = [8200, 11400, 14100, 9300, 12200, 15400] as const;
const ENDINGS: ReadonlyArray<ReadonlyArray<ThreadStatus>> = [
  ["unread", "awaiting"],
  ["awaiting", "unread", "unread"],
  ["unread", "unread", "awaiting"],
  ["awaiting", "unread"],
  ["unread", "error", "unread", "awaiting"],
  ["unread", "awaiting", "unread"],
];
const TRANSCRIBE_MS = 1400;
// How long something waits before the stand-in user deals with it.
const NOTICE_MS = 3400;
const REST_MS = 5200;

export function createDemo(now: number): Demo {
  const thread = (status: ThreadStatus, age: number, turns: number): DemoThread => ({
    status,
    since: now - age,
    turns,
  });
  return {
    threads: [
      thread("working", 1500, 0),
      thread("unread", 0, 1),
      thread("awaiting", 900, 1),
      thread("idle", 0, 0),
      thread("working", 3000, 0),
      thread("error", 0, 2),
    ],
    selected: 0,
    selectedAt: now,
    voice: "idle",
    voiceAt: now,
  };
}

const withThread = (demo: Demo, index: number, status: ThreadStatus, now: number): Demo => ({
  ...demo,
  threads: demo.threads.map((thread, i) =>
    i === index
      ? { status, since: now, turns: thread.turns + (thread.status === "working" ? 1 : 0) }
      : thread,
  ),
});

/** Ends the turns and the transcription that are due at `now`. */
export function advance(demo: Demo, now: number): Demo {
  let next = demo;
  demo.threads.forEach((thread, index) => {
    if (thread.status !== "working" || now - thread.since < WORK_MS[index]!) return;
    const endings = ENDINGS[index]!;
    const ending = endings[thread.turns % endings.length]!;
    // A reply is seen as it lands when its thread is the one on screen.
    next = withThread(
      next,
      index,
      ending === "unread" && index === demo.selected ? "idle" : ending,
      now,
    );
  });
  if (next.voice === "transcribing" && now - next.voiceAt >= TRANSCRIBE_MS) {
    next = { ...next, voice: "idle", voiceAt: now };
  }
  return next;
}

/** What pressing `key` does, as the same key does in Supaterm. */
export function press(demo: Demo, key: DemoKey, now: number): Demo {
  if (typeof key === "number") {
    const opened = { ...demo, selected: key, selectedAt: now };
    return demo.threads[key]!.status === "unread" ? withThread(opened, key, "idle", now) : opened;
  }
  const focused = demo.threads[demo.selected]!.status;
  switch (key) {
    case "approve":
      return focused === "awaiting" ? withThread(demo, demo.selected, "working", now) : demo;
    case "decline":
      return focused === "awaiting" ? withThread(demo, demo.selected, "idle", now) : demo;
    case "send":
      return focused === "idle" || focused === "error"
        ? withThread(demo, demo.selected, "working", now)
        : demo;
    case "fork": {
      const spare = demo.threads.findIndex(
        (thread, i) => i !== demo.selected && thread.status === "idle",
      );
      return spare < 0 ? demo : withThread(demo, spare, "working", now);
    }
    case "mic":
      if (demo.voice === "transcribing") return demo;
      return {
        ...demo,
        voice: demo.voice === "idle" ? "recording" : "transcribing",
        voiceAt: now,
      };
    case "fast":
      return demo;
  }
}

/**
 * The key a person at the keyboard would press next, or null while nothing has waited long enough.
 * It keeps the demo moving until a visitor takes over.
 */
export function nextMove(demo: Demo, now: number): DemoKey | null {
  const waited = (thread: DemoThread, ms: number) => now - thread.since >= ms;
  const focused = demo.threads[demo.selected]!;
  if (now - demo.selectedAt < 1100) return null;
  if (focused.status === "awaiting" && waited(focused, NOTICE_MS)) return "approve";
  if (focused.status === "error" && waited(focused, NOTICE_MS)) return "send";
  for (const status of ["awaiting", "error", "unread"] as const) {
    const index = demo.threads.findIndex(
      (thread) => thread.status === status && waited(thread, NOTICE_MS),
    );
    if (index >= 0 && index !== demo.selected) return index;
  }
  if (focused.status === "idle" && waited(focused, REST_MS)) return "send";
  const rested = demo.threads.findIndex(
    (thread) => thread.status === "idle" && waited(thread, REST_MS * 2),
  );
  return rested >= 0 && rested !== demo.selected ? rested : null;
}
