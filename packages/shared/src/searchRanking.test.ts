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

  it.each([
    ["platnosci", "Płatności"],
    ["strasse", "Straße"],
    ["sok", "Søk"],
  ])("finds a name typed as %s without its accents", (query, expected) => {
    expect(rankByName(["Release", expected], query, (name) => name)).toEqual([expected]);
  });
});
