import { expect } from "e2e";

import { run } from "./shell.ts";
import { environmentId, runPromise } from "./supaterm.ts";
import { NATIVE, test } from "./supaterm-mobile.ts";

// The Git menu shows 9 units, "…" and the last 8; each emoji straddles one cut.
const BRANCH = "feature/😀-long-branch-name-😀-in-git";

test(
  "The Git menu's branch title keeps whole characters at both cuts",
  NATIVE,
  async ({ supaterm, app, screen }) => {
    const project = await supaterm.project("demo");
    await runPromise(run("git", ["checkout", "--quiet", "-b", BRANCH], { cwd: project }));
    const { threadId } = await supaterm.thread({
      project,
      title: "Branch work",
      messages: ["first"],
    });
    await supaterm.open();
    if (supaterm.platform === "ios") {
      // The first launch after install groups the header's tools under one menu, whose Git
      // submenu has no branch title. A relaunch shows them apart; the keychain keeps the pairing.
      await app.clearState().catch(() => {});
      await supaterm.open();
      await screen.getByRole("button", "Filter threads").waitFor({ timeout: 240_000 });
    }
    // Opened by link: the menu is under test, not the list, and Android drops a row tap while
    // the list re-renders the row.
    const environment = await runPromise(environmentId(supaterm.origin));
    await supaterm.openLink(`threads/${environment}/${threadId}`);
    // The header adds its Terminal menu last, which moves Git controls; aim once it is in place.
    await screen.getByRole("button", "Terminal").first().waitFor({ timeout: 120_000 });
    await screen.getByRole("button", "Git controls").first().tap();
    const title = screen.getByText("-in-git", { exact: false }).first();
    await title.waitFor({ timeout: 30_000 });
    await app.screenshot("git-menu");
    // iOS reads the branch and its status as one element; Android reads the branch alone.
    await expect(title).toHaveText(/^feature\/…-in-git(, Clean)?$/);
  },
);
