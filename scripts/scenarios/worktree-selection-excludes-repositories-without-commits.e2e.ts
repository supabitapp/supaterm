import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, runPromise, test, WEB } from "./supaterm.ts";

test(
  "The worktree checklist excludes a repository that has no commits",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const folder = await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const workspaces = path.join(SCENARIO_HOME, "workspaces");
        yield* fs.makeDirectory(workspaces, { recursive: true });
        const folder = yield* fs.makeTempDirectory({ directory: workspaces, prefix: "services-" });
        const api = path.join(folder, "api");
        const scratch = path.join(folder, "scratch");
        yield* fs.makeDirectory(api);
        yield* fs.makeDirectory(scratch);
        yield* fs.writeFileString(
          path.join(folder, "supaterm.json"),
          '{"defaultThreadEnvMode":"worktree"}',
        );
        yield* run("git", ["init", "--quiet", "--initial-branch=main"], { cwd: api });
        yield* run("git", ["init", "--quiet", "--initial-branch=main"], { cwd: scratch });
        yield* run(
          "git",
          [
            "-c",
            "user.name=Scenario",
            "-c",
            "user.email=scenario@example.invalid",
            "commit",
            "--quiet",
            "--allow-empty",
            "-m",
            "Initial commit",
          ],
          { cwd: api },
        );
        return folder;
      }),
    );
    await runPromise(makeState(SCENARIO_HOME).cli(["project", "add", folder]));

    await supaterm.open();
    await screen.getByRole("button", /^Repositories in the new worktree/).click();
    await screen.getByRole("menuitemcheckbox", "api").waitFor();
    await app.screenshot("default-repositories");
    await expect(
      browser.locator('[role="menuitemcheckbox"][aria-checked="true"]').getByText("scratch"),
    ).toBeHidden();
  },
);
