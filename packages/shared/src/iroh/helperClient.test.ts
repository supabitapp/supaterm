import { DEFAULT_IROH_LOOKUP_URL } from "@supaterm/contracts/relay";
import { describe, expect, it } from "vite-plus/test";
import { createIrohHelperClient, IrohHelperError, IrohJoinError } from "./helperClient.ts";
import type { IrohCommand, IrohEvent } from "./protocol.ts";

function harness() {
  const sent: Array<IrohCommand> = [];
  let emit!: (event: IrohEvent) => void;
  let exit!: () => void;
  let closed = false;
  let next = 0;
  const client = createIrohHelperClient(
    ({ onEvent, onExit }) => {
      emit = onEvent;
      exit = onExit;
      return {
        send: (command) => {
          sent.push(command);
        },
        close: () => {
          closed = true;
        },
      };
    },
    () => `id-${++next}`,
  );
  return {
    client,
    sent,
    emit: (event: IrohEvent) => emit(event),
    exit: () => exit(),
    closed: () => closed,
  };
}

describe("createIrohHelperClient", () => {
  it("pairs each answer with the call that asked for it", async () => {
    const { client, sent, emit } = harness();
    const started = client.start(["https://relay.example/"]);
    expect(client.start(["https://other.example/"])).toBe(started);
    emit({ type: "ready", endpointId: "aa" });
    expect(await started).toBe("aa");

    const vias: Array<string | undefined> = [];
    const first = client.dial({ endpointId: "bb", relayUrls: ["https://relay.example/"] }, (via) =>
      vias.push(via),
    );
    const second = client.dial({
      endpointId: "cc",
      relayUrls: ["https://relay.example/"],
      directAddrs: ["10.0.0.2:7"],
    });
    emit({ type: "dial.ready", id: "id-2", origin: "http://127.0.0.1:2" });
    emit({ type: "dial.ready", id: "id-1", origin: "http://127.0.0.1:1" });
    expect([(await first).origin, (await second).origin]).toEqual([
      "http://127.0.0.1:1",
      "http://127.0.0.1:2",
    ]);
    emit({ type: "dial.path", id: "id-1", via: "relay" });
    emit({ type: "dial.path", id: "id-1", via: "direct" });
    emit({ type: "dial.path", id: "id-1", via: null });
    expect(vias).toEqual(["relay", "direct", undefined]);

    (await first).close();
    (await first).close();
    expect(sent).toEqual([
      { type: "start", relayUrls: ["https://relay.example/"], lookupUrl: DEFAULT_IROH_LOOKUP_URL },
      { type: "dial.open", id: "id-1", endpointId: "bb", relayUrls: ["https://relay.example/"] },
      {
        type: "dial.open",
        id: "id-2",
        endpointId: "cc",
        relayUrls: ["https://relay.example/"],
        directAddrs: ["10.0.0.2:7"],
      },
      { type: "dial.close", id: "id-1" },
    ]);
  });

  it("reports how offered words ended and lets them be cancelled", async () => {
    const { client, sent, emit } = harness();
    const offering = client.offer({ payload: "link", lookupUrl: "https://lookup.example/pkarr" });
    emit({ type: "pair.words", id: "id-1", words: "a-b-c-d", expiresInMs: 300_000 });
    const offer = await offering;
    expect(offer.words).toBe("a-b-c-d");
    offer.cancel();
    emit({ type: "pair.done", id: "id-1", outcome: "cancelled" });
    expect(await offer.outcome).toBe("cancelled");
    offer.cancel();
    expect(sent.filter((command) => command.type === "pair.cancel")).toHaveLength(1);
  });

  it("rejects a join with the reason the helper gave", async () => {
    const { client, emit } = harness();
    const joined = client.join({ words: "a b c d", lookupUrl: "u" });
    emit({ type: "pair.joined", id: "id-1", payload: "link" });
    expect(await joined.payload).toBe("link");
    const failed = client.join({ words: "a b c e", lookupUrl: "u" });
    emit({ type: "pair.failed", id: "id-2", reason: "not-found" });
    await expect(failed.payload).rejects.toEqual(new IrohJoinError({ reason: "not-found" }));
  });

  it("fails a call the helper refused and every open call when the helper exits", async () => {
    const { client, emit, exit } = harness();
    const refused = client.dial({ endpointId: "zz", relayUrls: ["https://relay.example/"] });
    emit({ type: "error", id: "id-1", command: "dial.open", message: "invalid endpoint id" });
    await expect(refused).rejects.toThrow("dial.open: invalid endpoint id");

    const vias: Array<string | undefined> = ["relay"];
    const open = client.dial({ endpointId: "aa", relayUrls: ["https://relay.example/"] }, (via) =>
      vias.push(via),
    );
    emit({ type: "dial.ready", id: "id-2", origin: "http://127.0.0.1:1" });
    await open;
    const pending = client.dial({ endpointId: "bb", relayUrls: ["https://relay.example/"] });
    const joining = client.join({ words: "a b c d", lookupUrl: "u" });
    exit();
    await expect(pending).rejects.toBeInstanceOf(IrohHelperError);
    await expect(joining.payload).rejects.toBeInstanceOf(IrohHelperError);
    await expect(client.dial({ endpointId: "cc", relayUrls: ["r"] })).rejects.toBeInstanceOf(
      IrohHelperError,
    );
    expect(vias).toEqual(["relay", undefined]);
    await client.exited;
  });

  it("refuses a helper that speaks another protocol version", async () => {
    const { client, emit, closed } = harness();
    const started = client.start(["https://relay.example/"]);
    emit({ type: "hello", protocol: 99, version: "9.9.9" });
    await expect(started).rejects.toThrow("Unsupported helper protocol 99");
    expect(closed()).toBe(true);
  });
});
