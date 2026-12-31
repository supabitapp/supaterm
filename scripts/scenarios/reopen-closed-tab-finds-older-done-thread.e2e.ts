import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CommandId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect } from "e2e";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

// A shell keeps an environment's 25 newest done threads; older ones are paged in.
const NEWER_DONE = 25;

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

const markDone = Effect.fn("scenario.markDone")(
  function* (origin: string, threadIds: ReadonlyArray<string>) {
    const client = yield* rpcClient(SCENARIO_HOME, origin);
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

test(
  "Reopen Closed Tab returns to a tab of an older done thread",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo");
    const ancient = await supaterm.thread({
      project,
      title: "Ancient design notes",
      messages: ["Ancient work"],
    });
    const { thread } = makeState(SCENARIO_HOME);
    const newer = await runPromise(
      Effect.forEach(
        Array.from({ length: NEWER_DONE }, (_, index) => `Newer ${index + 1}`),
        (title) => thread({ project, title, messages: ["first"] }),
        { concurrency: 4 },
      ),
    );
    // Done first, so the newer ones push it out of the shell.
    await runPromise(
      markDone(app.baseUrl ?? "", [ancient.threadId, ...newer.map((thread) => thread.threadId)]),
    );

    await supaterm.open(ancient);
    await screen.getByText("Ancient work", { exact: true }).waitFor();
    await screen.getByRole("button", "Toggle right panel", { exact: true }).tap();
    await screen.getByRole("button", "Files F", { exact: true }).tap();
    const closeFiles = screen.getByRole("button", "Close Files", { exact: true });
    await closeFiles.tap();
    await closeFiles.waitFor({ state: "hidden" });

    await supaterm.open(newer.at(-1)!);
    await screen.getByText("first", { exact: true }).waitFor();
    // Stands in for a shell cache past its resume age limit (or a server update): the next
    // load takes a fresh snapshot, which leaves the older done thread out, while the closed
    // tab history survives in local storage.
    await browser.evaluate(
      () =>
        new Promise<null>((resolve, reject) => {
          const open = indexedDB.open("supaterm:connection-runtime");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction("shell", "readwrite");
            tx.objectStore("shell").clear();
            tx.oncomplete = () => {
              open.result.close();
              resolve(null);
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await browser.reload();
    await screen.getByText("first", { exact: true }).waitFor();

    await browser.keyboard.press("ControlOrMeta+Shift+T");
    try {
      await expect(screen.getByText("Ancient work", { exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(closeFiles).toBeVisible();
    } finally {
      await app.screenshot("after-reopen-closed-tab");
    }
  },
);
