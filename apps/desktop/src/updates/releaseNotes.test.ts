import { describe, expect, it } from "vite-plus/test";

import { normalizeDesktopUpdateReleaseNotes } from "./releaseNotes.ts";

describe("normalizeDesktopUpdateReleaseNotes", () => {
  it("preserves version and threshold comparisons mixed with HTML", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      "- Warn on Node < 24\n- Allow files > 1 MB\n- <b>Fix</b> flags",
      "1.2.3",
      "latest",
      undefined,
      "mirror",
    );
    expect(result.releaseNotes).toEqual([
      {
        version: "1.2.3",
        items: ["Fix flags", "Allow files > 1 MB", "Warn on Node < 24"],
        totalItems: 3,
      },
    ]);
  });

  it("limits notes from a custom mirror to the newest changes", () => {
    const changes = Array.from({ length: 10 }, (_, index) => `Change ${index + 1}`);
    const result = normalizeDesktopUpdateReleaseNotes(
      changes.map((change) => `- ${change}`).join("\n"),
      "1.2.3",
      "latest",
      undefined,
      "mirror",
    );

    expect(result.releaseNotes).toEqual([
      { version: "1.2.3", items: changes.toReversed().slice(0, 8), totalItems: 10 },
    ]);
  });

  it("keeps the release link and date without showing GitHub's raw PR list", () => {
    const version = "26.12.4-nightly.20261221.428";
    const result = normalizeDesktopUpdateReleaseNotes(
      [
        {
          version,
          note: "<h2>What's Changed</h2><ul><li>fix(web): dismissed message by @human in #123</li></ul>",
        },
        {
          version: "26.12.3-nightly.20261220.426",
          note: "## What's Changed\n* fix(ci): build by @human in https://github.com/acme/app/pull/122",
        },
      ],
      version,
      "nightly",
    );

    expect(result).toEqual({
      releaseNotes: [{ version, releasedAt: "2026-12-21", items: [], totalItems: 0 }],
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
