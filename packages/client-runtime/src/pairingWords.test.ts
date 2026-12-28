import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import type { IrohCommand, IrohEvent } from "@supaterm/shared/iroh/protocol";
import { expect, it } from "vite-plus/test";
import { findPairingLink } from "./pairingWords.ts";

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

it("uses only the lookup in the invitation and learns its relays there", async () => {
  const commands: IrohCommand[] = [];
  const client = helper((command) => {
    commands.push(command);
    return command.type === "start"
      ? [{ type: "ready", endpointId: "aa" }]
      : [{ type: "pair.failed", id: "join", reason: "not-found" }];
  });
  const words = "amber lake fern moss";
  expect(await findPairingLink(client, `${words} @https://bad.example/#secret`)).toEqual({
    _tag: "Failed",
    reason: "invalid-words",
  });
  await findPairingLink(client, `${words} @https://my-lookup.example/Pair-A`);
  expect(commands).toEqual([
    expect.objectContaining({ type: "start", relayUrls: [] }),
    {
      type: "pair.join",
      id: "join",
      words: "amber-lake-fern-moss",
      lookupUrl: "https://my-lookup.example/Pair-A",
    },
  ]);
});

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
