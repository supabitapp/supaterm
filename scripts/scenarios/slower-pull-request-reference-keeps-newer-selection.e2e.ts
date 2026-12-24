/// <reference lib="dom" />
import { ProjectSnapshot } from "@supaterm/contracts/project";
import type {
  PullRequestDetail,
  PullRequestActivity,
  PullRequestPreview,
} from "@supaterm/contracts/pullRequest";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { environmentId, makeState, runPromise, test, WEB } from "./supaterm.ts";

test(
  "An earlier pull request lookup leaves the newer link selected",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    // The server keeps "no remote" for a minute once it reads a project without one, so the
    // remote is written before `git init` rather than added after the project is registered.
    const workspace = await supaterm.project("Release", {
      ".git/config": '[remote "origin"]\n\turl = https://github.com/scenario/release.git\n',
    });
    const origin = app.baseUrl!;
    const environment = await runPromise(environmentId(origin));
    const issued = await runPromise(
      makeState(SCENARIO_HOME).cli(["auth", "session", "issue", "--token-only"]),
    );
    const readProject = () =>
      runPromise(
        HttpClient.execute(
          HttpClientRequest.get(`${origin}/api/projects`).pipe(
            HttpClientRequest.bearerToken(issued.stdout.trim()),
          ),
        ).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(ProjectSnapshot)),
          Effect.map(({ projects }) =>
            projects.find((candidate) => candidate.workspaceRoot === workspace)!,
          ),
          Effect.provide(FetchHttpClient.layer),
        ),
      );
    // A reference opens in the app only once the client knows the project's repository.
    await expect.poll(async () => (await readProject()).repositoryIdentity ?? null).not.toBeNull();
    const project = await readProject();
    const detail = {
      provider: SourceControlProviderKind.make("github"),
      projectId: project.id,
      projectTitle: project.title,
      workspaceRoot: workspace,
      repository: "scenario/release",
      number: 40,
      title: "Release verification",
      body: "Compare #41 with #42.",
      url: "https://github.com/scenario/release/pull/40",
      author: null,
      state: "open",
      isDraft: false,
      mergeability: "unknown",
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      headBranch: "release",
      baseBranch: "main",
      createdAt: "2026-09-01T00:00:00Z",
      updatedAt: "2026-09-01T00:00:00Z",
      mergedAt: null,
      closedAt: null,
      reviewers: [],
      labels: [],
      checks: [],
      mergeCapabilities: { merge: false, squash: false, rebase: false },
      capabilities: {
        diff: false,
        comment: true,
        search: true,
        reactions: true,
        actions: [],
        mergeMethods: [],
        review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
        reviewers: { request: false, listCandidates: false },
      },
      viewerPermissions: {
        actions: [],
        comment: false,
        resolve: false,
        verdicts: [],
        requestReviewers: false,
      },
    } satisfies PullRequestDetail;
    await browser.addInitScript((detail) => {
      const firstLookup = Promise.withResolvers<void>();
      document.addEventListener("release-first-pull-request-lookup", () => firstLookup.resolve());
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        const request: {
          _tag: string;
          tag: string;
          id: string;
          payload?: { number?: number };
        } | null = typeof data === "string" ? JSON.parse(data) : null;
        const number = request?.payload?.number;
        if (request?._tag !== "Request" || (number !== 40 && number !== 41 && number !== 42)) {
          return send.call(this, data);
        }
        const title = number === 41 ? "First release review" : "Second release review";
        const url = "https://github.com/" + detail.repository + "/pull/" + number;
        const reply = (value: unknown) =>
          queueMicrotask(() =>
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  _tag: "Exit",
                  requestId: request.id,
                  exit: { _tag: "Success", value },
                }),
              }),
            ),
          );
        if (request.tag === "pullRequests.preview") {
          const preview: PullRequestPreview = {
            number,
            title,
            url,
            projectId: detail.projectId,
            repository: detail.repository,
            author: null,
            isDraft: false,
            state: "open",
            createdAt: detail.createdAt,
          };
          if (number === 41) {
            document.documentElement.dataset.firstPullRequestLookup = "pending";
            void firstLookup.promise.then(() => reply(preview));
          } else {
            reply(preview);
          }
          return;
        }
        if (request.tag === "pullRequests.detail") {
          return reply(number === detail.number ? detail : { ...detail, number, title, url });
        }
        if (request.tag === "pullRequests.checks") return reply(null);
        if (request.tag === "pullRequests.activity") {
          return reply({
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            reviewThreads: [],
            commits: [],
          } satisfies PullRequestActivity);
        }
        return send.call(this, data);
      };
    }, detail);
    const query = new URLSearchParams({
      repository: detail.repository,
      number: String(detail.number),
      selectedProjectId: project.id,
      selectedEnvironmentId: environment,
      selectedHost: new URL(detail.url).host,
    });
    await supaterm.open(`/pull-requests?${query}`);
    await screen.getByRole("link", "#41", { exact: true }).tap();
    await browser.locator('html[data-first-pull-request-lookup="pending"]').waitFor();
    await screen.getByRole("link", "#42", { exact: true }).tap();
    const second = screen.getByRole("heading", "Second release review", { exact: true });
    await second.waitFor();
    await browser.evaluate(() => {
      document.dispatchEvent(new Event("release-first-pull-request-lookup"));
      return null;
    });
    await app.screenshot("pull-request-panel-after-both-lookups");
    expect(await browser.evaluate(() => new URLSearchParams(location.search).get("number"))).toBe(
      "42",
    );
  },
);
