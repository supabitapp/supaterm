import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { expect, it } from "vite-plus/test";

import { usageLimitLedger } from "./usageLimitLedger.ts";
import { usageRunway } from "./usageLimitRunway.ts";
import { collectLimitAccounts, collectLimitPools } from "./usageLimits.ts";

it("keeps counting hidden Antigravity models toward the account", () => {
  const now = Date.parse("2026-09-03T12:00:00.000Z");
  const provider: ServerProvider = {
    driver: ProviderDriverKind.make("antigravity"),
    instanceId: ProviderInstanceId.make("antigravity"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-03T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-09-03T11:00:00.000Z",
      windows: [
        { id: "gemini-weekly", usedPercent: 100 },
        { id: "3p-weekly", usedPercent: 0 },
      ].map((window) => ({ ...window, kind: "weekly" as const, label: "Quota" })),
    },
  };
  const report = new Map([
    [
      EnvironmentId.make("env-a"),
      { entry: { target: { label: "A" } }, serverConfig: { providers: [provider] } },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(report), now);
  const shown = (showOtherModels: boolean) => {
    const ledger = usageLimitLedger(pools[0]!, now, showOtherModels);
    const { lanes, ready } = usageRunway(pools, now, showOtherModels);
    return {
      columns: ledger.columns.map(({ window }) => window.id),
      status: ledger.rows.map(({ status }) => status),
      lanes: lanes.flatMap((lane) => lane.entries.map(({ window }) => window.id)),
      ready,
    };
  };
  const counted = { status: ["partial"], ready: 1 };
  expect(shown(false)).toEqual({
    ...counted,
    columns: ["gemini-weekly"],
    lanes: ["gemini-weekly"],
  });
  expect(shown(true)).toEqual({
    ...counted,
    columns: ["gemini-weekly", "3p-weekly"],
    lanes: ["gemini-weekly", "3p-weekly"],
  });
});
