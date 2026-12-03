import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route as PullRequestsRoute } from "../../routes/_chat.pull-requests";

function matchedSearch(url: string) {
  const root = createRootRoute();
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const pullRequests = createRoute({
    getParentRoute: () => chat,
    path: "pull-requests",
    validateSearch: PullRequestsRoute.options.validateSearch,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([pullRequests])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  // useSearch reads matched-route search, which can differ from URL search.
  return router.matchRoutes(router.latestLocation).at(-1)?.search as
    | Record<string, unknown>
    | undefined;
}

describe("pull requests route search", () => {
  it("drops a q the URL parser turned into a number", () => {
    expect(matchedSearch("/pull-requests?q=4089")?.q).toBeUndefined();
    expect(matchedSearch("/pull-requests?q=true")?.q).toBeUndefined();
  });

  it("keeps a q that is text, including quoted digits", () => {
    expect(matchedSearch("/pull-requests?q=fix")?.q).toBe("fix");
    expect(matchedSearch("/pull-requests?q=%224089%22")?.q).toBe("4089");
  });

  it("drops an author or labels the URL parser turned into a number", () => {
    expect(matchedSearch("/pull-requests?author=4089")?.author).toBeUndefined();
    expect(matchedSearch("/pull-requests?labels=4089")?.labels).toBeUndefined();
  });

  it.each([
    ["surrogate pair", 199, "😀"],
    ["flag", 198, "🇺🇸"],
    ["joined emoji", 198, "👨‍👩‍👧‍👦"],
  ])(
    "cuts a long search, host, author, and label before a %s crossing the limit",
    (_, prefixLength, cluster) => {
      const q = "a".repeat(prefixLength);
      const host = "h".repeat(prefixLength);
      const author = "b".repeat(prefixLength);
      const label = "c".repeat(prefixLength);
      expect(
        matchedSearch(
          `/pull-requests?${new URLSearchParams({
            q: `${q}${cluster} rest`,
            host: `${host}${cluster}`,
            author: `${author}${cluster}`,
            labels: `${label}${cluster}`,
          })}`,
        ),
      ).toMatchObject({ q, host, author, labels: [label] });
    },
  );
});
