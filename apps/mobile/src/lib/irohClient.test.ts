import { DEFAULT_IROH_LOOKUP_URL } from "@supaterm/contracts/relay";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

import { beginIrohDownload, sharedIrohClient, type IrohNativeModule } from "./irohClient";

const relayUrls = ["https://relay.example/"];

function setup() {
  const listeners = new Map<string, Set<(event: never) => void>>();
  const sent: Array<[session: number, command: unknown]> = [];
  const stopped: Array<number> = [];
  const downloads: Array<[number, boolean]> = [];
  let sessions = 0;
  let refuses = false;
  const native: IrohNativeModule = {
    addListener: (event, listener) => {
      const registered = listeners.get(event) ?? new Set();
      listeners.set(event, registered.add(listener));
      return { remove: () => registered.delete(listener) };
    },
    start: () => (refuses ? 0 : ++sessions),
    send: (session, command) => {
      sent.push([session, JSON.parse(command)]);
      return true;
    },
    stop: (session) => {
      stopped.push(session);
    },
    downloadChanged: (session, started) => {
      downloads.push([session, started]);
    },
  };
  const emit = (name: string, payload: object) => {
    for (const listener of listeners.get(name) ?? []) listener(payload as never);
  };
  return {
    client: sharedIrohClient(native),
    sent,
    stopped,
    downloads,
    event: (session: number, json: string) => emit("onEvent", { session, json }),
    exit: (session: number) => emit("onExit", { session }),
    refuse: (value: boolean) => {
      refuses = value;
    },
    listening: () => [...listeners.values()].reduce((count, set) => count + set.size, 0),
  };
}

describe("sharedIrohClient", () => {
  it("holds the transport only for saves through an open relay doorway", async () => {
    const { client, event, downloads } = setup();
    const dial = client().dial({ endpointId: "bb", relayUrls });
    const origin = "http://127.0.0.1:765";
    event(1, JSON.stringify({ type: "dial.ready", id: "1", origin }));
    await dial;
    expect(beginIrohDownload(`${origin}0/video`)).toBeUndefined();
    const release = beginIrohDownload(`${origin}/video`);
    event(1, JSON.stringify({ type: "dial.closed", id: "1" }));
    expect(beginIrohDownload(`${origin}/video`)).toBeUndefined();
    release?.();
    expect(downloads).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it("sends commands to its native session and hears only that session's events", async () => {
    const { client, sent, event } = setup();
    const started = client().start(relayUrls);
    event(2, JSON.stringify({ type: "ready", endpointId: "another session" }));
    event(1, JSON.stringify({ type: "added.by.a.newer.library" }));
    event(1, "not json");
    event(1, JSON.stringify({ type: "ready", endpointId: "aa" }));
    expect(await started).toBe("aa");

    const dial = client().dial({ endpointId: "bb", relayUrls });
    event(1, JSON.stringify({ type: "dial.ready", id: "1", origin: "http://127.0.0.1:7" }));
    expect((await dial).origin).toBe("http://127.0.0.1:7");
    expect(sent).toEqual([
      [1, { type: "start", relayUrls, lookupUrl: DEFAULT_IROH_LOOKUP_URL }],
      [1, { type: "dial.open", id: "1", endpointId: "bb", relayUrls }],
    ]);
  });

  it("replaces the client once the native side ends its session", async () => {
    const { client, sent, stopped, event, exit, listening } = setup();
    const first = client();
    const dial = first.dial({ endpointId: "bb", relayUrls });
    exit(2);
    expect(client()).toBe(first);

    exit(1);
    await expect(dial).rejects.toThrow("exited");
    await first.exited;
    expect(listening()).toBe(0);
    expect(stopped).toEqual([]);

    const second = client();
    expect(second).not.toBe(first);
    const started = second.start(relayUrls);
    event(1, JSON.stringify({ type: "ready", endpointId: "the ended session" }));
    event(2, JSON.stringify({ type: "ready", endpointId: "cc" }));
    expect(await started).toBe("cc");
    expect(sent.at(-1)).toEqual([
      2,
      { type: "start", relayUrls, lookupUrl: DEFAULT_IROH_LOOKUP_URL },
    ]);
  });

  it("stops its native session when the client is stopped", async () => {
    const { client, sent, stopped, listening } = setup();
    const first = client();
    first.stop();
    first.stop();
    await first.exited;
    expect(sent).toEqual([[1, { type: "stop" }]]);
    expect(stopped).toEqual([1]);
    expect(listening()).toBe(0);
    expect(client()).not.toBe(first);
  });

  it("hands out a dead client while the native side cannot start", async () => {
    const { client, sent, refuse, listening } = setup();
    refuse(true);
    const dead = client();
    await dead.exited;
    await expect(dead.start(relayUrls)).rejects.toThrow("exited");
    expect(sent).toEqual([]);
    expect(listening()).toBe(0);

    refuse(false);
    const live = client();
    expect(live).not.toBe(dead);
    expect(client()).toBe(live);
  });
});
