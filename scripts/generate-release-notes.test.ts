import { assert, it } from "@effect/vitest";

import * as Option from "effect/Option";

import { isReleaseNoteCommit, parseReleaseCommits, summaryText } from "./generate-release-notes.ts";

it("reads merge commits as their PR title and number, like squashed ones", () => {
  const record = (subject: string, body = "") => `${subject}\x1f${body}\x1e\n`;
  const log = [
    record(
      "Merge pull request #603 from supabitapp/khoi/remove-mobile-e2e",
      "chore(mobile): remove the end-to-end suite\n\nLonger description.\n",
    ),
    record("fix(web): pinned messages scroll into view (#592)"),
    record("new skill"),
    record("Merge pull request #7 from fork/branch"),
  ].join("");

  assert.deepStrictEqual(parseReleaseCommits(log), [
    "chore(mobile): remove the end-to-end suite (#603)",
    "fix(web): pinned messages scroll into view (#592)",
    "new skill",
    "Merge pull request #7 from fork/branch",
  ]);
});

it("leaves mobile-only scopes out and keeps shared ones", () => {
  const subjects = {
    "fix(mobile): a": false,
    "feat(android): b": false,
    "fix(ios)!: c": false,
    "fix(web,mobile): d": true,
    "feat(mobile,web): f": true,
    "fix(server): e": true,
  };
  for (const [subject, kept] of Object.entries(subjects)) {
    assert.equal(isReleaseNoteCommit(subject), kept, subject);
  }
});

it("uses model text only from a response that ended its turn", () => {
  const content = [
    { type: "thinking" },
    { type: "text", text: " ## Highlights\n" },
    { type: "text", text: "X " },
  ];
  assert.deepStrictEqual(
    summaryText({ stop_reason: "end_turn", content }),
    Option.some("## Highlights\nX"),
  );
  assert.deepStrictEqual(summaryText({ stop_reason: "max_tokens", content }), Option.none());
  assert.deepStrictEqual(summaryText({ stop_reason: "refusal", content }), Option.none());
});
