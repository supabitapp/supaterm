import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { type CommandId, ProjectId } from "./baseSchemas.ts";
import {
  ProviderDriverKind,
  ProviderInstanceEnvironment,
  ProviderInstanceId,
} from "./providerInstance.ts";
import {
  BRANCH_NAMING_CHOICES,
  branchNamingChoiceOf,
  branchNamingChoicePatch,
  ClientServerSettingsPatch,
  ClientSettingsSchema,
  ClaudeSettings,
  DEFAULT_SERVER_SETTINGS,
  requiredScopesForProjectMutation,
  resolveProjectProviderInstanceEnabled,
  resolveProviderInstanceEnabled,
  resolveReportedProviderEnabled,
  ServerSettings,
  ServerSettingsPatch,
  shouldRecommendDatabaseCompaction,
} from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const encodeClientSettings = Schema.encodeSync(ClientSettingsSchema);
const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const encodeProviderInstanceEnvironment = Schema.encodeSync(ProviderInstanceEnvironment);
const decodeProviderInstanceEnvironment = Schema.decodeSync(ProviderInstanceEnvironment);
// The environment variable shape builds released before secret references decode.
const decodeStringOnlyEnvironment = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ name: Schema.String, value: Schema.String, sensitive: Schema.Boolean }),
  ),
);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const encodeServerSettings = Schema.encodeSync(ServerSettings);
const encodeServerSettingsPatch = Schema.encodeSync(ServerSettingsPatch);
const encodeClientServerSettingsPatch = Schema.encodeSync(ClientServerSettingsPatch);
const decodeClaudeSettings = Schema.decodeUnknownSync(ClaudeSettings);

describe("GitHub account updates", () => {
  it("round-trips a targeted rule removal through the client settings patch", () => {
    const patch = {
      updateGitHubHostAccount: {
        host: "github.com",
        rule: { kind: "repository" as const, name: "acme/docs", account: null },
      },
    };
    const encoded = encodeClientServerSettingsPatch(patch);
    expect(decodeServerSettingsPatch(encoded)).toEqual(patch);
    expect(decodeServerSettings(encoded)).toEqual(DEFAULT_SERVER_SETTINGS);
  });
});

describe("automatic pull", () => {
  it("enables automatic pull when no preference is saved", () => {
    expect(decodeServerSettings({}).defaultAutoPull).toBe(true);
    expect(DEFAULT_SERVER_SETTINGS.defaultAutoPull).toBe(true);
  });

  it.each([true, false])("preserves an explicit %s preference and project override", (enabled) => {
    const input = {
      defaultAutoPull: enabled,
      projectSettingsOverrides: { project: { defaultAutoPull: enabled } },
    };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });
});

describe("restart continuation", () => {
  it("enables continuation for sparse existing settings", () => {
    expect(decodeServerSettings({}).continueThreadsAfterServerUpdate).toBe(true);
    expect(DEFAULT_SERVER_SETTINGS.continueThreadsAfterServerUpdate).toBe(true);
  });

  it.each([true, false])("preserves an explicit %s preference", (enabled) => {
    const input = { continueThreadsAfterServerUpdate: enabled };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });
});

describe("next prompt suggestions", () => {
  it("enables suggestions for sparse existing settings", () => {
    expect(decodeServerSettings({}).promptSuggestionsEnabled).toBe(true);
    expect(DEFAULT_SERVER_SETTINGS.promptSuggestionsEnabled).toBe(true);
  });

  it("preserves an explicit opt-out", () => {
    const input = { promptSuggestionsEnabled: false };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });
});

describe("ServerSettings Encrypted Relay", () => {
  it("enables relay by default for settings without a saved preference", () => {
    expect(decodeServerSettings({})).toMatchObject({
      publicRelayEnabled: true,
    });
  });

  it.each([true, false])("preserves the saved %s preference and accepts updates", (enabled) => {
    const input = { publicRelayEnabled: enabled };
    expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
    expect(decodeServerSettingsPatch(input)).toEqual(input);
  });
});

describe("question automatic dismissal", () => {
  it("discards retired preferences from saved settings and updates", () => {
    for (const autoDismissQuestions of [true, false]) {
      const settings = decodeServerSettings({ autoDismissQuestions });
      expect(settings).not.toHaveProperty("autoDismissQuestions");
      expect(encodeServerSettings(settings)).not.toHaveProperty("autoDismissQuestions");
      expect(decodeServerSettingsPatch({ autoDismissQuestions })).toEqual({});
    }
  });
});

describe("database compaction recommendation", () => {
  it.each([
    ["an unconverted database with 2 GiB free", {}, true],
    [
      "a database that shrinks itself with 2 GiB still free",
      { incrementalVacuumEnabled: true },
      true,
    ],
    ["less than 1 GiB free", { reclaimableBytes: 512 * 1024 ** 2 }, false],
  ] as const)("suggests supaterm doctor for %s", (_name, change, recommended) => {
    expect(
      shouldRecommendDatabaseCompaction({
        databaseBytes: 4 * 1024 ** 3,
        reclaimableBytes: 2 * 1024 ** 3,
        incrementalVacuumEnabled: false,
        compactCommand: "supaterm doctor --base-dir /home/jane/.supaterm",
        ...change,
      }),
    ).toBe(recommended);
  });
});

describe("storage cleanup settings", () => {
  it("enables safe worktree cleanup rules by default", () => {
    expect(decodeServerSettings({}).worktreeCleanup).toBeNull();
    expect(decodeServerSettings({}).storageCleanup).toEqual({
      worktreeAfterDays: null,
      worktreeDoneAfterDays: null,
      worktreeOnMerge: true,
      worktreeOnDelete: true,
      worktreeUnchanged: true,
      worktreeKeepWhen: "uncommitted-changes",
      browserArtifactsAfterDays: null,
      logsAfterDays: null,
    });
  });

  it("decodes older custom rules with the default local-file policy", () => {
    const settings = decodeServerSettings({
      worktreeCleanup: {
        mode: "custom",
        rules: {
          worktreeAfterDays: 8,
          worktreeOnMerge: false,
          worktreeOnDelete: false,
          worktreeUnchanged: false,
        },
      },
    });
    expect(settings.worktreeCleanup).toMatchObject({
      rules: { worktreeKeepWhen: "uncommitted-changes" },
    });
    expect(
      decodeServerSettingsPatch({ storageCleanup: { worktreeKeepWhen: "tracked-changes" } }),
    ).toEqual({ storageCleanup: { worktreeKeepWhen: "tracked-changes" } });
    expect(() =>
      decodeServerSettingsPatch({ storageCleanup: { worktreeKeepWhen: "unknown" } }),
    ).toThrow();
  });
});

describe("ServerSettings secret providers", () => {
  it("stores a provider environment secret reference in a layout older builds still decode", () => {
    const providerInstances = (secret: unknown) => ({
      codex: {
        driver: "codex",
        environment: [
          { name: "OPENAI_API_KEY", sensitive: true, value: "", secret },
          { name: "MISFLAGGED_KEY", sensitive: false, secret },
          { name: "BASE_URL", value: "https://example.test" },
        ],
      },
    });
    const secret = { provider: "personal", reference: "op://Private/OpenAI/credential" };
    const environment = decodeServerSettings({ providerInstances: providerInstances(secret) })
      .providerInstances[ProviderInstanceId.make("codex")]?.environment;
    expect(environment).toEqual([
      { name: "OPENAI_API_KEY", value: secret, sensitive: true },
      { name: "MISFLAGGED_KEY", value: secret, sensitive: true },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);

    const encoded = encodeProviderInstanceEnvironment(environment ?? []);
    expect(encoded).toEqual([
      { name: "OPENAI_API_KEY", value: "", sensitive: true, secret },
      { name: "MISFLAGGED_KEY", value: "", sensitive: true, secret },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);
    expect(decodeProviderInstanceEnvironment(encoded)).toEqual(environment);
    expect(decodeStringOnlyEnvironment(encoded)).toEqual([
      { name: "OPENAI_API_KEY", value: "", sensitive: true },
      { name: "MISFLAGGED_KEY", value: "", sensitive: true },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ]);

    for (const invalid of [
      { provider: "My Vault", reference: "op://a/b/c" },
      { provider: "personal", reference: " " },
      { provider: "personal", reference: "op://Private/OpenAI\n/credential" },
      { provider: "personal", reference: "x".repeat(1025) },
    ]) {
      expect(() =>
        decodeServerSettings({ providerInstances: providerInstances(invalid) }),
      ).toThrow();
    }
  });
});

describe("custom model settings", () => {
  const capabilities = {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select",
        options: [{ id: "high", label: "High", isDefault: true }],
      },
    ],
  };

  it("accepts legacy bare slugs alongside full entries", () => {
    const decoded = decodeClaudeSettings({
      customModels: ["bare-slug", { slug: "named", name: "Named", capabilities }],
    });
    expect(decoded.customModels).toEqual([
      "bare-slug",
      { slug: "named", name: "Named", capabilities },
    ]);
  });
});

describe("ClientSettings panel animations", () => {
  it.each([0, 200, 400])("ignores the retired duration preference: %s", (value) => {
    const stored = { panelAnimationDurationMs: value, chatWidth: "wide" };
    expect(decodeClientSettings(stored)).not.toHaveProperty("panelAnimationDurationMs");
    expect(decodeClientSettings(stored).chatWidth).toBe("wide");
  });
});

describe("ClientSettings retired environment identification", () => {
  it("drops the old presentation preference", () => {
    const stored = { environmentIdentificationMode: "none" };
    expect(decodeClientSettings(stored)).not.toHaveProperty("environmentIdentificationMode");
  });
});

describe("ClientSettings sidebar", () => {
  it.each(["cards", "compact"])("ignores the retired %s display preference", (mode) => {
    const stored = { sidebarThreadDisplay: mode };
    expect(decodeClientSettings(stored)).not.toHaveProperty("sidebarThreadDisplay");
  });
});

describe("ClientSettings removed feature settings", () => {
  it("drops removed feature settings from stored values", () => {
    const stored = {
      planModeEnabled: true,
      contextWindowMeterEnabled: true,
      legacySidebarEnabled: true,
      persistComposerContextStrip: true,
    };
    const decoded = decodeClientSettings(stored);
    expect(decoded).not.toHaveProperty("planModeEnabled");
    expect(decoded).not.toHaveProperty("contextWindowMeterEnabled");
    expect(decoded).not.toHaveProperty("legacySidebarEnabled");
    expect(decoded).not.toHaveProperty("persistComposerContextStrip");
  });
});

describe("ClientSettings follow-up behavior", () => {
  it("defaults to steer and accepts either behavior", () => {
    expect(decodeClientSettings({}).followUpBehavior).toBe("steer");
    for (const followUpBehavior of ["queue", "steer"]) {
      expect(decodeClientSettings({ followUpBehavior }).followUpBehavior).toBe(followUpBehavior);
    }
  });
});

describe("ServerSettings thread completion", () => {
  it("defaults merge completion on and inactivity completion to seven days", () => {
    const settings = decodeServerSettings({});
    expect(settings.sidebarAutoMarkDoneAfterDays).toBe(7);
    expect(settings.sidebarAutoMarkDoneOnMerge).toBe(true);
  });

  it.each([-1, 0, 91])("rejects an auto-mark done threshold outside 1..90: %s", (value) => {
    expect(() => decodeServerSettings({ sidebarAutoMarkDoneAfterDays: value })).toThrow();
    expect(() => decodeServerSettingsPatch({ sidebarAutoMarkDoneAfterDays: value })).toThrow();
  });
});

describe("provider enabled defaults", () => {
  it("resolves instance enabled state with explicit false winning", () => {
    const cursor = ProviderDriverKind.make("cursor");
    const codex = ProviderDriverKind.make("codex");
    expect(resolveProviderInstanceEnabled({ driver: cursor, config: {} })).toBe(false);
    expect(resolveProviderInstanceEnabled({ driver: codex, config: {} })).toBe(true);
    expect(
      resolveProviderInstanceEnabled({ driver: ProviderDriverKind.make("ollama"), config: {} }),
    ).toBe(true);
    expect(resolveProviderInstanceEnabled({ driver: cursor, enabled: true, config: {} })).toBe(
      true,
    );
    expect(resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: {} })).toBe(
      false,
    );
    expect(resolveProviderInstanceEnabled({ driver: cursor, config: { enabled: true } })).toBe(
      true,
    );
    expect(
      resolveProviderInstanceEnabled({ driver: cursor, enabled: true, config: { enabled: false } }),
    ).toBe(false);
    expect(
      resolveProviderInstanceEnabled({ driver: codex, enabled: false, config: { enabled: true } }),
    ).toBe(false);
  });

  it("keeps the retired Grok ACP driver disabled even when explicitly enabled", () => {
    expect(
      resolveProviderInstanceEnabled({
        driver: ProviderDriverKind.make("grok"),
        enabled: true,
        config: { enabled: true },
      }),
    ).toBe(false);
  });
});

describe("ServerSettings.sourceControlWritingStyle", () => {
  it.each([
    { legacy: "", mode: "repo_conventions", customInstructions: "" },
    {
      legacy: "  Prefer concise wording.\nKeep issue references.  ",
      mode: "custom",
      customInstructions: "Prefer concise wording.\nKeep issue references.",
    },
  ])("normalizes legacy writing style $legacy in snapshots only", ({ legacy, ...expected }) => {
    const style = { ...expected, followChangeRequestTemplates: true };
    for (const [input, normalized] of [
      [{ sourceControlWritingStyle: legacy }, { sourceControlWritingStyle: style }],
      [
        { projectSettingsOverrides: { project: { sourceControlWritingStyle: legacy } } },
        { projectSettingsOverrides: { project: { sourceControlWritingStyle: style } } },
      ],
    ] as const) {
      const settings = decodeServerSettings(input);
      expect(settings).toMatchObject(normalized);
      expect(encodeServerSettings(settings)).toMatchObject(normalized);
      expect(() => decodeServerSettingsPatch(input)).toThrow();
    }
  });
});

const decodeDeviceHostSettings = Schema.decodeSync(ServerSettings);

it("validates remote device hosts and rejects ambiguous host ids", () => {
  const host = { id: "mini", label: "Mac mini", target: "user@mini", port: 2222 };
  // Hosts saved before Expo hosts existed have no `kind`; they are SSH hosts.
  expect(decodeDeviceHostSettings({ deviceHosts: [host] }).deviceHosts).toEqual([
    { kind: "ssh", ...host },
  ]);
  expect(() => decodeDeviceHostSettings({ deviceHosts: [host, host] })).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, id: "local" }] })).toThrow();
  expect(() =>
    decodeDeviceHostSettings({ deviceHosts: [{ ...host, target: "-oProxyCommand=bad" }] }),
  ).toThrow();
  expect(() => decodeDeviceHostSettings({ deviceHosts: [{ ...host, port: 0 }] })).toThrow();
});

describe("branch naming settings", () => {
  it("defaults existing settings to the Supaterm static prefix", () => {
    expect(decodeServerSettings({})).toMatchObject({
      branchNamingMode: "static",
      branchNamePrefix: "supaterm",
      branchNamePrefixFromRepository: false,
      branchNameInstructions: "",
    });
  });
  it.each(BRANCH_NAMING_CHOICES)(
    "stores the %s choice as a mode older clients decode",
    (choice) => {
      const settings = decodeServerSettings(branchNamingChoicePatch(choice));
      expect(["static", "semantic", "custom"]).toContain(settings.branchNamingMode);
      expect(
        branchNamingChoiceOf(settings.branchNamingMode, settings.branchNamePrefixFromRepository),
      ).toBe(choice);
    },
  );
  it.each(["static", "semantic", "custom"])(
    "round-trips %s and project overrides",
    (branchNamingMode) => {
      const naming = {
        branchNamingMode,
        branchNamePrefix: "team/",
        branchNamePrefixFromRepository: true,
        branchNameInstructions: "Include the issue ID.",
      };
      const input = { ...naming, projectSettingsOverrides: { project: naming } };
      expect(encodeServerSettings(decodeServerSettings(input))).toMatchObject(input);
      expect(decodeServerSettingsPatch(input)).toEqual(input);
    },
  );
});

describe("ServerSettings project overrides across versions", () => {
  it("sends back an override key from a newer server when an older client edits the entry", () => {
    const projectId = ProjectId.make("project-a");
    // As an older client reads a newer server's settings, with one key it does not know.
    const entry = decodeServerSettings({
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, addedByNewerServer: { mode: "kept" } },
      },
    }).projectSettingsOverrides[projectId];

    const sent = encodeServerSettingsPatch({
      projectSettingsOverrides: { [projectId]: { ...entry, defaultAutoPull: false } },
    });

    expect(decodeServerSettingsPatch(sent).projectSettingsOverrides?.[projectId]).toEqual({
      defaultAutoPull: false,
      addedByNewerServer: { mode: "kept" },
    });
  });
});

describe("resolveReportedProviderEnabled", () => {
  const instanceId = ProviderInstanceId.make("grok");
  const projectId = ProjectId.make("project-a");
  const grok = { driver: ProviderDriverKind.make("grok"), enabled: true };
  const settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: { [instanceId]: grok },
  };
  // Older servers omit `availability`.
  const live = {
    instanceId,
    driver: "grok",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
  };

  it("keeps a legacy Grok an older server still runs selectable", () => {
    expect(resolveReportedProviderEnabled(settings, null, live)).toBe(true);
    expect(
      resolveReportedProviderEnabled(settings, null, { ...live, auth: { status: "unknown" } }),
    ).toBe(true);
    expect(
      resolveReportedProviderEnabled(settings, null, {
        ...live,
        auth: { status: "unauthenticated" },
      }),
    ).toBe(false);
    expect(
      resolveReportedProviderEnabled(settings, null, {
        ...live,
        installed: false,
        availability: "unavailable",
      }),
    ).toBe(false);
  });

  it("still honors every off switch for a live legacy Grok", () => {
    const off = (instance: ServerSettings["providerInstances"][ProviderInstanceId]) =>
      resolveReportedProviderEnabled(
        { ...settings, providerInstances: { [instanceId]: instance } },
        null,
        live,
      );
    expect(off({ ...grok, enabled: false })).toBe(false);
    expect(off({ driver: grok.driver, config: { enabled: false } })).toBe(false);
    expect(
      resolveReportedProviderEnabled(
        {
          ...settings,
          projectSettingsOverrides: {
            [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
          },
        },
        projectId,
        live,
      ),
    ).toBe(false);
  });

  it("keeps a legacy Grok turned on for one project out of the others", () => {
    const projectOnly: ServerSettings = {
      ...settings,
      providerInstances: {},
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    };
    expect(resolveReportedProviderEnabled(projectOnly, projectId, live)).toBe(true);
    expect(resolveReportedProviderEnabled(projectOnly, null, live)).toBe(false);
    // Once the server retires Grok, the project's switch no longer turns it on.
    expect(resolveProjectProviderInstanceEnabled(projectOnly, projectId, instanceId)).toBe(false);
  });
});

describe("resolveProjectProviderInstanceEnabled", () => {
  const projectId = "project-a" as ProjectId;
  const instanceId = ProviderInstanceId.make("codex_work");

  it("lets a project disable an instance the machine enabled", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    };
    expect(resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)).toBe(false);
  });
});

describe("requiredScopesForProjectMutation", () => {
  it("adds the settings scope only when a mutation carries scripts", () => {
    const projectId = "project-1" as ProjectId;
    const commandId = "command-1" as CommandId;
    expect(
      requiredScopesForProjectMutation({ type: "project.update", commandId, projectId }),
    ).toEqual(["orchestration:operate"]);
    expect(
      requiredScopesForProjectMutation({
        type: "project.update",
        commandId,
        projectId,
        scripts: [],
      }),
    ).toEqual(["orchestration:operate", "settings:write"]);
  });
});

describe("voice settings", () => {
  it.each([null, { deviceId: "usb", label: "USB" }])(
    "ignores an unreadable saved microphone %j and keeps the rest",
    (voiceMicrophone) => {
      const decoded = decodeClientSettings({ voiceMicrophone, confirmThreadDelete: false });
      expect(decoded.voiceMicrophone).toBe("");
      expect(decoded.confirmThreadDelete).toBe(false);
    },
  );
});

describe("server model preferences", () => {
  it("defaults to empty lists", () => {
    expect(decodeServerSettings({})).toMatchObject({
      favorites: [],
      providerModelPreferences: {},
    });
  });
});

describe("SidePulse effects", () => {
  it("loads an unknown effect or malformed color as the light's own and keeps the rest", () => {
    const decoded = decodeClientSettings({
      sidePulse: {
        enabled: true,
        effects: { working: "aurora", idle: "rainbow" },
        colors: { working: "#ff00aa", idle: "magenta" },
      },
    });
    expect(decoded.sidePulse).toEqual({
      enabled: true,
      brightness: 100,
      effects: { idle: "rainbow", done: "breathe", working: "roll", attention: "pulse" },
      colors: { idle: null, done: null, working: "#ff00aa", attention: null },
    });
    expect(decodeClientSettings(encodeClientSettings(decoded)).sidePulse).toEqual(
      decoded.sidePulse,
    );
  });
});

describe("thread grouping preference", () => {
  it("defaults missing client settings to none", () => {
    expect(decodeClientSettings({}).sidebarThreadGrouping).toBe("none");
  });
  it("loads the retired status grouping as none and keeps the rest", () => {
    const decoded = decodeClientSettings({
      sidebarThreadGrouping: "status",
      confirmThreadDelete: false,
    });
    expect(decoded.sidebarThreadGrouping).toBe("none");
    expect(decoded.confirmThreadDelete).toBe(false);
  });
});
