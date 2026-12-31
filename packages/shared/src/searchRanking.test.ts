import { describe, expect, it } from "vite-plus/test";

import {
  insertRankedSearchResult,
  rankByName,
  scoreQueryMatch,
  scoreSubsequenceMatch,
} from "./searchRanking.ts";

describe("scoreQueryMatch", () => {
  it("treats boundary matches as stronger than generic contains matches", () => {
    const boundaryScore = scoreQueryMatch({
      value: "gh-fix-ci",
      query: "fix",
      exactBase: 0,
      prefixBase: 10,
      boundaryBase: 20,
      includesBase: 30,
      boundaryMarkers: ["-"],
    });
    const containsScore = scoreQueryMatch({
      value: "highfixci",
      query: "fix",
      exactBase: 0,
      prefixBase: 10,
      boundaryBase: 20,
      includesBase: 30,
      boundaryMarkers: ["-"],
    });

    expect(boundaryScore).not.toBeNull();
    expect(containsScore).not.toBeNull();
    expect(boundaryScore!).toBeLessThan(containsScore!);
  });

  it("finds a boundary at a later occurrence of the query", () => {
    const scoreAtBoundary = (value: string, query: string, boundaryMarkers: string[]) =>
      scoreQueryMatch({
        value,
        query,
        exactBase: 0,
        boundaryBase: 20,
        includesBase: 30,
        boundaryMarkers,
      });

    expect(scoreAtBoundary("prefix-pre", "pre", ["-"])).toBe(20 + 7 * 2 + 7);
    expect(scoreAtBoundary("foo--bar", "bar", ["--"])).toBe(20 + 5 * 2 + 5);
  });
});

describe("scoreSubsequenceMatch", () => {
  it("scores tighter subsequences ahead of looser ones", () => {
    const compact = scoreSubsequenceMatch("ghfixci", "gfc");
    const spread = scoreSubsequenceMatch("github-fix-ci", "gfc");

    expect(compact).not.toBeNull();
    expect(spread).not.toBeNull();
    expect(compact!).toBeLessThan(spread!);
  });
});

describe("insertRankedSearchResult", () => {
  it("keeps the best-ranked candidates within the limit", () => {
    const ranked = [
      { item: "b", score: 20, tieBreaker: "b" },
      { item: "d", score: 40, tieBreaker: "d" },
    ];

    insertRankedSearchResult(ranked, { item: "a", score: 10, tieBreaker: "a" }, 2);
    insertRankedSearchResult(ranked, { item: "c", score: 30, tieBreaker: "c" }, 2);

    expect(ranked.map((entry) => entry.item)).toEqual(["a", "b"]);
    insertRankedSearchResult(ranked, { item: "b-better", score: 20, tieBreaker: "a" }, 2);

    expect(ranked.map((entry) => entry.item)).toEqual(["a", "b-better"]);
  });
});

describe("rankByName", () => {
  it.each([
    ["Build Box", "Build Box"],
    ["m5", "minim5"],
    ["bb2", "build-box-02"],
    ["build 02", "build-box-02"],
  ])("puts the machine meant by %s first", (query, expected) => {
    const names = ["Buildbox staging", "build-box-01", "build-box-02", "minim5", "Build Box"];
    expect(rankByName(names, query, (name) => name)[0]).toBe(expected);
  });

  it("finds a name typed without its special letters", () => {
    expect(rankByName(["Release", "Straße"], "strasse", (name) => name)).toEqual(["Straße"]);
  });

  it("ranks details between direct and scattered name matches", () => {
    const projects = [
      { name: "website", details: "mini /code/acme/website" },
      { name: "website", details: "laptop /code/acme/website" },
      { name: "acme/tools", details: "/code/acme/tools" },
      { name: "admin-ui", details: "laptop /code/work/admin-ui" },
    ];
    const search = (query: string) =>
      rankByName(
        projects,
        query,
        (project) => project.name,
        (project) => project.details,
      );
    expect(search("acme")).toEqual([projects[2], projects[0], projects[1]]);
    expect(search("mini")).toEqual([projects[0], projects[3]]);
    expect(search("website laptop")).toEqual([projects[1]]);
    expect(search("missing")).toEqual([]);
  });
});
