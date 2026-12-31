// oxlint-disable effecttsgo/global-date -- Exercise calendar inputs at local midnight and across a daylight saving transition.
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  refreshUsageWindow,
  selectedUsagePeriod,
  usageDateDraft,
  usageWindow,
  UsagePeriod,
} from "./usagePeriod.ts";

describe("usage date selection", () => {
  it("rejects malformed or excessively old saved ranges before building the chart", () => {
    const valid = Schema.is(UsagePeriod);
    expect(valid({ sinceDay: "1626-01-01", untilDay: "2026-01-01" })).toBe(false);
    expect(valid({ sinceDay: "2025-02-29", untilDay: "2025-03-01" })).toBe(false);
    expect(valid({ sinceDay: "2025-03-02", untilDay: "2025-03-01" })).toBe(false);
    expect(valid(30)).toBe(true);
  });

  it("keeps a custom calendar day fixed when a rolling 24-hour window advances", () => {
    const midnight = new Date("2026-03-29T00:00:00");
    const followingDay = new Date("2026-03-30T12:00:00");
    const period = selectedUsagePeriod({ from: midnight, to: midnight });
    if (period === null) throw new Error("Missing calendar day");
    const fixed = usageWindow(period, midnight);
    expect(fixed).toMatchObject({ sinceDay: "2026-03-29", untilDay: "2026-03-29" });
    expect(fixed.sinceTime).toBeUndefined();
    expect(refreshUsageWindow(period, fixed, followingDay)).toBe(fixed);
    const rolling = usageWindow(1, midnight);
    expect(refreshUsageWindow(1, rolling, followingDay)).toMatchObject({
      resolution: "hour",
      untilTime: followingDay.toISOString(),
    });
    expect(selectedUsagePeriod(usageDateDraft(1, midnight))).toBe(1);
  });
});
