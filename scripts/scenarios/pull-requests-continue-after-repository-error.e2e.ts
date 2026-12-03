import { writeFakeCli } from "@supaterm/provider-testing/fakeCli";
import { expect } from "e2e";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, runPromise, test, WEB } from "./supaterm.ts";

const HOST = "forgejo.scenario.invalid";

const forgejoCli = String.raw`
import { closeSync, openSync } from "node:fs";

const host = "${HOST}";
const args = process.argv.slice(2);
const user = { login: "scenario-user" };
if (args[0] === "login") {
  console.log(JSON.stringify([{ name: "scenario", url: "https://" + host, user: user.login, default: "true" }]));
  process.exit(0);
}
if (args[0] !== "api") process.exit(0);
const url = new URL(args.at(-1));
const repository = /^\/api\/v1\/repos\/(demo\/(?:steady|flaky))(\/pulls)?$/.exec(url.pathname);
const send = (body, status = 200) => {
  console.error("HTTP/1.1 " + status);
  console.log(JSON.stringify(body));
  // tea exits 0 and reports the HTTP status on stderr.
  process.exit(0);
};
if (url.pathname === "/api/v1/user") send(user);
if (!repository) send([]);
const [, name, pulls] = repository;
const repo = { full_name: name, permissions: { push: true, admin: true } };
if (!pulls) send(repo);
const flaky = name.endsWith("/flaky");
const page = Number(url.searchParams.get("page"));
if (flaky && page === 3) {
  let first = false;
  try {
    closeSync(openSync(new URL("./failed-older-page", import.meta.url), "wx"));
    first = true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (first) send({ message: "Temporarily unavailable" }, 503);
}
const count = flaky ? 125 : 200;
const start = (page - 1) * 50;
const rows = Array.from({ length: Math.max(0, Math.min(50, count - start)) }, (_, i) => {
  const number = start + i + 1;
  const date = new Date(Date.UTC(2026, 9, 1, 0, 0, -number)).toISOString();
  const branch = { ref: "main", sha: "a".repeat(40), repo };
  return {
    number, title: (flaky ? "Flaky" : "Steady") + " change " + number,
    body: null, html_url: "https://" + host + "/" + name + "/pulls/" + number,
    user, state: "open", merged: false, head: { ...branch, ref: "feature" }, base: branch,
    created_at: date, updated_at: date, closed_at: null, merged_at: null, labels: [],
  };
});
console.error("Link: <" + url.href + ">; rel=" + (start + rows.length < count ? "next" : "last"));
send(rows);
`;

test(
  "Loading older pull requests recovers a repository after a temporary error",
  WEB,
  async ({ supaterm, app, screen }) => {
    const seed = await supaterm.project("Pagination fixtures");
    writeFakeCli({ directory: `${SCENARIO_HOME}/bin`, name: "tea", source: forgejoCli });
    const { cli } = makeState(SCENARIO_HOME);
    for (const name of ["steady", "flaky"]) {
      // The server and its home outlive one attempt, so this attempt's clones sit by its seed.
      const repository = `${seed}/../${name}`;
      await runPromise(run("git", ["clone", "--quiet", seed, repository]));
      await runPromise(
        run("git", ["remote", "set-url", "origin", `https://${HOST}/demo/${name}.git`], {
          cwd: repository,
        }),
      );
      await runPromise(cli(["project", "add", repository]));
    }
    await supaterm.open(`/pull-requests?host=${HOST}`);
    await screen.getByText("Flaky change 1", { exact: true }).waitFor();
    await screen.getByText("Steady change 1", { exact: true }).waitFor();

    const more = screen.getByRole("button", "Load more pull requests");
    await more.tap();
    await screen.getByText("Steady change 101", { exact: true }).waitFor();
    await more.tap();
    await screen.getByText("Steady change 200", { exact: true }).waitFor();
    try {
      await expect(screen.getByText("Flaky change 125", { exact: true })).toBeVisible();
    } finally {
      await app.screenshot("older-pull-requests");
    }
  },
);
