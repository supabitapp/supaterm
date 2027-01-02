import { DEFAULT_IROH_LOOKUP_URL } from "@supaterm/contracts/relay";
import { createLogger } from "react-native-nitro-loggerkit";
import { createMemoryTransport } from "react-native-nitro-loggerkit/memory";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

import { observeSocket } from "../connection/diagnostics";
import { Connection, Sockets } from "../native/nativeWebSocketClient";
import { configureDiagnosticLog } from "./diagnosticLog";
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

// Before any transport session, which every later probe would name.
describe("socket diagnostics over the native socket", () => {
  it("exports one bounded probe summary without frame, host or close text", async () => {
    const transport = createMemoryTransport();
    const logger = createLogger({ level: "trace", transports: [{ transport }] });
    const listeners = new Map<string, (event: never) => void>();
    const id = 7;
    const sockets = new Sockets({
      connect: () => id,
      sendText: () => {},
      sendBinary: () => {},
      close: () => {},
      addListener: (event, listener) => {
        listeners.set(event, listener);
        return { remove: () => listeners.delete(event) };
      },
    });
    const emit = (event: string, payload: object) => listeners.get(event)?.(payload as never);
    const socket = new Connection(sockets, "ws://host/ws");
    const observe = observeSocket("private environment", socket);
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      configureDiagnosticLog(logger, "info");
      emit("open", { id });
      observe({
        type: "probe",
        generation: 4,
        routeKind: "relay",
        route: "direct",
        trigger: "short-resume",
        budgetMs: 15000,
        checksHost: false,
      });
      observe({ type: "probe-sent" });
      emit("message", { id, text: "private message", receivedAtMs: 500 });
      emit("message", { id, data: new Uint8Array([42]), receivedAtMs: 1000 });
      observe({ type: "finished", outcome: "answered" });
      emit("close", { id, code: 1000, reason: "private reason", wasClean: true });
      await logger.flush();
      const records = transport
        .getRecords()
        .map(({ message, attributes }) => [message, attributes]);
      expect(records).toEqual([
        [
          "probe.finished",
          {
            environment: 1,
            socket: expect.any(Number),
            generation: 4,
            routeKind: "relay",
            route: "direct",
            trigger: "short-resume",
            outcome: "answered",
            hostCheck: "skipped",
            budgetMs: 15000,
            sentMs: expect.any(Number),
            durationMs: expect.any(Number),
            frames: 2,
            maxDispatchMs: 500,
          },
        ],
        ["socket.close", { environment: 1, socket: expect.any(Number), code: 1000 }],
      ]);
    } finally {
      clock.mockRestore();
      configureDiagnosticLog(undefined, "info");
      await logger.close();
    }
  });
});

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
