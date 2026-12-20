import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { formatBytes, formatBytesRatio } from "./formatBytes";

const runtime = vi.hoisted(() => ({ formattingLocale: "en" as string | undefined }));
vi.mock("../i18n/runtime", () => ({ getFormattingLocale: () => runtime.formattingLocale }));

afterEach(() => {
  runtime.formattingLocale = "en";
});

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [1_536, "1.50 KB"],
    [1_048_576, "1.00 MB"],
  ])("formats %d bytes as %s", (value, label) => {
    expect(formatBytes(value)).toBe(label);
  });

  it("uses locale digits below one kilobyte", () => {
    runtime.formattingLocale = "ar-EG";
    expect(formatBytes(512)).toBe("٥١٢ B");
  });
});

describe("formatBytesRatio", () => {
  it("formats both sides in the total's unit", () => {
    expect(formatBytesRatio(549_755_813_888, 1_099_511_627_776)).toBe("0.50/1.00");
  });
});
