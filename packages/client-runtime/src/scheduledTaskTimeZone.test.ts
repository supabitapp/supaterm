import * as DateTime from "effect/DateTime";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { nextLocalHour } from "./scheduledTaskTimeZone.ts";

afterEach(() => vi.unstubAllEnvs());

it.each([
  ["Asia/Kolkata", "2026-03-10T04:40:00Z", "2026-03-10T05:30:00.000Z"],
  ["Australia/Lord_Howe", "2026-10-03T14:40:00Z", "2026-10-03T16:00:00.000Z"],
])("suggests the next full local hour in %s", (zone, now, expected) => {
  vi.stubEnv("TZ", zone);
  expect(nextLocalHour(DateTime.toEpochMillis(DateTime.makeUnsafe(now))).toISOString()).toBe(
    expected,
  );
});
