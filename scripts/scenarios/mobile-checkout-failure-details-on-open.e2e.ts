import { expect } from "e2e";

import { NATIVE_APPS } from "../e2e.config.ts";
import { makeState, runPromise } from "./supaterm.ts";
import { IOS, test } from "./supaterm-mobile.ts";

test(
  "Opening a thread on iOS soon after its checkout failed shows the worktree setup failure",
  IOS,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("failed-checkout", {
      "supaterm.json": JSON.stringify({ worktreeSparsePatternsPath: "missing-patterns.txt" }),
    });
    // A local simulator keeps the last run's pairing.
    await app.clearState().catch(() => {});
    // Load the app before the checkout fails: the server keeps a failed setup for 30 seconds.
    await supaterm.open();
    await screen.getByRole("button", "Filter threads").waitFor({
      timeout: 240_000,
    });
    const primary = makeState(NATIVE_APPS.ios.home, {
      SUPATERM_PORT: String(NATIVE_APPS.ios.serverPort),
    });
    await runPromise(
      primary.cli(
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
          "showcase",
          "--wait",
          "--json",
        ],
        [1],
      ),
    );
    await screen.getByText("Review the demo", { exact: false }).first().tap({ timeout: 10_000 });
    // The card lists its steps in the chat; the failed one is the checkout.
    await screen
      .getByText("Check out files", { exact: false })
      .first()
      .waitFor({ timeout: 30_000 });
    await app.screenshot("checkout-failure-on-open");
    await expect(screen.getByText("Worktree setup failed", { exact: false }).first()).toBeVisible();
  },
);
