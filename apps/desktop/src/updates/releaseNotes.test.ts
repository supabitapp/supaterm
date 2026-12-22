import { describe, expect, it } from "vite-plus/test";

import {
  countReleasesBehind,
  normalizeDesktopUpdateReleaseNotes,
  releaseNotesOfOfferedVersion,
} from "./releaseNotes.ts";

it("shows only skipped nightlies through the offered update from a shared manifest", () => {
  const version = (build: number) => `1.2.4-nightly.20261221.${build}`;
  const releaseNotes = [5, 4, 3, 2, 1].map((build) => ({
    version: version(build),
    note: `- Change ${build}`,
  }));
  const notes = releaseNotesOfOfferedVersion({ version: version(4), releaseNotes }, version(2));
  expect(notes).toEqual(releaseNotes.slice(1, 3));
});

it("counts skipped releases on the track, and says when the feed ends too early to be exact", () => {
  const version = (build: number) => `1.2.4-nightly.20261221.${build}`;
  const feed = [version(5), version(4), "1.2.4", version(3), version(2)].map((version) => ({
    version,
    note: "",
  }));
  const count = (current: string) => countReleasesBehind(feed, version(4), current, "nightly");
  expect(count(version(2))).toEqual({ count: 2, atLeast: false });
  expect(count(version(1))).toEqual({ count: 3, atLeast: true });
  expect(countReleasesBehind("- Fix", "1.2.4", "1.2.1", "latest")).toBeUndefined();
});

describe("normalizeDesktopUpdateReleaseNotes", () => {
  it("preserves version and threshold comparisons mixed with HTML", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      "- Warn on Node < 24\n- Allow files > 1 MB\n- <b>Fix</b> flags",
      "1.2.3",
      "latest",
    );
    expect(result.releaseNotes).toEqual([
      {
        version: "1.2.3",
        items: ["Fix flags", "Allow files > 1 MB", "Warn on Node < 24"],
        totalItems: 3,
      },
    ]);
  });

  it("shows the newest changes and counts all real changes", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      [
        "- feat: first change",
        "- fix: second change",
        "- fix: third change",
        "- fix: fourth change",
        "- fix: fifth change",
        "- fix: sixth change",
        "- fix: seventh change",
        "- fix: eighth change",
        "- fix(web): keep long task drawers usable on small screens by @human in #8313",
        "- fix(opencode): handle child approvals, stops, and model catalogs by @human in https://github.com/supabitapp/supaterm/pull/8480",
        "## New Contributors",
        "- @human made their first contribution in #8435",
        "**Full Changelog**: https://github.com/supabitapp/supacode-next/compare/old...new",
      ].join("\n"),
      "0.0.36-nightly.20260828.1213",
      "nightly",
    );

    expect(result).toEqual({
      releaseNotes: [
        {
          version: "0.0.36-nightly.20260828.1213",
          releasedAt: "2026-08-28",
          items: [
            "fix(opencode): handle child approvals, stops, and model catalogs",
            "fix(web): keep long task drawers usable on small screens",
            "fix: eighth change",
            "fix: seventh change",
            "fix: sixth change",
            "fix: fifth change",
            "fix: fourth change",
            "fix: third change",
          ],
          totalItems: 10,
        },
      ],
      omittedReleaseCount: 0,
    });
  });

  it("excludes a GitHub HTML contributor section", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      "<h2>What's Changed</h2><ul><li>Older fix</li><li>Newer fix</li></ul>" +
        "<h2>New Contributors</h2><ul><li>@human made their first contribution</li></ul>" +
        "<h2>Full Changelog</h2>",
      "1.2.3",
      "latest",
    );

    expect(result).toEqual({
      releaseNotes: [{ version: "1.2.3", items: ["Newer fix", "Older fix"], totalItems: 2 }],
      omittedReleaseCount: 0,
    });
  });

  it("reads a generated summary as a note and skips the folded full list", () => {
    const fixes = Array.from({ length: 9 }, (_, index) => `- Fix ${index + 1} (#${index + 1})`);
    const result = normalizeDesktopUpdateReleaseNotes(
      [
        "**v1.2.4** · 12 changes from 3 contributors",
        "## Highlights",
        "Link machines (beta).",
        "## Fixes",
        ...fixes,
        "<details>",
        "<summary>Full changelog</summary>",
        "* fix: raw entry by @human in https://github.com/pingdotgg/t3code/pull/1",
        "</details>",
      ].join("\n"),
      "1.2.4",
      "latest",
      "2026-10-29T10:00:00.000Z",
    );

    expect(result.releaseNotes).toEqual([
      {
        version: "1.2.4",
        releasedAt: "2026-10-29T10:00:00.000Z",
        stats: "12 changes from 3 contributors",
        intro: "Link machines (beta).",
        items: fixes.map((_, index) => `Fix ${index + 1}`),
        totalItems: 10,
      },
    ]);
  });
});
