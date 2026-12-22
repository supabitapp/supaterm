import { ThreadId } from "@supaterm/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./supaterm.ts";

const decodeThread = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

test("supaterm.json actions run without being imported", WEB, async ({ supaterm, app, screen }) => {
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
  const start =
    "thread start --worktree main --provider devReplay --model multi-turn --wait --json";
  const thread = decodeThread(
    (await runPromise(cli([...start.split(" "), project, "Start"]))).stdout,
  );
  const { thread: projection } = await runPromise(
    rpcClient(SCENARIO_HOME, app.baseUrl).pipe(
      Effect.flatMap((client) => client["orchestration.getThreadProjection"](thread)),
      Effect.scoped,
    ),
  );
  const exists = (path: string) =>
    runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)));

  await supaterm.open(thread);
  await screen.getByRole("button", "Toggle terminal drawer").waitFor();
  await app.screenshot("thread-details");
  expect(await exists(`${projection.worktreePath}/setup-ran`)).toBe(true);
  await screen.getByRole("button", "Run Dev").waitFor();
  // The row shows its buttons on hover.
  await screen.getByRole("navigation", "Threads").getByText("Start", { exact: true }).hover();
  await screen.getByRole("button", "Mark thread as Done").tap();
  await expect.poll(() => exists(`${project}/clean-ran`)).toBe(true);
});
