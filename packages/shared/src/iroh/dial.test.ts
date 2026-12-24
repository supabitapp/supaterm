import { DEFAULT_IROH_LOOKUP_URL, DEFAULT_IROH_RELAY_URLS } from "@supaterm/contracts/relay";
import { expect, it } from "vite-plus/test";
import { openIrohDoorway } from "./dial.ts";
import { createIrohHelperClient, type IrohHelperClient } from "./helperClient.ts";
import type { IrohCommand } from "./protocol.ts";

const address = `https://${"a".repeat(32)}.${"b".repeat(32)}.relay.supaterm.alt`;
const endpointId = "a".repeat(32) + "b".repeat(32);

/** Runs one helper at a time and starts the next once it exits, as every platform does. */
function helpers() {
  const sent: Array<IrohCommand> = [];
  let running: { readonly client: IrohHelperClient; readonly exit: () => void } | undefined;
  let started = 0;
  const helper = async () => {
    if (running) return running.client;
    const port = 40000 + started++;
    let exit = () => {};
    const client = createIrohHelperClient(
      ({ onEvent, onExit }) => {
        exit = onExit;
        return {
          send: (command) => {
            sent.push(command);
            if (command.type === "start") onEvent({ type: "ready", endpointId: "me" });
            if (command.type === "dial.open")
              onEvent({
                type: "dial.ready",
                id: command.id,
                origin: `http://127.0.0.1:${port}`,
              });
          },
          close: () => {},
        };
      },
      () => "dial",
    );
    running = { client, exit };
    return client;
  };
  return {
    helper,
    sent,
    die: () => {
      const { exit } = running!;
      running = undefined;
      exit();
    },
  };
}

it("follows what it learns about a host, and dials again once its helper dies", async () => {
  const { helper, sent, die } = helpers();
  const homeRelayUrl = DEFAULT_IROH_RELAY_URLS[1]!;
  let route: Parameters<typeof openIrohDoorway>[0]["route"] = () => undefined;
  const doorway = await openIrohDoorway({
    address,
    helper,
    route: () => route(),
    report: () => {},
  });
  expect(await doorway.prepare()).toBe("http://127.0.0.1:40000");
  expect(await doorway.prepare()).toBe("http://127.0.0.1:40000");
  route = () => ({ relayUrls: DEFAULT_IROH_RELAY_URLS, homeRelayUrl });
  expect(await doorway.prepare()).toBe("http://127.0.0.1:40000");
  expect(await doorway.prepare()).toBe("http://127.0.0.1:40000");
  die();
  await Promise.resolve();
  const reopened = await Promise.all([doorway.prepare(), doorway.prepare()]);
  expect(reopened).toEqual(["http://127.0.0.1:40001", "http://127.0.0.1:40001"]);
  const start = {
    type: "start",
    relayUrls: DEFAULT_IROH_RELAY_URLS,
    lookupUrl: DEFAULT_IROH_LOOKUP_URL,
  };
  const dial = {
    type: "dial.open",
    id: "dial",
    endpointId,
    relayUrls: DEFAULT_IROH_RELAY_URLS,
    byId: true,
  };
  const moved = { ...dial, homeRelayUrl };
  expect(sent).toEqual([start, dial, moved, start, moved]);
  die();
  await Promise.resolve();
  const reopening = expect(doorway.prepare()).rejects.toThrow("Relay doorway closed");
  await doorway.close();
  await reopening;
  expect(sent).toHaveLength(5);
});
