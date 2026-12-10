import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import type { IrohCommand, IrohEvent } from "@supaterm/shared/iroh/protocol";
import { expect, it } from "vite-plus/test";
import { findPairingLink, PAIRING_WORDS_FAILURE_MESSAGES } from "./pairingWords.ts";

function helper(answer: (command: IrohCommand) => ReadonlyArray<IrohEvent> | "exit") {
  return createIrohHelperClient(
    ({ onEvent, onExit }) => ({
      send: (command) => {
        const answers = answer(command);
        queueMicrotask(() => (answers === "exit" ? onExit() : answers.forEach(onEvent)));
      },
      close: () => {},
    }),
    () => "join",
  );
}

it.each([
  {
    name: "returns the pairing link the words unlock",
    onJoin: [{ type: "pair.joined", id: "join", payload: "https://host/pair#token=t" }],
    expected: { _tag: "Joined", pairingUrl: "https://host/pair#token=t" },
  },
  {
    name: "names the reason the helper gave",
    onJoin: [{ type: "pair.failed", id: "join", reason: "used" }],
    expected: { _tag: "Failed", reason: "used" },
  },
  {
    name: "reads a transport that went away as this app's failure",
    onJoin: "exit",
    expected: { _tag: "Failed", reason: "unavailable" },
  },
] as const)("$name", async ({ onJoin, expected }) => {
  const client = helper((command) =>
    command.type === "start" ? [{ type: "ready", endpointId: "aa" }] : onJoin,
  );
  expect(await findPairingLink(client, "amber lake fern moss")).toEqual(expected);
});

it("gives every failure a message of its own", () => {
  const messages = Object.values(PAIRING_WORDS_FAILURE_MESSAGES);
  expect(messages.every((message) => message.length > 0)).toBe(true);
  expect(new Set(messages).size).toBe(messages.length);
});
