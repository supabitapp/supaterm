import { describe, expect, it } from "vite-plus/test";

import {
  normalizeTailnetHostnameDraft,
  tailnetHostnameDraftError,
} from "./BuiltInTailscaleSettings.logic";

describe("tailnet machine name drafts", () => {
  it("turns typed names into DNS labels", () => {
    expect(normalizeTailnetHostnameDraft("Ada's Mac_mini.local")).toBe("ada's-mac-mini-local");
  });

  it.each([
    ["supaterm-studio", null],
    ["  desk  ", null],
    ["", "Enter a machine name."],
    ["-desk", expect.stringContaining("hyphens")],
    ["ada's-mac", expect.stringContaining("hyphens")],
    ["a".repeat(64), expect.stringContaining("63")],
  ])("checks %j", (draft, expected) => {
    expect(tailnetHostnameDraftError(draft)).toEqual(expected);
  });
});
