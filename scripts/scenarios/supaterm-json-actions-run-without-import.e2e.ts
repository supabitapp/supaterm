import { ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const decodeThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

test(
  "supaterm.json actions run once approved, with no import",
  WEB,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo", {
      "supaterm.json": JSON.stringify({
        scripts: [
          { name: "Setup", command: "touch setup-ran", runOnWorktreeCreate: true, async: false },
          { name: "Clean", command: 'touch "$SUPATERM_PROJECT_ROOT/clean-ran"', runOnDone: true },
          { name: "Dev", command: "echo ready" },
        ],
      }),
    });
    const { cli } = makeState(SCENARIO_HOME);
    const args =
      "thread start --worktree main --provider devReplay --model multi-turn --wait --json";
    const start = async (prompt: string) => {
      const { stdout } = await runPromise(cli([...args.split(" "), project, prompt]));
      const thread = decodeThread(stdout);
      const { thread: projection } = await runPromise(
        rpcClient(SCENARIO_HOME, app.baseUrl).pipe(
          Effect.flatMap((client) => client["orchestration.getThreadProjection"](thread)),
          Effect.scoped,
        ),
      );
      return { ...thread, setupRan: () => exists(`${projection.worktreePath}/setup-ran`) };
    };
    const exists = (path: string) =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)));

    const first = await start("Start");
    expect(await first.setupRan()).toBe(false);
    await supaterm.open(first);
    await screen.getByRole("button", "Toggle terminal drawer").waitFor();
    await app.screenshot("thread-details");
    await expect(screen.getByRole("button", "Run Dev")).toBeVisible();

    // The row shows its buttons on hover.
    await screen.getByRole("navigation", "Threads").getByText("Start", { exact: true }).hover();
    await screen.getByRole("button", "Mark thread as Done").tap();
    await screen.getByText("touch setup-ran").waitFor();
    await app.screenshot("approval");
    expect(await exists(`${project}/clean-ran`)).toBe(false);
    await screen.getByRole("button", "Always run").tap();
    await expect.poll(() => exists(`${project}/clean-ran`)).toBe(true);

    const second = await start("Again");
    expect(await second.setupRan()).toBe(true);
  },
);
