import * as DateTime from "effect/DateTime";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { nextLocalHour, scheduleTimeZoneLabel } from "./scheduledTaskTimeZone.ts";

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

describe("scheduleTimeZoneLabel", () => {
  it("labels each run with its own seasonal offset and falls back to the generic name", () => {
    const zone = "America/Los_Angeles";
    expect(scheduleTimeZoneLabel(zone, "2026-01-15T17:00:00Z")).toBe("PST");
    expect(scheduleTimeZoneLabel(zone, "2026-07-15T17:00:00Z")).toBe("PDT");
    expect(scheduleTimeZoneLabel(zone)).toBe("PT");
    expect(scheduleTimeZoneLabel(zone, "2026-01-16T17:00:00Z")).toBe("PST");
  });
});
