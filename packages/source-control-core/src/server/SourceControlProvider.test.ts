import { assert, it } from "@effect/vitest";

import {
  repositoryNotFoundDetail,
  repositoryPathFromRemoteUrl,
  transportSafeSourceControlErrorValue,
} from "./SourceControlProvider.ts";

it("removes URL credentials, query parameters, and fragments from error transport values", () => {
  assert.strictEqual(
    transportSafeSourceControlErrorValue(
      "https://user:secret@example.test/org/repo/pull/42?token=secret#discussion",
    ),
    "https://example.test/org/repo/pull/42",
  );
});

it("keeps clipped repository error details valid Unicode across surrogate boundaries", () => {
  const straddling = `team/${"a".repeat(250)}🚀`;
  const clipped = transportSafeSourceControlErrorValue(straddling);
  assert.strictEqual(clipped, `team/${"a".repeat(250)}`);
  assert.isTrue(clipped.isWellFormed());

  const detail = repositoryNotFoundDetail(straddling);
  assert.isTrue(detail.isWellFormed());
  assert.strictEqual(
    new TextDecoder().decode(new TextEncoder().encode(detail)),
    `Repository team/${"a".repeat(250)} was not found. Check the owner and name and try again.`,
  );

  const exactFit = `team/${"a".repeat(249)}🚀`;
  assert.strictEqual(transportSafeSourceControlErrorValue(exactFit), exactFit);
  assert.strictEqual(transportSafeSourceControlErrorValue(`${exactFit}x`), exactFit);
});

it.each([
  ["git@github.com:SupabitApp/supaterm.git", "SupabitApp/supaterm"],
  ["git@github.com:/SupabitApp/supaterm.git", "SupabitApp/supaterm"],
  ["github.com:SupabitApp/supaterm.git", "SupabitApp/supaterm"],
  ["github.com:/SupabitApp/supaterm.git", "SupabitApp/supaterm"],
  ["gitlab.com:SupabitApp/platform/supaterm", "SupabitApp/platform/supaterm"],
  ["hg::user@host:Owner/Repo.git", null],
  ["https://github.com/SupabitApp/supaterm.git", "SupabitApp/supaterm"],
  ["https://github.com/SupabitApp/supaterm.git?view=compact", "SupabitApp/supaterm"],
  ["https://github.com/SupabitApp/supaterm.git#section", "SupabitApp/supaterm"],
  ["C:/repos/supaterm", null],
  ["file:///tmp/SupabitApp/supaterm.git", null],
])("reads the repository path of %s", (remoteUrl, expected) => {
  assert.strictEqual(repositoryPathFromRemoteUrl(remoteUrl), expected);
});
