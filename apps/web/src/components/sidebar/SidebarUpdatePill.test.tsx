import type { DesktopUpdateState } from "@supaterm/contracts/ipc";
import { describe, expect, it } from "vite-plus/test";

import { shouldUseSidebarUpdateReleaseNotesPopover } from "./SidebarUpdatePill";

const nightlyState: DesktopUpdateState = {
  enabled: true,
  status: "available",
  channel: "nightly",
  currentVersion: "0.0.35",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: "0.0.36-nightly.3",
  downloadedVersion: null,
  releaseNotes: [{ version: "0.0.36-nightly.3", items: ["Newest change"], totalItems: 1 }],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("sidebar update release notes popover", () => {
  it("uses the popover whenever an update carries release notes, on every channel", () => {
    expect(shouldUseSidebarUpdateReleaseNotesPopover(nightlyState)).toBe(true);
    expect(shouldUseSidebarUpdateReleaseNotesPopover({ ...nightlyState, channel: "latest" })).toBe(
      true,
    );
    expect(shouldUseSidebarUpdateReleaseNotesPopover({ ...nightlyState, releaseNotes: [] })).toBe(
      false,
    );
  });
});
