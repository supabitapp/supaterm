import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const decodeThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: Schema.String })),
);

test(
  "Deleting the last thread removes its confirmed worktree",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    const title = "Worktree thread";
    const git = async (...args: string[]) =>
      (await runPromise(run("git", args, { cwd: project }))).stdout.trim();
    const start = (model: string) =>
      runPromise(
        makeState(SCENARIO_HOME).cli([
          "thread",
          "start",
          project,
          "Start",
          "--title",
          title,
          "--worktree",
          "main",
          "--provider",
          "devReplay",
          "--model",
          model,
          "--wait",
          "--json",
        ]),
      );
    const started = await start("default").catch((error: unknown) => {
      if (!String(error).includes("Model default is not advertised by provider devReplay.")) {
        throw error;
      }
      return start("showcase");
    });
    const worktree = (await git("worktree", "list", "--porcelain"))
      .split("\n")
      .filter((line) => line.startsWith("worktree "))[1]
      ?.slice("worktree ".length);
    if (!worktree) throw new Error("The thread has no linked worktree");

    // Convert the project checkout to a bare repository in place and repair the existing link.
    await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const metadata = `${project}/.git`;
        for (const entry of yield* fs.readDirectory(metadata)) {
          yield* fs.rename(`${metadata}/${entry}`, `${project}/${entry}`);
        }
        yield* fs.remove(metadata, { recursive: true });
      }),
    );
    await git("--git-dir=.", "config", "core.bare", "true");
    await git("--git-dir=.", "worktree", "repair", worktree);

    // Automatic cleanup on delete skips the question this scenario answers.
    const setCleanupOnDelete = (worktreeOnDelete: boolean) =>
      runPromise(
        Effect.scoped(
          Effect.flatMap(rpcClient(SCENARIO_HOME, app.baseUrl ?? ""), (client) =>
            client["server.updateSettings"]({ patch: { storageCleanup: { worktreeOnDelete } } }),
          ),
        ),
      );
    await setCleanupOnDelete(false);
    const worktreeExists = () =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(worktree)));
    try {
      await supaterm.open(decodeThread(started.stdout));
      await screen.getByRole("button", `Thread actions for ${title}`).tap();
      await screen.getByRole("menuitem", "Delete", { exact: true }).tap();
      const dialog = screen.getByRole("alertdialog");
      await dialog.getByText(`Delete thread "${title}"?`, { exact: false }).waitFor();
      await dialog.getByRole("button", "Confirm", { exact: true }).tap();
      await dialog.getByText("Delete the worktree too?", { exact: false }).waitFor();
      await dialog.getByRole("button", "Confirm", { exact: true }).tap();

      const failure = screen.getByText("Failed to delete worktree", { exact: true });
      await expect
        .poll(async () => (await failure.isVisible()) || !(await worktreeExists()))
        .toBe(true);
      await app.screenshot("after-deleting-the-bare-project-worktree");
    } finally {
      await setCleanupOnDelete(true);
    }
    expect(await worktreeExists()).toBe(false);
    const registered = (await git("--git-dir=.", "worktree", "list", "--porcelain"))
      .split("\n")
      .includes(`worktree ${worktree}`);
    expect(registered).toBe(false);
  },
);
