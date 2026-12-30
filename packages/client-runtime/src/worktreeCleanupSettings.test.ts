import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@supaterm/contracts/settings";
import { applyServerSettingsPatch } from "@supaterm/shared/serverSettings";
import { resolveWorktreeCleanup } from "@supaterm/shared/projectSettings";
import { expect, it } from "vite-plus/test";

import {
  environmentWorktreeCleanupPatch,
  projectWorktreeCleanupOverride,
} from "./worktreeCleanupSettings.ts";

it("changes one cleanup rule and keeps the others in effect", () => {
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays: 3 },
    worktreeCleanup: {
      mode: "custom",
      rules: { ...resolveWorktreeCleanup(DEFAULT_SERVER_SETTINGS, null), worktreeAfterDays: 30 },
    },
  };

  // Another client changed a rule since these settings were read.
  const current: ServerSettings = {
    ...settings,
    worktreeCleanup: {
      mode: "custom",
      rules: { ...resolveWorktreeCleanup(settings, null), worktreeAfterDays: 7 },
    },
  };
  const saved = applyServerSettingsPatch(
    current,
    environmentWorktreeCleanupPatch(settings, { storageCleanup: { worktreeOnMerge: true } }),
  );
  expect(resolveWorktreeCleanup(saved, null)).toMatchObject({
    worktreeAfterDays: 7,
    worktreeOnMerge: true,
  });
  expect(
    projectWorktreeCleanupOverride(settings, ProjectId.make("project"), {
      mode: "custom",
      rules: { worktreeOnDelete: true },
    }),
  ).toMatchObject({ rules: { worktreeAfterDays: 30, worktreeOnDelete: true } });
});
