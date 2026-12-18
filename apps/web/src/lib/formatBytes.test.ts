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
});

describe("formatBytesRatio", () => {
  it.each([
    [26_092_191_744, 51_539_607_552, "24.3/48.0"],
    [549_755_813_888, 1_099_511_627_776, "0.50/1.00"],
    [512, 1_000, "512/1000"],
  ])("formats %d of %d bytes as %s", (used, total, label) => {
    expect(formatBytesRatio(used, total)).toBe(label);
  });
});
