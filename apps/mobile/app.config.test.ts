import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({
    APP_VARIANT: process.env.APP_VARIANT,
    SUPATERM_IOS_PERSONAL_TEAM: process.env.SUPATERM_IOS_PERSONAL_TEAM,
    SUPATERM_IOS_PERSONAL_TEAM_BUNDLE_ID: process.env.SUPATERM_IOS_PERSONAL_TEAM_BUNDLE_ID,
    EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE: process.env.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE,
    SUPATERM_SHOWCASE_CAPTURE_BUILD: process.env.SUPATERM_SHOWCASE_CAPTURE_BUILD,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(
  variant: string | undefined,
  overrides: Readonly<Record<string, string>> = {},
) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  vi.stubEnv("SUPATERM_IOS_PERSONAL_TEAM", overrides.SUPATERM_IOS_PERSONAL_TEAM ?? "0");
  vi.stubEnv("SUPATERM_IOS_PERSONAL_TEAM_BUNDLE_ID", "com.example.supaterm");
  vi.stubEnv(
    "EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE",
    overrides.EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE ?? "0",
  );
  vi.stubEnv("SUPATERM_SHOWCASE_CAPTURE_BUILD", overrides.SUPATERM_SHOWCASE_CAPTURE_BUILD ?? "0");
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.supaterm.mobile"],
  ["production", "com.supaterm.mobile"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
});

it("keeps the legacy group first and gives production its own credential App Group", async () => {
  const { ios } = await loadConfig("production");
  const source = "$(AppIdentifierPrefix)com.supaterm.mobile";
  const destination = "group.com.supaterm.mobile.credentials";
  expect(ios?.appleTeamId).toBe("9ZLSJ2GN2B");
  expect(ios?.entitlements?.["keychain-access-groups"]).toEqual([source]);
  expect(ios?.entitlements?.["com.apple.security.application-groups"]).toEqual([
    "group.com.supaterm.mobile",
    destination,
  ]);
  expect(ios?.infoPlist).toMatchObject({
    SupatermCredentialKeychainGroup: destination,
    SupatermLegacyCredentialKeychainGroup: source,
  });
});

it.each([
  ["development", {}, "com.supaterm.mobile.dev"],
  ["preview", {}, "com.supaterm.mobile.preview"],
  ["production", { SUPATERM_IOS_PERSONAL_TEAM: "1" }, "com.example.supaterm"],
  ["production", { EXPO_PUBLIC_SUPATERM_BEHAVIOR_PROBE: "1" }, "com.supaterm.mobile"],
  ["production", { SUPATERM_SHOWCASE_CAPTURE_BUILD: "1" }, "com.supaterm.mobile"],
])(
  "omits credential Keychain migration for %s with %j",
  async (variant, overrides, bundleIdentifier) => {
    const { ios } = await loadConfig(variant, overrides);
    expect(ios?.bundleIdentifier).toBe(bundleIdentifier);
    expect(ios?.entitlements?.["keychain-access-groups"]).toEqual([
      `$(AppIdentifierPrefix)${bundleIdentifier}`,
    ]);
    expect(ios?.entitlements).not.toHaveProperty(["com.apple.security.application-groups"]);
    expect(ios?.infoPlist).not.toHaveProperty("SupatermCredentialKeychainGroup");
    expect(ios?.infoPlist).not.toHaveProperty("SupatermLegacyCredentialKeychainGroup");
  },
);

it("lets only the store app open links on app.supaterm.com", async () => {
  const store = await loadConfig("production");
  expect(store.ios?.associatedDomains).toEqual(["applinks:app.supaterm.com"]);
  expect(store.android?.intentFilters).toEqual([
    {
      action: "VIEW",
      autoVerify: true,
      data: [{ scheme: "https", host: "app.supaterm.com", pathPattern: "/.*/.*" }],
      category: ["BROWSABLE", "DEFAULT"],
    },
  ]);
  expect(store.plugins).toContain("./plugins/withAndroidAppLinkStatements.cjs");

  const personalTeam = await loadConfig("production", { SUPATERM_IOS_PERSONAL_TEAM: "1" });
  expect(personalTeam.ios).not.toHaveProperty("associatedDomains");

  for (const variant of ["development", "preview"]) {
    const config = await loadConfig(variant);
    expect(config.ios).not.toHaveProperty("associatedDomains");
    expect(config.android).not.toHaveProperty("intentFilters");
    expect(config.plugins).not.toContain("./plugins/withAndroidAppLinkStatements.cjs");
  }
});
