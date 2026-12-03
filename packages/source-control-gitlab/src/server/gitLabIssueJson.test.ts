import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";

import { decodeIssueNotesJson } from "./gitLabIssueJson.ts";

describe("decodeIssueNotesJson", () => {
  it.each([["multiline", "changed title from **Fix** to **Fix{+\nlogin+}**", "login"]])(
    "decodes a title change note (%s) into a renamed event",
    (_label, body, expected) => {
      const decoded = decodeIssueNotesJson(
        JSON.stringify([
          {
            id: 1,
            body,
            author: { username: "theo" },
            created_at: "2026-07-03T00:00:00Z",
            system: true,
          },
        ]),
      );
      expect(Result.isSuccess(decoded)).toBe(true);
      if (!Result.isSuccess(decoded)) return;
      expect(decoded.success.events.map((event) => [event.kind, event.detail])).toEqual([
        ["renamed", expected],
      ]);
    },
  );
});
