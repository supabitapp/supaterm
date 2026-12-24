import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { UsageProviderKind, UsageSummary } from "@supaterm/contracts/usage";
import { enumerateDays } from "@supaterm/shared/usageFormat";
import type { DailyTotals } from "@supaterm/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentUsageStatus } from "../state/usage";
import {
  buildUsageSpendingSnapshot,
  usageReadAt,
  usageSpendingTimeline,
} from "./usageSpendingSnapshot";

const days = enumerateDays("2026-09-08", "2026-12-06");
const now = new Date(2026, 11, 6, 15, 30).getTime();

function day(date: string, costs: Partial<Record<UsageProviderKind, number>>): DailyTotals {
  const byProvider = new Map(
    Object.entries(costs).map(([provider, costUsd]) => [
      provider as UsageProviderKind,
      { costUsd, totalTokens: 0 },
    ]),
  );
  return {
    day: date,
    costUsd: [...byProvider.values()].reduce((total, entry) => total + entry.costUsd, 0),
    totalTokens: 0,
    byProvider,
  };
}

const build = (daily: readonly DailyTotals[] | null) =>
  buildUsageSpendingSnapshot({
    days,
    daily,
    checkedAt: now,
    url: "supaterm://settings/usage?tab=usage",
    locale: "en-US",
  });

describe("buildUsageSpendingSnapshot", () => {
  it("totals each period against the one before it, split by provider", () => {
    const { periods } = build([
      day("2026-12-06", { claude: 6, codex: 2 }),
      day("2026-12-05", { codex: 10 }),
      day("2026-11-30", { claude: 4 }),
      day("2026-11-29", { claude: 1 }),
    ]);

    expect(periods?.today).toMatchObject({
      label: "Today",
      total: "$8.00",
      inline: "$8.00 today",
      comparison: "$2.00 less than yesterday",
      bars: [0.4, 0, 0, 0, 0, 1, 0.8].map((value, index) => ({
        day: days.at(index - 7),
        value,
      })),
      providers: [
        { name: "Claude Code", cost: "$6.00", share: 0.75 },
        { name: "Codex", cost: "$2.00", share: 0.25 },
      ],
    });
    expect(periods?.week).toMatchObject({
      total: "$22.00",
      comparison: "$21.00 more than the 7 days before",
      providers: [
        { name: "Codex", cost: "$12.00" },
        { name: "Claude Code", cost: "$10.00" },
      ],
    });
    expect(periods?.month.bars).toHaveLength(30);
    expect(periods?.month.comparison).toBe("$23.00 more than the 30 days before");
  });

  it("omits the comparison when both periods spent the same", () => {
    const { periods } = build([day("2026-12-06", { codex: 3 }), day("2026-12-05", { codex: 3 })]);

    expect(periods?.today.comparison).toBe("");
    expect(periods?.week.bars.slice(-2).map((bar) => bar.value)).toEqual([1, 1]);
  });

  it("lays the window out as Monday-first weeks of heat levels", () => {
    const { heatmap } = build([
      day("2026-12-06", { claude: 40 }),
      day("2026-12-01", { codex: 1 }),
      day("2026-11-30", { codex: 2 }),
    ]);

    expect(heatmap?.weeks).toHaveLength(13);
    // 2026-09-08 is a Tuesday, so the first Monday slot is outside the window.
    expect(heatmap?.weeks[0]?.[0]).toEqual({ day: "2026-09-07", level: -1 });
    expect(heatmap?.weeks.at(-1)).toEqual(
      [2, 1, 0, 0, 0, 0, 3].map((level, slot) => ({ day: days.at(slot - 7), level })),
    );
    expect(heatmap).toMatchObject({
      label: "Last 90 days",
      total: "$43.00",
      peak: "Busiest Dec 6, $40.00",
    });
  });

  it("asks to open the app until an environment reports usage", () => {
    const snapshot = build(null);

    expect(snapshot.periods).toBeUndefined();
    expect(snapshot.heatmap).toBeUndefined();
    expect(snapshot).toMatchObject({ asOf: "", noUsage: "Open Supaterm to see spending" });
  });

  it("re-renders at local midnight so today's total cannot outlive the day", () => {
    const snapshot = build([day("2026-12-06", { codex: 1 })]);

    expect(usageSpendingTimeline(snapshot, now).map((entry) => entry.date.getTime())).toEqual([
      now,
      new Date(2026, 11, 7).getTime(),
    ]);
  });
});

describe("usageReadAt", () => {
  const environment = (
    id: string,
    state: { connected: boolean; readAt?: string; spent?: boolean },
  ): EnvironmentUsageStatus => ({
    environmentId: EnvironmentId.make(id),
    label: id,
    isPending: false,
    isConnected: state.connected,
    canReadDiagnostics: true,
    accessRequests: [],
    error: null,
    summary:
      state.readAt === undefined
        ? null
        : ({ readAt: state.readAt, buckets: state.spent ? [{}] : [] } as unknown as UsageSummary),
  });
  const merged = (contributing: string[] = [], incompatible: string[] = []) => ({
    contributingEnvironments: contributing.map((id) => EnvironmentId.make(id)),
    contractMismatches: incompatible.map((id) => ({
      environmentId: EnvironmentId.make(id),
      direction: "serverBehind" as const,
      contractVersion: 1,
    })),
  });
  const readAt = "2026-12-06T15:00:00.000Z";
  const earlier = "2026-12-06T09:00:00.000Z";

  it("waits while a connected environment has not reported", () => {
    expect(
      usageReadAt(
        [
          environment("fast", { connected: true, readAt, spent: true }),
          environment("slow", { connected: true }),
        ],
        merged(["fast"]),
      ),
    ).toBeNull();
  });

  it("publishes reporting environments while offline ones stay unanswered", () => {
    expect(
      usageReadAt(
        [
          environment("fast", { connected: true, readAt, spent: true }),
          environment("asleep", { connected: false }),
        ],
        merged(["fast"]),
      ),
    ).toEqual([Date.parse(readAt)]);
  });

  it("publishes a host that spent nothing", () => {
    expect(usageReadAt([environment("idle", { connected: true, readAt })], merged())).toEqual([
      Date.parse(readAt),
    ]);
  });

  it("does not date the totals by a scan the merge dropped as a duplicate", () => {
    expect(
      usageReadAt(
        [
          environment("fresh", { connected: true, readAt, spent: true }),
          environment("duplicate", { connected: true, readAt: earlier, spent: true }),
        ],
        merged(["fresh"]),
      ),
    ).toEqual([Date.parse(readAt)]);
  });

  it("keeps the last totals when nothing compatible reported", () => {
    expect(
      usageReadAt([environment("old", { connected: true, readAt })], merged([], ["old"])),
    ).toBeNull();
    expect(usageReadAt([environment("asleep", { connected: false })], merged())).toBeNull();
    expect(
      usageReadAt([environment("dropped", { connected: true, readAt, spent: true })], merged()),
    ).toBeNull();
    expect(usageReadAt([], merged())).toEqual([]);
  });
});
