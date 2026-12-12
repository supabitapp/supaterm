import { expect, it } from "vite-plus/test";

import { downloadPlatform } from "./download";

it.each([
  ["Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5, "android"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", 5, "ios"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 1, "ios"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, "mac"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, "win"],
  ["Mozilla/5.0 (X11; Linux x86_64)", 0, "linux"],
  ["Mozilla/5.0 (X11; Linux aarch64)", 0, "linuxArm"],
  ["Unknown", 0, null],
] as const)("chooses a compatible download for %s", (userAgent, touchPoints, expected) => {
  expect(downloadPlatform(userAgent, touchPoints)).toBe(expected);
});
