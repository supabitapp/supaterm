/// <reference lib="dom" />
import { expect } from "e2e";

import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./supaterm.ts";

test(
  "An open branch picker can find a branch the background fetch downloaded",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const project = await supaterm.project("demo", {
      "supaterm.json": JSON.stringify({ defaultThreadEnvMode: "local" }),
    });
    const upstream = `${project}-upstream.git`;
    const updater = `${project}-updater`;
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    await git("init", "--bare", "--initial-branch=main", upstream);
    await git("remote", "add", "origin", upstream);
    await git("push", "-u", "origin", "main");
    await git("clone", upstream, updater);

    await browser.addInitScript(() => {
      const refreshRequests = new Set<string>();
      const watched = new WeakSet<WebSocket>();
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === "string") {
          for (const request of [JSON.parse(data)].flat()) {
            if (request?.tag === "vcs.listRefs" && request.payload?.refresh === true) {
              refreshRequests.add(String(request.id));
            }
          }
        }
        if (!watched.has(this)) {
          watched.add(this);
          window.readSocketFrames(this, (frame) => {
            for (const response of [JSON.parse(frame)].flat()) {
              if (
                response?._tag === "Exit" &&
                response.exit?._tag === "Success" &&
                refreshRequests.has(String(response.requestId))
              ) {
                document.documentElement.dataset.refRefresh = "done";
              }
              if (response?._tag === "Chunk") {
                for (const value of response.values ?? []) {
                  if (value?._tag === "remoteUpdated" && value.remote?.hasUpstream) {
                    document.documentElement.dataset.refsRevision = String(
                      value.remote.refsRevision,
                    );
                  }
                }
              }
            }
          });
        }
        return send.call(this, data);
      };
    });

    await supaterm.open();
    await screen.getByRole("button", "New thread in demo", { exact: true }).first().tap();
    await browser.locator("html[data-refs-revision]").waitFor({ state: "attached" });
    await browser.locator('[role="combobox"][aria-label^="Branch:"]:visible').first().tap();
    await screen.getByRole("option", "main current").waitFor();
    await browser.locator('html[data-ref-refresh="done"]').waitFor({ state: "attached" });
    const fetchedBefore = await browser.evaluate(
      () => document.documentElement.dataset.refsRevision ?? null,
    );
    // Searched before the fetch, so only a reload of the open list can show the new branch.
    await screen.getByPlaceholder("Search refs...").fill("review-target");

    await git(
      "-C",
      updater,
      "-c",
      "user.name=Scenario",
      "-c",
      "user.email=scenario@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "Add review base",
    );
    await git("-C", updater, "push", "origin", "HEAD:main", "HEAD:review-target");
    // Supaterm pulls a clean default branch after the fetch, so only the refs revision shows it.
    await browser
      .locator(`html[data-refs-revision]:not([data-refs-revision="${fetchedBefore}"])`)
      .waitFor({ state: "attached", timeout: 55_000 });
    await git("show-ref", "--verify", "refs/remotes/origin/review-target");

    try {
      await expect(screen.getByRole("option", /^origin\/\s*review-target/)).toBeVisible();
    } finally {
      await app.screenshot("search-after-background-fetch");
    }
  },
);
