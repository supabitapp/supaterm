import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import { usageLimitLedger } from "./usageLimitLedger.ts";
import {
  type LimitAccount,
  collectProviderUsageLimits,
  withUsageLimitsCommands,
  collectLimitAccounts,
  collectLimitPools,
  elapsedShare,
  exhaustedUsageWindow,
  paceOf,
  paceRemainingPercent,
  usageLimitDisplayPercent,
  resolveNewThreadModelSelection,
} from "./usageLimits.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");

const window = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-03T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("new thread model fallback", () => {
  const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };
  const fallback = { instanceId: ProviderInstanceId.make("claude"), model: "claude-fable-5-1" };
  const limited = provider({
    usageLimits: {
      checkedAt: "2026-09-03T11:00:00.000Z",
      windows: [{ ...window, usedPercent: 100 }],
    },
  });
  const available = provider({
    instanceId: fallback.instanceId,
    driver: ProviderDriverKind.make("claudeAgent"),
  });

  const defaults = {
    defaultSelection: selection,
    fallbackSelection: fallback,
    providers: [limited, available],
    now,
  };
  it.each([
    ["exhausted default", {}, fallback],
    ["explicit selection", { explicitSelection: selection }, selection],
    ["expired window", { now: Date.parse("2026-09-04T00:00:00Z") }, selection],
    [
      "environment disabled",
      {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: {
            [fallback.instanceId]: { driver: available.driver, enabled: false, config: {} },
          },
        },
      },
      selection,
    ],
  ] as const)("resolves %s", (_name, overrides, expected) => {
    expect(resolveNewThreadModelSelection({ ...defaults, ...overrides }).selection).toEqual(
      expected,
    );
  });
  it.each([
    { enabled: false },
    { auth: { status: "unauthenticated" as const } },
    { usageLimits: limited.usageLimits },
  ])("rejects an unusable fallback: %j", (overrides) => {
    expect(
      resolveNewThreadModelSelection({
        ...defaults,
        providers: [limited, { ...available, ...overrides }],
      }).selection,
    ).toEqual(selection);
  });
  const monthlySpend = {
    id: "monthly_spend",
    kind: "monthly",
    label: "Monthly spend",
    usedPercent: 100,
  } as const;
  const spentSession = { ...window, usedPercent: 100 };
  it.each([
    [
      "with room in its plan windows",
      [
        { ...window, usedPercent: 18 },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 4 },
        monthlySpend,
      ],
      undefined,
      null,
    ],
    [
      "with an exhausted session",
      [monthlySpend, spentSession],
      spentSession,
      spentSession.resetsAt,
    ],
    ["with only a monthly spend cap", [monthlySpend], monthlySpend, null],
  ] as const)("resolves a Claude default %s", (_name, windows, expectedWindow, resetsAt) => {
    const claude = { ...available, usageLimits: { checkedAt: available.checkedAt, windows } };
    const result = resolveNewThreadModelSelection({
      defaultSelection: fallback,
      fallbackSelection: selection,
      providers: [claude, provider({})],
      now,
    });
    expect(result).toEqual(
      expectedWindow
        ? { selection, fallback: { provider: claude, resetsAt } }
        : { selection: fallback, fallback: null },
    );
    expect(exhaustedUsageWindow(claude, now)).toEqual(expectedWindow);
  });
  it.each([undefined])("treats an unknown reset as exhausted: %s", (resetsAt) => {
    expect(
      exhaustedUsageWindow(
        provider({
          usageLimits: {
            checkedAt: limited.checkedAt,
            windows: [{ ...window, usedPercent: 100, resetsAt }],
          },
        }),
        now,
      ),
    ).toBeDefined();
  });
  it.each([
    ["cursor", ["autoPercentUsed"], "claude-opus-5-5", false, undefined, undefined],
    ["cursor", ["autoPercentUsed"], "composer-2.5", false, undefined, undefined],
    ["cursor", ["autoPercentUsed", "apiPercentUsed"], "composer-2.5", true, undefined, undefined],
    ["antigravity", ["gemini-weekly"], "claude-opus-5-5", false, undefined, undefined],
    ["antigravity", ["3p-weekly"], "claude-opus-5-5", true, undefined, undefined],
    ["antigravity", ["gemini-weekly"], "antigravity-default", true, undefined, undefined],
    ["codex", ["individual"], "gpt-5.5", true, undefined, undefined],
    ["antigravity", ["3p-5h"], "gemini-4-carbon", false, undefined, undefined],
    ["antigravity", ["3p-5h"], "claude-opus-5-5", true, undefined, undefined],
    ["antigravity", ["3p-5h"], "antigravity-default", false, undefined, undefined],
    ["antigravity", ["gemini-5h"], "antigravity-default", true, undefined, undefined],
    ["opencode", ["go_weekly"], "opencode/big-pickle", false, undefined, undefined],
    ["opencode", ["go_weekly"], "opencode-go/big-pickle", true, undefined, undefined],
    ["opencode", ["budget_model"], "opencode/other", false, ["opencode/limited"], undefined],
    ["opencode", ["budget_model"], "opencode/limited", true, ["opencode/limited"], undefined],
    [
      "opencode",
      ["budget_all"],
      "anthropic/claude",
      false,
      undefined,
      ["opencode", "console-custom"],
    ],
    ["opencode", ["budget_all"], "opencode/model", true, undefined, ["opencode", "console-custom"]],
  ] as const)(
    "matches %s pools %s to %s",
    (driver, ids, model, usesFallback, modelIds, providerIds) => {
      const defaultSelection = { ...selection, model };
      expect(
        resolveNewThreadModelSelection({
          ...defaults,
          defaultSelection,
          providers: [
            provider({
              driver: ProviderDriverKind.make(driver),
              // Antigravity's saved default is an alias of the model the instance advertises.
              models: [
                {
                  slug: "gemini-4-carbon",
                  name: "Gemini 4 Carbon",
                  isCustom: false,
                  aliases: ["antigravity-default"],
                  capabilities: null,
                },
              ],
              usageLimits: {
                checkedAt: limited.checkedAt,
                windows: ids.map((id) => ({
                  ...window,
                  id,
                  usedPercent: 100,
                  ...(modelIds === undefined ? {} : { modelIds }),
                  ...(providerIds === undefined ? {} : { providerIds }),
                })),
              },
            }),
            available,
          ],
        }).selection,
      ).toEqual(usesFallback ? fallback : defaultSelection);
    },
  );
});

describe("pace", () => {
  it("shows consumed quota and elapsed pace when used display is selected", () => {
    expect(usageLimitDisplayPercent(80, false)).toBe(80);
    expect(usageLimitDisplayPercent(80, true)).toBe(20);
    expect(usageLimitDisplayPercent(40, true)).toBe(60);
    expect(usageLimitDisplayPercent(100, true)).toBe(0);
    expect(usageLimitDisplayPercent(0, true)).toBe(100);
  });
  it("places the clock three fifths through a five-hour window with two hours left", () => {
    expect(elapsedShare(window, now)).toBeCloseTo(0.6);
    expect(paceRemainingPercent(window, now)).toBe(40);
    expect(paceOf(window, now)).toBe("under");
    expect(paceOf({ ...window, usedPercent: 62 }, now)).toBe("on");
    expect(paceOf({ ...window, usedPercent: 80 }, now)).toBe("ahead");
  });
});

describe("pools", () => {
  const checkedAt = "2026-09-03T11:00:00.000Z";
  const weekly = {
    id: "seven_day",
    kind: "weekly",
    label: "Weekly",
    windowDurationMins: 7 * 24 * 60,
    resetsAt: "2026-09-06T12:00:00.000Z",
  } as const;
  const claude = ProviderDriverKind.make("claudeAgent");
  const laptop = { entry: { target: { label: "Laptop" } } };

  it("merges one account reported on two environments into one entry", () => {
    const native = provider({
      driver: claude,
      instanceId: ProviderInstanceId.make("claude"),
      auth: { status: "authenticated", email: "Same@example.com" },
      usageLimits: { checkedAt, windows: [{ ...window, usedPercent: 40 }] },
    });
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [native] } }],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: {
            providers: [
              {
                ...native,
                usageLimits: {
                  checkedAt: "2026-09-03T11:30:00.000Z",
                  windows: [{ ...window, usedPercent: 55 }],
                },
              },
            ],
          },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      key: "env-a:claude",
      redeem: { environmentId: "env-b", input: { instanceId: "claude" } },
      environments: [
        { environmentId: "env-a", label: "Laptop" },
        { environmentId: "env-b", label: "Desktop" },
      ],
    });
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(55);
    expect(
      accounts[0]?.readings?.map((reading) => [reading.label, reading.windows[0]?.usedPercent]),
    ).toEqual([
      ["Desktop", 55],
      ["Laptop", 40],
    ]);
    const ledger = usageLimitLedger(collectLimitPools(accounts, now)[0]!, now);
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.columns[0]?.remaining).toBe(45);
    expect(ledger.columns[0]?.steps).toHaveLength(1);
  });

  it("merges OpenCode Go limits from machines with the same API key", () => {
    const go = provider({
      driver: ProviderDriverKind.make("opencode"),
      instanceId: ProviderInstanceId.make("opencode"),
      auth: { status: "authenticated" },
      usageLimits: {
        checkedAt,
        credentialFingerprint: "shared-go-key",
        windows: [{ ...window, id: "go_rolling", usedPercent: 3 }],
      },
    });
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [go] } }],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: {
            providers: [
              {
                ...go,
                usageLimits: {
                  ...go.usageLimits!,
                  checkedAt: "2026-09-03T11:30:00.000Z",
                  windows: [{ ...window, id: "go_rolling", usedPercent: 4 }],
                },
              },
            ],
          },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.environments).toEqual([
      { environmentId: "env-a", label: "Laptop" },
      { environmentId: "env-b", label: "Desktop" },
    ]);
    expect(collectLimitPools(accounts, now)[0]?.windows[0]?.members).toHaveLength(1);
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(4);

    const differentKey = {
      ...go,
      usageLimits: { ...go.usageLimits!, credentialFingerprint: "other-go-key" },
    };
    input.set(EnvironmentId.make("env-b"), {
      entry: { target: { label: "Desktop" } },
      serverConfig: { providers: [differentKey] },
    });
    expect(collectLimitAccounts(input)).toHaveLength(2);

    input.set(EnvironmentId.make("env-a"), {
      ...laptop,
      serverConfig: {
        providers: [{ ...go, auth: { status: "authenticated", email: "same@example.com" } }],
      },
    });
    input.set(EnvironmentId.make("env-b"), {
      entry: { target: { label: "Desktop" } },
      serverConfig: {
        providers: [
          { ...differentKey, auth: { status: "authenticated", email: "SAME@example.com" } },
        ],
      },
    });
    expect(collectLimitAccounts(input)).toHaveLength(1);
  });

  it("takes windows from a fresher read but credits and redeem from the one that reported them", () => {
    const native = provider({
      driver: claude,
      instanceId: ProviderInstanceId.make("claude"),
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: {
        checkedAt,
        windows: [{ ...window, usedPercent: 40 }],
        resetCredits: { availableCount: 2 },
      },
    });
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [native] } }],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: {
            providers: [
              {
                ...native,
                usageLimits: {
                  checkedAt: "2026-09-03T11:30:00.000Z",
                  windows: [{ ...window, usedPercent: 55 }],
                },
              },
            ],
          },
        },
      ],
    ]);
    const [account] = collectLimitAccounts(input);
    expect(account?.limits.windows[0]?.usedPercent).toBe(55);
    expect(account?.limits.resetCredits?.availableCount).toBe(2);
    expect(account?.redeem).toMatchObject({
      environmentId: "env-a",
      label: "Laptop",
      input: { instanceId: "claude" },
    });
  });

  it("redeems on the environment whose snapshot supplied the credits on show", () => {
    const stale = provider({
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: {
        checkedAt,
        windows: [window],
        resetCredits: { availableCount: 0 },
      },
    });
    const fresh = {
      ...stale,
      usageLimits: {
        checkedAt: "2026-09-03T11:30:00.000Z",
        windows: [window],
        resetCredits: { availableCount: 2 },
      },
    };
    const input = new Map([
      [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [stale] } }],
      [
        EnvironmentId.make("env-b"),
        { entry: { target: { label: "Desktop" } }, serverConfig: { providers: [fresh] } },
      ],
    ]);
    const [account] = collectLimitAccounts(input);
    expect(account?.limits.resetCredits?.availableCount).toBe(2);
    expect(account?.redeem).toMatchObject({
      environmentId: "env-b",
      label: "Desktop",
      input: { instanceId: "codex" },
    });
  });

  it("invalidates a reset confirmation on refresh only when the login is unidentified", () => {
    const read = (at: string, email?: string) => {
      const login = provider({
        auth: { status: "authenticated", email },
        usageLimits: { checkedAt: at, windows: [window], resetCredits: { availableCount: 1 } },
      });
      const [account] = collectLimitAccounts(
        new Map([
          [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [login] } }],
        ]),
      );
      return account!.redeem;
    };
    const later = "2026-09-03T11:30:00.000Z";
    expect(read(checkedAt)).not.toEqual(read(later));
    expect(read(checkedAt, "same@example.com")).toEqual(read(later, "same@example.com"));
  });

  it("keeps one email in two workspaces apart while merging each workspace's duplicates", () => {
    const login = (instanceId: string, usedPercent: number, workspaceId?: string) =>
      provider({
        instanceId: ProviderInstanceId.make(instanceId),
        auth: {
          status: "authenticated",
          email: "same@example.com",
          ...(workspaceId ? { workspaceId } : {}),
        },
        usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent }] },
      });
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [login("business", 8, "ws-business"), login("personal", 26, "ws-plus")],
          },
        },
      ],
      [
        EnvironmentId.make("env-b"),
        {
          entry: { target: { label: "Desktop" } },
          serverConfig: { providers: [login("personal", 26, "ws-plus"), login("unknown", 50)] },
        },
      ],
    ]);
    const accounts = collectLimitAccounts(input);
    expect(accounts.map((account) => account.key)).toEqual([
      "env-a:business",
      "env-a:personal",
      "env-b:unknown",
    ]);
    expect(accounts[0]?.limits.windows[0]?.usedPercent).toBe(8);
    expect(accounts[1]?.environments.map((environment) => environment.label)).toEqual([
      "Laptop",
      "Desktop",
    ]);
  });

  it("joins a report without a workspace to the only workspace signed in with its email", () => {
    const native = provider({
      driver: claude,
      auth: { status: "authenticated", email: "same@example.com", workspaceId: "org-a" },
      usageLimits: { checkedAt, windows: [window] },
    });
    const withoutWorkspace = provider({
      driver: claude,
      instanceId: ProviderInstanceId.make("claude"),
      auth: { status: "authenticated", email: "same@example.com" },
      usageLimits: { checkedAt, windows: [window] },
    });
    const withOther = (other: ServerProvider) =>
      new Map([
        [EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers: [native, other] } }],
        [
          EnvironmentId.make("env-b"),
          {
            entry: { target: { label: "Desktop" } },
            serverConfig: { providers: [withoutWorkspace] },
          },
        ],
      ]);
    const unrelated = provider({ instanceId: ProviderInstanceId.make("codex-2") });
    expect(collectLimitAccounts(withOther(unrelated)).map((account) => account.key)).toEqual([
      "env-a:codex",
    ]);
    const unreadable = provider({
      ...native,
      instanceId: ProviderInstanceId.make("team"),
      auth: { ...native.auth, workspaceId: "org-b" },
      usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
    });
    expect(collectLimitAccounts(withOther(unreadable)).map((account) => account.key)).toEqual([
      "env-a:codex",
      "env-b:claude",
    ]);
  });

  it("pools Codex windows by kind, whichever slot reported them", () => {
    const codexAccount = (id: string, slots: readonly string[]) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        usageLimits: {
          checkedAt,
          windows: slots.map((slot) => ({ ...weekly, id: slot, usedPercent: 50 })),
        },
      });
    const pooled = (providers: ServerProvider[]) =>
      collectLimitPools(
        collectLimitAccounts(
          new Map([[EnvironmentId.make("env-a"), { ...laptop, serverConfig: { providers } }]]),
        ),
        now,
      )[0]?.windows ?? [];
    for (const order of [
      [codexAccount("business", ["primary"]), codexAccount("plus", ["secondary"])],
      [codexAccount("plus", ["secondary"]), codexAccount("business", ["primary"])],
    ]) {
      const windows = pooled(order);
      expect(windows.map((window) => window.id)).toEqual(["weekly"]);
      expect(windows[0]?.members).toHaveLength(2);
    }
    expect(
      pooled([codexAccount("a", ["secondary"]), codexAccount("b", ["primary", "secondary"])]).map(
        (window) => window.id,
      ),
    ).toEqual(["weekly", "weekly:secondary"]);
  });

  it("keeps Codex monthly subscription usage separate from individual credit caps", () => {
    const monthly = {
      id: "primary",
      kind: "monthly",
      label: "Monthly",
      usedPercent: 20,
      windowDurationMins: 30 * 24 * 60,
    } as const;
    const individual = {
      id: "individual",
      kind: "monthly",
      label: "Monthly credit limit",
      usedPercent: 100,
    } as const;
    const account = (id: string, windows: LimitAccount["limits"]["windows"]): LimitAccount => ({
      key: id,
      driver: ProviderDriverKind.make("codex"),
      displayName: id,
      email: undefined,
      plan: undefined,
      accentColor: undefined,
      environments: [],
      redeem: {
        environmentId: EnvironmentId.make("env-a"),
        label: "Laptop",
        identity: id,
        input: { instanceId: ProviderInstanceId.make(id) },
      },
      limits: { checkedAt, windows },
    });

    for (const accounts of [
      [account("a", [monthly]), account("b", [individual])],
      [account("a", [individual]), account("b", [monthly])],
      [account("a", [monthly, individual]), account("b", [individual])],
      [account("a", [individual, monthly]), account("b", [monthly])],
    ]) {
      const [pool] = collectLimitPools(accounts, now);
      const rows = new Map(pool?.windows.map((row) => [row.id, row]));
      expect(rows.size).toBe(2);
      const subscription = rows.get("monthly");
      const credits = rows.get("monthly:individual");
      expect(subscription).toMatchObject({ label: "Monthly", remainingPercent: 80 });
      expect(credits).toMatchObject({ label: "Monthly credit limit", remainingPercent: 0 });
      expect(subscription?.members.every((member) => member.window.id === "primary")).toBe(true);
      expect(credits?.members.every((member) => member.window.id === "individual")).toBe(true);
    }
  });

  it("weights pooled Codex quota and resets by each account's plan capacity", () => {
    const [pool] = collectLimitPools(
      collectLimitAccounts(
        new Map([
          [
            EnvironmentId.make("env-a"),
            {
              ...laptop,
              serverConfig: {
                providers: (
                  [
                    ["pro", "ChatGPT Pro 200 Subscription", 100, weekly.resetsAt],
                    ["plus", "ChatGPT Plus Subscription", 0, weekly.resetsAt],
                    ["expired", "Business", 0, checkedAt],
                  ] as const
                ).map(([id, plan, usedPercent, resetsAt]) =>
                  provider({
                    instanceId: ProviderInstanceId.make(id),
                    auth: {
                      status: "authenticated",
                      email: `${id}@example.com`,
                      label: plan,
                    },
                    usageLimits: {
                      checkedAt,
                      windows: [{ ...weekly, id: "secondary", usedPercent, resetsAt }],
                    },
                  }),
                ),
              },
            },
          ],
        ]),
      ),
      now,
    );
    const [pooledWeekly] = pool?.windows ?? [];
    // The expired plan stays visible without changing the 20:1 split between current plans.
    expect(pooledWeekly?.members).toHaveLength(3);
    expect(pooledWeekly?.remainingPercent).toBe(5);
    expect(usageLimitLedger(pool!, now).columns[0]).toMatchObject({ current: 2, remaining: 5 });
    expect(
      pooledWeekly?.resets.map(({ member, restoresPercent }) => [
        member.account.email,
        restoresPercent,
      ]),
    ).toContainEqual(["pro@example.com", 95]);
  });

  it("pools windows by id across accounts and orders resets by when they land", () => {
    const input = new Map([
      [
        EnvironmentId.make("env-a"),
        {
          ...laptop,
          serverConfig: {
            providers: [
              provider({
                instanceId: ProviderInstanceId.make("a"),
                driver: claude,
                usageLimits: {
                  checkedAt,
                  windows: [
                    { ...window, usedPercent: 80, resetsAt: "2026-09-03T13:00:00.000Z" },
                    { ...weekly, usedPercent: 20 },
                  ],
                },
              }),
              provider({
                instanceId: ProviderInstanceId.make("b"),
                driver: claude,
                usageLimits: { checkedAt, windows: [{ ...window, usedPercent: 40 }] },
              }),
              provider({
                instanceId: ProviderInstanceId.make("c"),
                usageLimits: { checkedAt, windows: [{ ...weekly, usedPercent: 50 }] },
              }),
              provider({
                instanceId: ProviderInstanceId.make("unsupported"),
                driver: claude,
                usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
              }),
            ],
          },
        },
      ],
    ]);
    const pools = collectLimitPools(collectLimitAccounts(input), now);
    expect(pools.map((pool) => [pool.driver, pool.accounts.length])).toEqual([
      ["claudeAgent", 2],
      ["codex", 1],
    ]);
    const [session, week] = pools[0]!.windows;
    const untimed = collectLimitPools(
      collectLimitAccounts(input).map((account) =>
        account.key === "env-a:b"
          ? {
              ...account,
              limits: {
                ...account.limits,
                windows: account.limits.windows.map((w) => ({ ...w, resetsAt: undefined })),
              },
            }
          : account,
      ),
      now,
    );
    expect(untimed[0]?.windows[0]?.pace).toBe("on");
    expect(session).toMatchObject({
      id: "five_hour",
      remainingPercent: 40,
      usedPercent: 60,
      pace: "under",
    });
    expect(
      session?.resets.map((reset) => [reset.member.account.key, reset.restoresPercent]),
    ).toEqual([
      ["env-a:a", 40],
      ["env-a:b", 20],
    ]);
    expect(week).toMatchObject({ id: "seven_day", remainingPercent: 80, members: [{}] });
    // Codex reports `primary` for both its five-hour and (on Go) monthly window.
    const mixed = collectLimitPools(
      [
        ...collectLimitAccounts(input),
        {
          key: "go",
          driver: claude,
          displayName: "Go",
          email: undefined,
          plan: undefined,
          accentColor: undefined,
          environments: [],
          redeem: {
            environmentId: EnvironmentId.make("env-a"),
            label: "Laptop",
            identity: "go",
            input: { instanceId: ProviderInstanceId.make("go") },
          },
          limits: {
            checkedAt,
            windows: [
              {
                id: "five_hour",
                kind: "monthly",
                label: "Monthly",
                usedPercent: 82,
                windowDurationMins: 30 * 24 * 60,
                resetsAt: "2026-09-14T12:00:00.000Z",
              },
            ],
          },
        },
      ],
      now,
    );
    expect(mixed[0]?.windows.map((window) => [window.kind, window.members.length])).toEqual([
      ["session", 2],
      ["weekly", 1],
      ["monthly", 1],
    ]);
    expect(session?.members.map((member) => member.account.key)).toEqual(["env-a:a", "env-a:b"]);
    expect(pools[0]?.accounts.map((account) => account.key)).toEqual(["env-a:a", "env-a:b"]);

    // Changing reset order must preserve the rounded percentages for the same readings.
    for (const { readings, used, left } of [
      { readings: [94, 94.3, 97.9, 99.8], used: 97, left: 4 },
      { readings: [70, 87, 85.50000000000001, 1e-30, 1e-30], used: 49, left: 51 },
    ]) {
      const resetTimes = readings.map((_, index) => `2026-09-03T1${3 + index}:00:00.000Z`);
      for (const order of [resetTimes, [...resetTimes].reverse()]) {
        const [pooled] = collectLimitPools(
          readings.map((usedPercent, index) => ({
            key: `pooled-${index}`,
            driver: claude,
            displayName: `Pooled ${index}`,
            email: undefined,
            plan: undefined,
            accentColor: undefined,
            environments: [],
            redeem: {
              environmentId: EnvironmentId.make("env-a"),
              label: "Laptop",
              identity: `pooled-${index}`,
              input: { instanceId: ProviderInstanceId.make(`pooled-${index}`) },
            },
            limits: { checkedAt, windows: [{ ...window, usedPercent, resetsAt: order[index] }] },
          })),
          now,
        );
        expect(pooled?.windows[0]).toMatchObject({ usedPercent: used, remainingPercent: left });
      }
    }
  });
});

describe("pooled account columns", () => {
  const weekly = {
    ...window,
    id: "seven_day",
    kind: "weekly",
    label: "Weekly",
    windowDurationMins: 7 * 24 * 60,
  } as const;
  const account = (key: string, windows: LimitAccount["limits"]["windows"]): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: key,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    redeem: {
      environmentId: EnvironmentId.make("env-a"),
      label: "Laptop",
      identity: key,
      input: { instanceId: ProviderInstanceId.make(key) },
    },
    limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
  });

  it.each([
    ["claudeAgent", "13:00", 40, "14:00", 100],
    ["claudeAgent", "15:00", 100, "15:00", 100],
    ["codex", "15:00", 40, "14:00", 60],
  ] as const)(
    "%s session resetting at %s with %i percent spent becomes usable at %s with %i percent restored",
    (driver, sessionReset, usedPercent, usableAt, restoresPercent) => {
      const at = (time: string) => `2026-09-03T${time}:00.000Z`;
      const a = {
        ...account("a", [
          {
            ...window,
            id: driver === "codex" ? "primary" : window.id,
            usedPercent,
            resetsAt: at(sessionReset),
          },
          {
            ...weekly,
            id: driver === "codex" ? "secondary" : weekly.id,
            usedPercent: 100,
            resetsAt: at("14:00"),
          },
        ]),
        driver: ProviderDriverKind.make(driver),
      };
      const [session] = collectLimitPools([a], now)[0]!.windows;
      expect.soft(session?.remainingPercent).toBe(0);
      expect(session?.resets[0]).toMatchObject({
        at: Date.parse(at(usableAt)),
        restoresPercent,
      });
    },
  );

  it("separates spent and locked balances when the week unlocks before the session refills", () => {
    const paused = account("paused", [
      { ...window, usedPercent: 30, resetsAt: "2026-09-03T15:00:00Z" },
      { ...weekly, usedPercent: 100 },
    ]);
    const other = account("ready", [
      { ...window, usedPercent: 50, resetsAt: "2026-09-03T16:00:00Z" },
      { ...weekly, usedPercent: 25, resetsAt: "2026-09-05T00:00:00Z" },
    ]);
    const pool = collectLimitPools([paused, other], now)[0]!;
    const ledger = usageLimitLedger(pool, now);
    expect(ledger.ready).toBe(1);
    expect(ledger.rows.find((row) => row.account.key === "paused")?.cells[0]).toMatchObject({
      remaining: 70,
      locked: true,
      unlock: Date.parse(weekly.resetsAt),
    });
    const session = ledger.columns[0]!;
    expect(session).toMatchObject({ remaining: 25, locked: 35, used: 40 });
    expect(session.steps.map((step) => [step.after, step.used, step.ready])).toEqual([
      [60, 40, 2],
      [75, 25, 2],
      [100, 0, 2],
    ]);
  });

  it("excludes weekly-blocked sessions from the pool without changing snapshots or model allowances", () => {
    const blocked = account("blocked", [
      window,
      { ...weekly, usedPercent: 100 },
      { ...weekly, id: "seven_day_fable", usedPercent: 20 },
    ]);
    const accounts = [
      blocked,
      account("available", [
        { ...window, usedPercent: 20 },
        { ...weekly, usedPercent: 99 },
        { ...weekly, id: "seven_day_fable", usedPercent: 40 },
      ]),
      { ...blocked, key: "cursor", driver: ProviderDriverKind.make("cursor") },
    ];
    const snapshot = structuredClone(accounts);
    const [claude, cursor] = collectLimitPools(accounts, now);
    expect.soft(claude?.windows.map((row) => row.remainingPercent)).toEqual([40, 1, 70]);
    expect.soft(cursor?.windows.map((row) => row.remainingPercent)).toEqual([60, 0, 80]);
    expect(accounts).toEqual(snapshot);
  });

  it.each([false, true])("groups Antigravity model families (unnamed: %s)", (unnamed) => {
    const firstId = unnamed ? "alpha" : "zeta";
    const firstLabel = unnamed ? "Antigravity" : "Gemini Models";
    const secondId = "beta";
    const secondLabel = unnamed ? "Antigravity" : "Claude and GPT models";
    const antigravity = ProviderDriverKind.make("antigravity");
    const interleaved = [
      {
        id: `${firstId}-weekly`,
        kind: "weekly" as const,
        label: unnamed ? "Antigravity weekly" : "Weekly",
        usedPercent: 55,
        windowDurationMins: 10_080,
        resetsAt: "2026-09-03T12:00:00.000Z",
      },
      {
        id: `${secondId}-5h`,
        kind: "session" as const,
        label: `${secondLabel} · 5-hour`,
        usedPercent: 10,
        windowDurationMins: 300,
      },
      {
        id: `${firstId}-5h`,
        kind: "session" as const,
        label: `${firstLabel} · 5-hour`,
        usedPercent: 80,
        windowDurationMins: 300,
      },
      {
        id: `${secondId}-weekly`,
        kind: "weekly" as const,
        label: unnamed ? "Antigravity weekly" : "Claude and GPT weekly",
        usedPercent: 25,
        windowDurationMins: 10_080,
      },
    ];
    const [pool] = collectLimitPools(
      [
        {
          key: "antigravity:a@example.com",
          driver: antigravity,
          displayName: "Antigravity",
          email: "a@example.com",
          plan: undefined,
          accentColor: undefined,
          environments: [{ environmentId: EnvironmentId.make("env-a"), label: "Laptop" }],
          redeem: {
            environmentId: EnvironmentId.make("env-a"),
            label: "Laptop",
            identity: "antigravity",
            input: { instanceId: ProviderInstanceId.make("antigravity") },
          },
          limits: { checkedAt: "2026-09-03T11:00:00.000Z", windows: interleaved },
        },
      ],
      now,
    );
    expect(pool?.windows.map((row) => row.id)).toEqual([
      `${firstId}-5h`,
      `${firstId}-weekly`,
      `${secondId}-5h`,
      `${secondId}-weekly`,
    ]);
    const ledger = usageLimitLedger(pool!, now);
    expect(ledger.ready).toBe(1);
    expect(ledger.columns.map((column) => column.ready)).toEqual([0, 0, 1, 1]);

    const agyInstance = provider({
      driver: antigravity,
      instanceId: ProviderInstanceId.make("antigravity"),
      usageLimits: { checkedAt: "2026-09-03T11:00:00.000Z", windows: interleaved },
    });
    const report = collectProviderUsageLimits(agyInstance.instanceId, [agyInstance], now);
    expect(report?.accounts[0]?.limits.windows.map((row) => row.id)).toEqual([
      `${firstId}-5h`,
      `${firstId}-weekly`,
      `${secondId}-5h`,
      `${secondId}-weekly`,
    ]);
  });
});

describe("/usage-limits", () => {
  const limits = { checkedAt: "2026-09-03T11:00:00.000Z", windows: [window] };
  const selected = provider({
    usageLimits: limits,
    auth: { status: "authenticated", email: "same@example.com" },
  });
  it("keeps unidentified custom instances separate, filtering by driver", () => {
    const report = collectProviderUsageLimits(
      selected.instanceId,
      [
        selected,
        provider({
          instanceId: ProviderInstanceId.make("codex-work"),
          displayName: "Work",
          accentColor: "#2563eb",
          usageLimits: { ...limits, resetCredits: { availableCount: 2 } },
        }),
        provider({
          driver: ProviderDriverKind.make("claude"),
          instanceId: ProviderInstanceId.make("claude"),
          usageLimits: limits,
        }),
      ],
      now,
    );
    expect(report?.createdAt).toBe("2026-09-03T12:00:00.000Z");
    expect(report?.accounts.map((account) => account.instanceId)).toEqual(["codex", "codex-work"]);
    expect(report?.accounts[1]).toMatchObject({
      displayName: "Work",
      accentColor: "#2563eb",
      limits: { resetCredits: { availableCount: 2 } },
    });
  });

  it("keeps a failed probe and offers nothing without limits", () => {
    const failed = provider({ usageLimits: { ...limits, unavailable: { reason: "probeFailed" } } });
    expect(
      collectProviderUsageLimits(selected.instanceId, [failed], now)?.accounts.map(
        (account) => account.instanceId,
      ),
    ).toEqual(["codex"]);
    expect(collectProviderUsageLimits(selected.instanceId, [provider({})], now)).toBeNull();
    expect(
      collectProviderUsageLimits(
        selected.instanceId,
        [provider({ enabled: false, usageLimits: limits })],
        now,
      ),
    ).toBeNull();
  });

  it("advertises global and workspace commands only for providers present in Limits", () => {
    const withWorkspace = provider({
      workspaceSnapshots: [
        { cwd: "/tmp/project", checkedAt: limits.checkedAt, slashCommands: [], skills: [] },
      ],
    });
    const [supported] = withUsageLimitsCommands([{ ...withWorkspace, usageLimits: limits }]);
    expect(supported?.slashCommands.map((command) => command.name)).toEqual(["usage-limits"]);
    expect(
      supported?.workspaceSnapshots?.[0]?.slashCommands.map((command) => command.name),
    ).toEqual(["usage-limits"]);
    expect(withUsageLimitsCommands([withWorkspace])[0]?.slashCommands).toEqual([]);
    const ownCommand = provider({
      slashCommands: [{ name: "usage-limits", description: "Provider's own" }],
    });
    expect(withUsageLimitsCommands([ownCommand])[0]?.slashCommands).toEqual([
      { name: "usage-limits", description: "Provider's own" },
    ]);
    const unrelated = provider({ driver: ProviderDriverKind.make("claudeAgent") });
    const disabled = provider({ ...unrelated, enabled: false, usageLimits: limits });
    const mixed = withUsageLimitsCommands([selected, withWorkspace, unrelated, disabled]);
    expect(mixed.map((entry) => entry.slashCommands.map((command) => command.name))).toEqual([
      ["usage-limits"],
      ["usage-limits"],
      [],
      [],
    ]);
    expect(mixed[2]).toBe(unrelated);
    expect(mixed[3]).toBe(disabled);
  });
});
