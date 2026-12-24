import { ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const decodeThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

test(
  "The agent starts when a new or restored worktree's setup script fails",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo", {
      "setup.cjs": `console.log("Installing dependencies");
console.log("Migrating the local database");
console.error("Error: The encryption key for existing local credentials is missing.");
process.exitCode = 1;`,
    });
    const { cli } = makeState(SCENARIO_HOME);
    const updateScripts = (command: string | null) =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl);
          yield* client["server.updateSettings"]({
            patch: {
              defaultProjectScripts:
                command === null
                  ? []
                  : [
                      {
                        id: "setup-worktree",
                        name: "Setup Worktree",
                        command,
                        icon: "configure",
                        runOnWorktreeCreate: true,
                        async: false,
                      },
                    ],
            },
          });
        }).pipe(Effect.scoped),
      );
    await using _defaults = { [Symbol.asyncDispose]: () => updateScripts(null) };
    await updateScripts("node setup.cjs");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl);
        yield* client.subscribeServerConfig({}).pipe(
          Stream.filter((event) => {
            const providers =
              event.type === "snapshot"
                ? event.config.providers
                : event.type === "providerStatuses"
                  ? event.payload.providers
                  : [];
            return providers.some(
              (provider) =>
                provider.instanceId === "devReplay" &&
                provider.models.some(({ slug }) => slug === "multi-turn"),
            );
          }),
          Stream.runHead,
        );
      }).pipe(Effect.scoped, Effect.timeout("30 seconds")),
    );

    const started = await runPromise(
      cli(
        [
          "thread",
          "start",
          project,
          "Review the demo",
          "--worktree",
          "main",
          "--provider",
          "devReplay",
          "--model",
          "multi-turn",
          "--wait",
          "--json",
        ],
        [0, 1],
      ),
    );
    const thread = decodeThread(started.stdout);
    await supaterm.open(thread);
    await screen.getByText("Review the demo", { exact: true }).last().waitFor();
    const failedSetup = screen.getByText("Worktree ready, setup script failed", { exact: true });
    await app.screenshot("new-worktree");
    await expect(failedSetup).toBeVisible();

    const worktreePath = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(SCENARIO_HOME, app.baseUrl);
        const { thread: projection } = yield* client["orchestration.getThreadProjection"](thread);
        if (!projection.worktreePath) throw new Error("The thread has no linked worktree");
        return projection.worktreePath;
      }).pipe(Effect.scoped),
    );
    await runPromise(run("git", ["worktree", "remove", "--force", worktreePath], { cwd: project }));
    await runPromise(
      cli(["thread", "send", thread.threadId, "Carry on", "--wait", "--json"], [0, 1]),
    );
    await screen.getByText("Carry on", { exact: true }).last().waitFor();
    await app.screenshot("restored-worktree");
    await expect(failedSetup).toBeVisible();
    await expect(screen.getByText("Couldn't set up restored workspace")).toHaveCount(0);
    await screen.getByRole("button", { name: "Details", exact: true }).click();
    await screen.getByText("The encryption key", { exact: false }).last().waitFor();
    await app.screenshot("restored-worktree-details");
  },
);
