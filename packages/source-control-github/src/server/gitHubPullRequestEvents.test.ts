import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as SourceControlRateLimit from "@supaterm/source-control-core/server/SourceControlRateLimit";

import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubPullRequestEvents from "./gitHubPullRequestEvents.ts";
import * as GitHubQuota from "./GitHubQuota.ts";
import { GitHubApiNotFoundError, GitHubApiResponseError } from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

const target = { host: "github.com", repository: "supabitapp/supaterm", number: 15 };

const sse = (...frames: ReadonlyArray<readonly [string, string]>) =>
  frames.map(([event, data]) => `event: ${event}\ndata: ${data}\n\n`).join("");

function fakeRest(
  subscribe: (
    count: number,
  ) => Effect.Effect<string, GitHubApiResponseError | GitHubApiNotFoundError>,
) {
  const posts: Array<unknown> = [];
  const deletes: Array<string> = [];
  const rest = GitHubRest.GitHubRest.of({
    withRepositoryAccount: (_input, effect) => effect,
    rest: (input) =>
      input.method === "DELETE"
        ? Effect.sync(() => {
            deletes.push(input.path);
            return { status: 204, headers: {}, body: "", truncated: false, invalidUtf8: false };
          })
        : Effect.suspend(() => {
            posts.push(input.body);
            return subscribe(posts.length);
          }).pipe(
            Effect.map((body) => ({
              status: 201,
              headers: {},
              body,
              truncated: false,
              invalidUtf8: false,
            })),
          ),
    credential: () =>
      Effect.succeed({ token: Redacted.make("user-token"), fingerprint: "user", source: "gh" }),
  });
  return { rest, posts, deletes };
}

const eventsOf = (rest: GitHubRest.GitHubRest["Service"], httpClient: HttpClient.HttpClient) =>
  GitHubPullRequestEvents.make.pipe(
    Effect.provideService(GitHubRest.GitHubRest, rest),
    Effect.provideService(HttpClient.HttpClient, httpClient),
  );

const subscription = (id: number) =>
  Effect.succeed(
    JSON.stringify({ id, events_url: `https://api.github.com/event-subscriptions/${id}/events` }),
  );

it.effect("keeps each subscription on its account across a login switch", () =>
  Effect.gen(function* () {
    const requests: Array<string> = [];
    const posts: Array<unknown> = [];
    let account = "first";
    let connections = 0;
    const answers = [
      () =>
        new Response(
          sse(
            ["com.github.pull_request.head.changed.v1", "{}"],
            ["github.stream.end", '{"outcome":"reconnect","reason":"shutdown"}'],
          ),
        ),
      () =>
        new Response(
          sse(["github.stream.end", '{"outcome":"subscription_ended","reason":"expired"}']),
        ),
      () => new Response(": heartbeat\n\n"),
    ];
    const httpClient = HttpClient.make((request) =>
      Effect.gen(function* () {
        requests.push(
          `${request.method} ${new URL(request.url).pathname} ${request.headers.authorization}`,
        );
        if (request.method === "POST") {
          if (request.body._tag !== "Uint8Array") return yield* Effect.die("Expected JSON");
          posts.push(JSON.parse(new TextDecoder().decode(request.body.body)));
          account = "second";
          const body = yield* subscription(posts.length);
          return HttpClientResponse.fromWeb(request, new Response(body, { status: 201 }));
        }
        return HttpClientResponse.fromWeb(
          request,
          request.method === "DELETE"
            ? new Response(null, { status: 204 })
            : answers[connections++]!(),
        );
      }),
    );
    const transport = GitHubRest.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, httpClient),
          Layer.succeed(
            GitHubCredentials.GitHubCredentials,
            GitHubCredentials.GitHubCredentials.of({
              get: (host, repository) =>
                Effect.sync(() => {
                  const login = repository === target.repository ? account : "default";
                  return { host, token: Redacted.make(login), fingerprint: login, source: "gh" };
                }),
              invalidate: () => Effect.void,
              invalidateAll: Effect.void,
            }),
          ),
          GitHubQuota.layer,
          SourceControlRateLimit.layer,
        ),
      ),
    );

    const events = yield* GitHubPullRequestEvents.make.pipe(Effect.provide(transport));
    const fiber = yield* events(target).pipe(Stream.take(4), Stream.runCount, Effect.forkChild);
    yield* TestClock.adjust("5 minutes");
    // An open per connection plus the head change.
    assert.equal(yield* Fiber.join(fiber), 4);

    assert.deepEqual(requests, [
      "POST /event-subscriptions Bearer first",
      "GET /event-subscriptions/1/events Bearer first",
      "GET /event-subscriptions/1/events Bearer first",
      "DELETE /event-subscriptions/1 Bearer first",
      "POST /event-subscriptions Bearer second",
      "GET /event-subscriptions/2/events Bearer second",
      "DELETE /event-subscriptions/2 Bearer second",
    ]);
    assert.deepEqual(posts[0], {
      resource_url: "https://github.com/supabitapp/supaterm/pull/15",
      event_types: [
        "com.github.pull_request.review.submitted.v1",
        "com.github.pull_request.head.changed.v1",
        "com.github.pull_request.state.changed.v1",
        "com.github.pull_request.merge_conflict.v1",
        "com.github.pull_request.check_suite.status.changed.v1",
      ],
    });
  }),
);

it.effect("gives up on a silent stream and deletes its subscription", () =>
  Effect.gen(function* () {
    const { rest, posts, deletes } = fakeRest(subscription);
    let connections = 0;
    // Answers, then never sends a byte, not even a keep-alive.
    const httpClient = HttpClient.make((request) =>
      Effect.sync(() => {
        connections += 1;
        return HttpClientResponse.fromWeb(request, new Response(new ReadableStream()));
      }),
    );
    const events = yield* eventsOf(rest, httpClient);
    const fiber = yield* events(target).pipe(Stream.runCount, Effect.forkChild);
    yield* TestClock.adjust("15 minutes");

    assert.equal(yield* Fiber.join(fiber), 7, "one catch-up read per connection");
    assert.equal(connections, 7);
    assert.equal(posts.length, 1);
    assert.deepEqual(deletes, ["event-subscriptions/1"]);
  }),
);

it.effect("leaves other hosts and refusals to polling", () =>
  Effect.gen(function* () {
    const httpClient = HttpClient.make(() => Effect.die("no stream without a subscription"));
    const signedIn = fakeRest(subscription);
    const enterprise = { ...target, host: "ghe.example.com" };
    assert.equal(
      yield* Stream.runCount((yield* eventsOf(signedIn.rest, httpClient))(enterprise)),
      0,
    );
    assert.equal(signedIn.posts.length, 0);

    const refused = fakeRest(() =>
      Effect.fail(
        new GitHubApiResponseError({
          host: "github.com",
          operation: "subscribePullRequestEvents",
          status: 403,
        }),
      ),
    );
    const events = yield* eventsOf(refused.rest, httpClient);
    assert.equal(yield* Stream.runCount(events(target)), 0);
    assert.equal(yield* Stream.runCount(events({ ...target, number: 16 })), 0);
    assert.equal(refused.posts.length, 1, "a refused account is not asked again for an hour");
    yield* TestClock.adjust("61 minutes");
    assert.equal(yield* Stream.runCount(events(target)), 0);
    assert.equal(refused.posts.length, 2);

    const missing = fakeRest(() =>
      Effect.fail(
        new GitHubApiNotFoundError({ host: "github.com", operation: "subscribePullRequestEvents" }),
      ),
    );
    const missingEvents = yield* eventsOf(missing.rest, httpClient);
    assert.equal(yield* Stream.runCount(missingEvents(target)), 0);
    assert.equal(yield* Stream.runCount(missingEvents(target)), 0);
    assert.equal(missing.posts.length, 1, "a pull request it cannot see is not asked again");
    assert.equal(yield* Stream.runCount(missingEvents({ ...target, number: 16 })), 0);
    assert.equal(missing.posts.length, 2, "other pull requests on the host still subscribe");
  }),
);
