import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CommandId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect } from "e2e";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

// A shell keeps an environment's 25 newest done threads; older ones come from search.
const NEWER_DONE = 25;

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());
const decodePairing = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.String })),
);

const markDone = Effect.fn("scenario.markDone")(
  function* (home: string, origin: string, threadIds: ReadonlyArray<string>) {
    const client = yield* rpcClient(home, origin);
    for (const threadId of threadIds) {
      yield* client["orchestration.dispatchCommand"]({
        type: "thread.mark-done",
        commandId: CommandId.make(yield* uuid),
        threadId: ThreadId.make(threadId),
      });
    }
  },
  Effect.scoped,
  Effect.provide(NodeCrypto.layer),
);

/** Turns the Linked environments beta on for both servers and links the first to the second. */
const linkEnvironments = Effect.fn("scenario.linkEnvironments")(function* (
  primaryOrigin: string,
  secondOrigin: string,
) {
  const primary = yield* rpcClient(SCENARIO_HOME, primaryOrigin);
  const second = yield* rpcClient(SECOND_HOME, secondOrigin);
  for (const client of [primary, second]) {
    yield* client["server.updateSettings"]({ patch: { linkedEnvironmentsEnabled: true } });
  }
  const pairing = yield* makeState(SECOND_HOME).cli(["auth", "pairing", "create", "--json"]);
  const { credential } = yield* decodePairing(pairing.stdout);
  yield* primary["peerLinks.link"]({
    url: secondOrigin,
    pairingCode: credential,
    access: "approval-required",
  });
}, Effect.scoped);

test(
  "The @ picker finds an older done thread on a linked machine",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("primary");
    const current = await supaterm.thread({ project, title: "Current work", messages: ["first"] });
    const server = startSecondServer(app.baseUrl ?? "");
    try {
      const { host, token } = await server.ready;
      await runPromise(linkEnvironments(app.baseUrl ?? "", host));
      const second = makeState(SECOND_HOME).state;
      const linkedProject = await second.project("linked");
      // Done first, so the newer ones push it out of the linked machine's shell.
      const titles = [
        "Ancient design notes",
        ...Array.from({ length: NEWER_DONE }, (_, index) => `Newer ${index + 1}`),
      ];
      const threadIds: Array<string> = [];
      for (const title of titles) {
        threadIds.push(
          (await second.thread({ project: linkedProject, title, messages: ["first"] })).threadId,
        );
      }
      await runPromise(markDone(SECOND_HOME, host, threadIds));

      await supaterm.open("/settings/connections");
      await screen.getByRole("button", "Connect an environment").tap();
      const dialog = screen.getByRole("dialog");
      await dialog.getByRole("button", "Address and code", { exact: true }).tap();
      await dialog.getByRole("textbox", "Host", { exact: true }).fill(host);
      await dialog.getByPlaceholder("PAIRCODE").fill(token);
      await dialog.getByRole("button", "Connect", { exact: true }).tap();
      await screen.getByRole("button", "List", { exact: true }).tap();
      await expect(screen.getByRole("button", "More actions for Scenario")).toBeVisible({
        timeout: 60_000,
      });

      await supaterm.open(current);
      await screen.getByRole("textbox").fill("@Ancient");
      const mention = screen.getByRole("option", "Ancient design notes Thread on Scenario", {
        exact: false,
      });
      try {
        await expect(mention).toBeVisible();
        await mention.tap();
        const chip = screen.getByRole("link", "Thread, Ancient design notes");
        await expect(chip).toBeVisible();
        await expect(chip).not.toHaveAttribute("data-state", "invalid");
      } finally {
        await app.screenshot("ancient-mention");
      }
    } finally {
      await server.stop();
    }
  },
);
