import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./supaterm.ts";

const REPOSITORIES = [
  "a",
  "b",
  "c",
  "d",
  "services/e",
  "services/f",
  "services/g",
  "services/h",
  "services/i",
];

test(
  "A scheduled run's new worktree gets the project's nine tracked repositories",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("many-repos", {
      ".gitignore": "/a/\n/b/\n/c/\n/d/\n/services/\n",
    });
    const git = (cwd: string, ...args: ReadonlyArray<string>) =>
      runPromise(run("git", args, { cwd }));
    for (const name of REPOSITORIES) {
      const folder = `${project}/${name}`;
      await runPromise(
        FileSystem.FileSystem.pipe(
          Effect.flatMap((fs) => fs.makeDirectory(folder, { recursive: true })),
        ),
      );
      await git(folder, "init", "--quiet", "--initial-branch=main");
      await git(
        folder,
        "-c",
        "user.name=Scenario",
        "-c",
        "user.email=scenario@example.invalid",
        "commit",
        "--allow-empty",
        "--quiet",
        "-m",
        "Initial commit",
      );
    }

    // Automations outlive a run on the shared server, so a rerun needs a name of its own.
    const name = `Nightly sweep ${project.split("/").at(-2)}`;
    await supaterm.open("/automations");
    await screen.getByRole("button", /^New automation(?: on Scenario)?$/).tap();
    await screen.getByRole("textbox", "Name").fill(name);
    await screen.getByRole("textbox", "Prompt").fill("Look at every repository");
    await screen.getByRole("button", "Create automation").tap();
    await screen.getByRole("button", `Actions for ${name}`).tap();
    await screen.getByRole("menuitem", "Run now").tap();

    const runWorktree = async () => {
      const listed = (await git(project, "worktree", "list", "--porcelain")).stdout;
      return listed
        .split("\n")
        .filter((line) => line.startsWith("worktree "))
        .map((line) => line.slice("worktree ".length))
        .find((path) => path !== project);
    };
    await expect.poll(runWorktree, { timeout: 60_000 }).toBeTruthy();
    const worktree = (await runWorktree())!;
    // The root repository's worktree is the run's folder or sits inside it.
    const folder = (await git(worktree, "rev-parse", "--show-toplevel")).stdout.trim();
    await app.screenshot("scheduled-run-worktree");
    const exists = (path: string) =>
      runPromise(FileSystem.FileSystem.pipe(Effect.flatMap((fs) => fs.exists(path))));
    await expect.poll(() => exists(`${folder}/a/.git`), { timeout: 30_000 }).toBe(true);
  },
);
