import { DEFAULT_UNIFIED_SETTINGS } from "@supaterm/contracts/settings";
import { describe, expect, it } from "vite-plus/test";
import {
  autoMarkDoneDaysField,
  type AutoMarkDoneDaysField,
  commitAutoMarkDoneDaysField,
  editAutoMarkDoneDaysField,
  hasChangedBackgroundActivitySettings,
  syncAutoMarkDoneDaysField,
} from "./SettingsPanels.logic";

describe("background activity settings restore", () => {
  it("detects a changed structured setting", () => {
    expect(hasChangedBackgroundActivitySettings(DEFAULT_UNIFIED_SETTINGS)).toBe(false);
    expect(
      hasChangedBackgroundActivitySettings({
        backgroundActivity: { schemaVersion: 1, profile: "performance", overrides: {} },
      }),
    ).toBe(true);
  });
});

describe("auto-mark-done days field", () => {
  const type = (field: AutoMarkDoneDaysField, ...drafts: string[]) =>
    drafts.reduce(editAutoMarkDoneDaysField, field);

  it("saves only the finished edit, never a value typed on the way", () => {
    const typed = type(autoMarkDoneDaysField(14), "1", "", "3", "30");
    expect(typed.pending).toBeNull();

    const committed = commitAutoMarkDoneDaysField(typed);
    expect(committed.submit).toBe(30);
    expect(commitAutoMarkDoneDaysField(committed.field).submit).toBeNull();

    const confirmed = syncAutoMarkDoneDaysField(committed.field, 30);
    expect(confirmed).toMatchObject({ saved: 30, draft: "30", pending: null });
  });

  it.each(["0", "91"])("restores the saved value for %j", (draft) => {
    const committed = commitAutoMarkDoneDaysField(type(autoMarkDoneDaysField(14), draft));
    expect(committed.submit).toBeNull();
    expect(committed.field.draft).toBe("14");
  });
});
