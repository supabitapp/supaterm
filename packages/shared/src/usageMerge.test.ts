// oxlint-disable effecttsgo/global-date -- A fixed instant keeps calendar-window assertions deterministic.
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  USAGE_CONTRACT_VERSION,
  USAGE_MERGE_COMPATIBLE_SINCE,
  UsageSummary,
  type UsageBucket,
  type UsageDay,
  type UsageProviderKind,
} from "@supaterm/contracts/usage";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { makeWindow } from "./usageFormat.ts";
import { mergeUsage, type EnvironmentUsage } from "./usageMerge.ts";
import { usageMix, usageTimeline } from "./usageTimeline.ts";
import { usageDisplay, usagePeriodLabel, usageRows, usageTicks } from "./usageTimelineCopy.ts";

const decodeSummary = Schema.decodeUnknownSync(UsageSummary);

function bucket(overrides: Partial<UsageBucket> = {}): UsageBucket {
  return {
    day: "2026-08-07" as UsageDay,
    provider: "claude",
    model: "claude-fable-5",
    totals: {
      uncachedInputTokens: 100,
      cachedInputTokens: 1000,
      cacheCreationTokens: 10,
      outputTokens: 50,
      reasoningTokens: 0,
    },
    costUsd: 10,
    cacheSavingsUsd: 2,
    costSource: "modelPriced",
    records: 5,
    unpricedRecords: 0,
    sessions: 1,
    ...overrides,
  };
}

function summary(
  buckets: readonly UsageBucket[],
  sources: readonly {
    provider: UsageProviderKind;
    hostId: string;
    homePath: string;
    volumeId?: string;
    physicalSourceId?: string;
    distinctSessions?: number;
  }[],
  contractVersion: number = USAGE_CONTRACT_VERSION,
): UsageSummary {
  return {
    contractVersion,
    readAt: "2026-08-07T00:00:00.000Z",
    timeZone: "UTC",
    sinceDay: "2026-08-01" as UsageDay,
    untilDay: "2026-08-31" as UsageDay,
    buckets,
    sources: sources.map((source) => ({
      fingerprint: {
        hostId: source.hostId,
        provider: source.provider,
        resolvedHomePath: source.homePath,
        volumeId: source.volumeId ?? `vol-${source.hostId}`,
        ...(source.physicalSourceId === undefined
          ? {}
          : { physicalSourceId: source.physicalSourceId }),
      },
      status: "ok" as const,
      scannedFiles: 1,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: source.distinctSessions ?? 1,
      message: null,
    })),
    pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 10 },
    scanDurationMs: 1,
  };
}

function environment(id: string, usageSummary: UsageSummary): EnvironmentUsage {
  return { environmentId: id as EnvironmentId, label: id, summary: usageSummary };
}

describe("mergeUsage", () => {
  it("distinguishes missing rates from zero savings across servers", () => {
    const reported = bucket({ costSource: "providerReported", cacheSavingsUsd: 0 });
    const costs = (...buckets: UsageBucket[]) =>
      mergeUsage(
        buckets.map((b, index) => {
          const hostId = String(index);
          return environment(
            hostId,
            summary([b], [{ provider: "claude", hostId, homePath: "/a" }]),
          );
        }),
        USAGE_CONTRACT_VERSION,
      ).costQuality;

    expect(costs(reported).cacheSavingsStatus).toBe("unavailable");
    expect(costs({ ...reported, pricedCachedInputTokens: 1000 })).toMatchObject({
      cacheSavingsUsd: 0,
      cacheSavingsStatus: "complete",
    });
    expect(costs(bucket(), { ...reported, pricedCachedInputTokens: 0 })).toMatchObject({
      cacheSavingsUsd: 2,
      cacheSavingsStatus: "partial",
    });

    const split = { input: 4, cacheRead: 1, cacheWrite: 1, output: 4 };
    expect(costs(bucket({ categoryCostUsd: split })).cacheSavingsStatus).toBe("complete");
    // An older server's mixed bucket: model-priced records split by category beside an unsplit charge.
    const mixed = bucket({ categoryCostUsd: { ...split, output: 1 } });
    expect(costs(mixed).cacheSavingsStatus).toBe("partial");
  });

  it("counts a shared transcript directory once", () => {
    const shared = { provider: "claude" as const, hostId: "mac", homePath: "/home/theo/.claude" };
    const merged = mergeUsage(
      [
        environment("env-a", summary([bucket()], [shared])),
        environment("env-b", summary([bucket()], [shared])),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(merged.costUsd).toBe(10);
    expect(merged.records).toBe(5);
    expect(merged.sessions).toBe(1);
    expect(merged.duplicateSources).toHaveLength(1);
    expect(merged.contributingEnvironments).toEqual(["env-a"]);
  });

  it("counts a shared Cursor account once without reporting a shared directory", () => {
    const homePath = "cursor-account:abc";
    const account = {
      provider: "cursor" as const,
      hostId: "cursor.com",
      homePath,
      volumeId: "abc",
    };
    const usage = bucket({ provider: "cursor", sourcePath: homePath });
    const merged = mergeUsage(
      [
        environment("env-a", summary([usage], [account])),
        environment("env-b", summary([usage], [account])),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(merged.costUsd).toBe(10);
    expect(merged.sessions).toBe(1);
    expect(merged.duplicateSources).toEqual([]);

    // Until the account's first read finishes, servers on one machine report this placeholder.
    const loading = { ...account, hostId: "mac", homePath: "cursor-account", volumeId: "" };
    expect(
      mergeUsage(
        [
          environment("env-a", summary([], [loading])),
          environment("env-b", summary([], [loading])),
        ],
        USAGE_CONTRACT_VERSION,
      ).duplicateSources,
    ).toEqual([]);
  });

  it("drops only the duplicated provider, keeping the environment's other one", () => {
    const sharedClaude = {
      provider: "claude" as const,
      hostId: "mac",
      homePath: "/home/theo/.claude",
    };
    const merged = mergeUsage(
      [
        environment("env-a", summary([bucket()], [sharedClaude])),
        environment(
          "env-b",
          summary(
            [bucket(), bucket({ provider: "codex", model: "gpt-5.6-sol", costUsd: 4 })],
            [sharedClaude, { provider: "codex", hostId: "mac", homePath: "/home/theo/.codex" }],
          ),
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(merged.costUsd).toBe(14);
    expect(merged.providers.map((provider) => provider.provider).sort()).toEqual([
      "claude",
      "codex",
    ]);
    expect(merged.sessions).toBe(2);
    expect(
      Object.fromEntries(
        merged.providers.map((provider) => [provider.provider, provider.sessions]),
      ),
    ).toEqual({ claude: 1, codex: 1 });
  });

  it("counts overlapping provider roots once while keeping each environment's unique root", () => {
    const source = (homePath: string) => ({
      provider: "opencode" as const,
      hostId: "host",
      homePath,
    });
    const usage = (sourcePath: string, costUsd: number) =>
      bucket({ provider: "opencode", sourcePath, costUsd });
    const merged = mergeUsage(
      [
        environment(
          "env-a",
          summary([usage("/shared", 10), usage("/a", 2)], [source("/shared"), source("/a")]),
        ),
        environment(
          "env-b",
          summary([usage("/shared", 10), usage("/b", 3)], [source("/shared"), source("/b")]),
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );
    expect(merged.costUsd).toBe(15);
    expect(merged.sessions).toBe(3);
  });

  it("uses the newest scan when environments share the same transcript directory", () => {
    const source = { provider: "claude" as const, hostId: "mac", homePath: "/home/theo/.claude" };
    const environments = [
      environment("env-a", summary([bucket({ costUsd: 4, records: 2 })], [source])),
      environment("env-b", {
        ...summary([bucket()], [source]),
        readAt: "2026-08-07T01:00:00.000Z",
      }),
    ];

    for (const ordered of [environments, environments.toReversed()]) {
      const merged = mergeUsage(ordered, USAGE_CONTRACT_VERSION);
      expect(merged.costUsd).toBe(10);
      expect(merged.records).toBe(5);
      expect(merged.sessions).toBe(1);
      expect(merged.contributingEnvironments).toEqual(["env-b"]);
      expect(merged.duplicateSources).toEqual(["env-a: /home/theo/.claude"]);
    }
  });

  it("prefers a complete scan over a newer partial scan of the same directory", () => {
    const source = { provider: "claude" as const, hostId: "mac", homePath: "/home/theo/.claude" };
    const incomplete = summary([bucket({ costUsd: 4, records: 2 })], [source]);
    const partial = environment("new", {
      ...incomplete,
      readAt: "2026-08-07T01:00:00.000Z",
      sources: incomplete.sources.map((entry) => ({ ...entry, status: "partial" as const })),
    });
    const complete = environment("old", summary([bucket()], [source]));

    for (const ordered of [
      [partial, complete],
      [complete, partial],
    ]) {
      const merged = mergeUsage(ordered, USAGE_CONTRACT_VERSION);
      expect(merged.costUsd).toBe(10);
      expect(merged.contributingEnvironments).toEqual(["old"]);
      expect(merged.duplicateSources).toEqual(["new: /home/theo/.claude"]);
    }
    expect(mergeUsage([partial], USAGE_CONTRACT_VERSION).costUsd).toBe(4);
  });

  it("keeps new cells from a later partial scan without recounting older cells", () => {
    const source = { provider: "claude" as const, hostId: "mac", homePath: "/home/theo/.claude" };
    const complete = environment(
      "old",
      summary([bucket()], [source], USAGE_MERGE_COMPATIBLE_SINCE),
    );
    const partialSummary = summary(
      [
        bucket({ sourcePath: source.homePath, costUsd: 4, records: 2 }),
        bucket({
          day: "2026-08-08" as UsageDay,
          sourcePath: source.homePath,
          costUsd: 3,
          records: 1,
        }),
      ],
      [{ ...source, distinctSessions: 2 }],
    );
    const partial = environment("new", {
      ...partialSummary,
      readAt: "2026-08-08T01:00:00.000Z",
      sources: partialSummary.sources.map((entry) => ({ ...entry, status: "partial" as const })),
    });

    for (const ordered of [
      [complete, partial],
      [partial, complete],
    ]) {
      const merged = mergeUsage(ordered, USAGE_CONTRACT_VERSION);
      expect(merged.costUsd).toBe(13);
      expect(merged.records).toBe(6);
      expect(merged.sessions).toBe(2);
      expect(merged.daily.map(({ day, costUsd }) => [day, costUsd])).toEqual([
        ["2026-08-07", 10],
        ["2026-08-08", 3],
      ]);
      expect(merged.contributingEnvironments).toEqual(
        ordered.map(({ environmentId }) => environmentId),
      );
      expect(merged.duplicateSources).toEqual(["new: /home/theo/.claude"]);
    }

    const filtered = environment("new", {
      ...partial.summary,
      modelFilter: { exclude: [{ model: "claude-fable-5" }] },
    });
    const merged = mergeUsage([complete, filtered], USAGE_CONTRACT_VERSION);
    expect(merged.costUsd).toBe(10);
    expect(merged.sessions).toBe(1);
  });

  it("identifies an environment reporting an older contract version", () => {
    const merged = mergeUsage(
      [
        environment(
          "env-a",
          summary([bucket()], [{ provider: "claude", hostId: "mac", homePath: "/a" }]),
        ),
        environment(
          "env-b",
          summary(
            [bucket()],
            [{ provider: "claude", hostId: "linux", homePath: "/b" }],
            USAGE_MERGE_COMPATIBLE_SINCE - 1,
          ),
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(merged.costUsd).toBe(10);
    expect(merged.contractMismatches).toEqual([
      {
        environmentId: "env-b",
        direction: "serverBehind",
        contractVersion: USAGE_MERGE_COMPATIBLE_SINCE - 1,
      },
    ]);
  });

  it("keeps known usage when newer providers and bucket variants cannot be decoded", () => {
    const known = summary([bucket()], [{ provider: "claude", hostId: "mac", homePath: "/a" }]);
    const decoded = decodeSummary({
      ...known,
      buckets: [
        ...known.buckets,
        { ...bucket(), provider: "future-provider", costUsd: 100 },
        { ...bucket(), costSource: "future-pricing", costUsd: 200 },
      ],
      sources: [
        ...known.sources,
        {
          ...known.sources[0],
          fingerprint: {
            ...known.sources[0]?.fingerprint,
            provider: "future-provider",
          },
        },
      ],
    });
    expect(decoded).toEqual(known);
    const merged = mergeUsage([environment("env-a", decoded)], USAGE_CONTRACT_VERSION);
    expect(merged.costUsd).toBe(10);
    expect(merged.totalTokens).toBe(1160);
    expect(merged.contractMismatches).toEqual([]);
  });

  it("keeps two machines apart when hostname and home path collide", () => {
    const shape = { provider: "claude" as const, hostId: "mac", homePath: "/Users/theo/.claude" };
    const merged = mergeUsage(
      [
        environment("env-a", summary([bucket()], [{ ...shape, volumeId: "16777220:1234" }])),
        environment("env-b", summary([bucket()], [{ ...shape, volumeId: "16777221:9999" }])),
      ],
      USAGE_CONTRACT_VERSION,
    );

    expect(merged.costUsd).toBe(20);
    expect(merged.duplicateSources).toHaveLength(0);
  });

  describe("one directory seen from both sides of a Windows and WSL boundary", () => {
    // Fingerprints the reporter captured for one NTFS directory, read natively by
    // Windows and through the drvfs mount by WSL. Path and dev:ino both differ.
    const physicalSourceId = "physical-claude-projects";
    const windows = {
      provider: "claude" as const,
      hostId: "MainPC",
      homePath: "C:\\Users\\user\\.claude\\projects",
      volumeId: "1280555009:3659174697951285",
      physicalSourceId,
      distinctSessions: 142,
    };
    const wsl = {
      provider: "claude" as const,
      hostId: "MainPC",
      homePath: "/mnt/c/Users/user/.claude/projects",
      volumeId: "112:3659174697951287",
      physicalSourceId,
      distinctSessions: 142,
    };

    it("counts it once, whichever scan is newer", () => {
      const environments = [
        environment(
          "windows",
          summary([bucket({ sourcePath: windows.homePath, records: 22433 })], [windows]),
        ),
        environment("wsl", {
          ...summary([bucket({ sourcePath: wsl.homePath, records: 22432 })], [wsl]),
          readAt: "2026-08-07T00:05:00.000Z",
        }),
      ];

      for (const ordered of [environments, environments.toReversed()]) {
        const merged = mergeUsage(ordered, USAGE_CONTRACT_VERSION);
        expect(merged.sessions).toBe(142);
        expect(merged.records).toBe(22432);
        expect(merged.costUsd).toBe(10);
        expect(merged.contributingEnvironments).toEqual(["wsl"]);
        expect(merged.duplicateSources).toEqual([`windows: ${windows.homePath}`]);
      }
    });
  });
});

describe("usage timeline", () => {
  const now = new Date("2026-08-20T12:00:00Z");
  const merge = (buckets: readonly UsageBucket[]) =>
    mergeUsage(
      [
        environment(
          "a",
          summary(buckets, [
            { provider: "claude", hostId: "a", homePath: "/claude" },
            { provider: "codex", hostId: "a", homePath: "/codex" },
          ]),
        ),
      ],
      USAGE_CONTRACT_VERSION,
    );
  const window = (days: number) => ({ ...makeWindow(days, now), timeZone: "UTC" });
  const on = (date: number, costUsd: number, overrides: Partial<UsageBucket> = {}) =>
    bucket({ day: `2026-08-${String(date).padStart(2, "0")}` as UsageDay, costUsd, ...overrides });
  it("lines every agent and model up with the same days and ranks them by the metric", () => {
    const merged = merge([
      on(18, 4),
      on(20, 6, { model: "claude-opus-5" }),
      on(20, 3, {
        provider: "codex",
        model: "gpt-6-astra",
        totals: { ...bucket().totals, cachedInputTokens: 90_000 },
      }),
    ]);
    const cost = usageTimeline(merged, window(3), "cost");
    const rows = (list: typeof cost.models | typeof cost.providers) =>
      list.map(({ amounts }) => amounts.map((amount) => amount.costUsd));

    expect(cost.periods).toEqual(["2026-08-18", "2026-08-19", "2026-08-20"]);
    expect(rows(cost.providers)).toEqual([
      [4, 0, 6],
      [0, 0, 3],
    ]);
    expect(rows(cost.models)).toEqual([
      [0, 0, 6],
      [4, 0, 0],
      [0, 0, 3],
    ]);
    expect(usageTimeline(merged, window(3), "tokens").providers[0]?.totals.provider).toBe("codex");
    expect(usageMix(merged, "tokens").reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1);
  });

  const daily = (count: number, cost: (daysAgo: number) => number) =>
    Array.from({ length: count }, (_, index) => {
      const day = new Date(now.getTime() - index * 86_400_000).toISOString().slice(0, 10);
      return bucket({ day: day as UsageDay, costUsd: cost(index) });
    });
  const timelineOf = (buckets: readonly UsageBucket[], days: number) =>
    usageTimeline(merge(buckets), window(days), "cost");

  it("calls a week typical only from full weeks of real history, leaving today out", () => {
    using _clock = vi.spyOn(Date, "now").mockReturnValue(now.getTime());
    const spiky = daily(29, (ago) => (ago === 0 ? 500 : ago === 20 ? 90 : ago <= 7 ? 15 : 10));

    expect(timelineOf(spiky, 30).week).toEqual({ recent: 105, typical: 70 });
    expect(
      timelineOf(
        daily(20, () => 10),
        30,
      ).week,
    ).toBeNull();
    expect(timelineOf(spiky, 7).week).toBeNull();
  });

  it("includes the final day of a historical range in the chart and median", () => {
    using _clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(new Date("2026-08-21T12:00:00Z").getTime());
    const merged = merge([on(18, 1), on(19, 9), on(20, 4)]);
    const timeline = usageTimeline(merged, window(3), "cost");
    const clock = { locale: "en-US", hour12: true };
    expect(timeline.complete).toEqual([true, true, true]);
    expect(timeline.typicalDay).toBe(4);
    expect(usagePeriodLabel(timeline, 2, clock)).not.toContain("so far");
    expect(usageDisplay(merged, timeline, clock).title).toContain("2026");
  });

  it("ignores idle days when it names a typical one", () => {
    const weekdaysOnly = daily(30, (ago) => (ago % 7 < 2 ? 0 : 20));
    expect(timelineOf(weekdaysOnly, 30).typicalDay).toBe(20);
  });

  it("adds long windows up into calendar weeks without losing a day", () => {
    const { unit, periods, complete, amounts, models } = timelineOf(
      daily(90, () => 1),
      90,
    );
    const costs = amounts.map((amount) => amount.costUsd);

    expect([unit, periods[0], periods[1]]).toEqual(["week", "2026-05-23", "2026-05-25"]);
    expect(costs.reduce((sum, cost) => sum + cost, 0)).toBe(90);
    expect(costs.filter((_, index) => complete[index])).toEqual(Array(12).fill(7));
    expect(models[0]?.amounts).toEqual(amounts);
  });

  it("spaces the month labels apart and distinguishes years in long custom ranges", () => {
    const ticks = usageTicks(timelineOf([], 730), { locale: "en-US", hour12: true });
    expect(ticks.length).toBeLessThanOrEqual(4);
    expect(ticks[0]?.label).toContain("24");
    expect(ticks.at(-1)?.label).toContain("26");
  });

  it("only names a month that has started", () => {
    const lateDecember = { ...makeWindow(90, new Date("2026-12-30T12:00:00Z")), timeZone: "UTC" };
    const timeline = usageTimeline(merge([]), lateDecember, "cost");
    expect(usageTicks(timeline, { locale: "en", hour12: true }).map(({ label }) => label)).toEqual([
      "Nov",
      "Dec",
    ]);
  });

  it("tells usage without a known price apart from no usage and from free usage", () => {
    const display = (buckets: readonly UsageBucket[], metric: "cost" | "tokens" = "cost") => {
      const merged = merge(buckets);
      const timeline = usageTimeline(merged, window(3), metric);
      return {
        idle: timeline.idle,
        models: usageRows(timeline, null, "en").models.map(({ value, other }) => [value, other]),
        mix: usageMix(merged, metric).map(({ kind }) => kind),
      };
    };
    const unpriced = on(20, 0, { unpricedRecords: 5 });

    expect(display([])).toEqual({ idle: true, models: [], mix: [] });
    expect(display([unpriced])).toEqual({
      idle: false,
      models: [["-", "1.16K tokens"]],
      mix: [],
    });
    expect(display([unpriced], "tokens").models).toEqual([["1.16K", "Unpriced"]]);
    expect(display([on(20, 0)]).models).toEqual([["$0.00", "1.16K tokens"]]);
    expect(display([on(20, 12)]).mix).toEqual(["unsplit"]);
  });
});
