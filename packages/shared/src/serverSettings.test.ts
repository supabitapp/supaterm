import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { SecretProviderId } from "@supaterm/contracts/secretReference";
import type { ServerProvider } from "@supaterm/contracts/server";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectSettingsOverrides,
  SecretProviderKind,
  ServerSettingsPatch,
  WorktreeCleanupRules,
  ServerSettings,
} from "@supaterm/contracts/settings";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "./backgroundActivitySettings.ts";
import { createModelSelection } from "./model.ts";
import { savedProjectScripts } from "./projectScripts.ts";
import {
  applyServerSettingsPatch,
  fallbackTextGenerationModelSelection,
  modelFavoriteChanges,
  resolveModelFavoriteSlug,
  isModelSelectionProviderEnabled,
  resolveSourceControlWriterModelSelection,
  resolveReviewGuideModelSelection,
  resolveSpeechPostProcessingModelSelection,
} from "./serverSettings.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodeServerSettingsPatch = Schema.decodeUnknownSync(ServerSettingsPatch);

const FOLDED_SERVER_SETTINGS = { ...DEFAULT_SERVER_SETTINGS, projectSettingsFolded: true };

it("keeps a newer search order when an earlier update arrives late", () => {
  const threadSearchSort = { newestFirst: false, changedAt: 20 };
  const current = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, { threadSearchSort });
  const result = applyServerSettingsPatch(current, {
    threadSearchSort: { newestFirst: true, changedAt: 10 },
  });
  expect(result.threadSearchSort).toEqual(threadSearchSort);
});

describe("resolveReviewGuideModelSelection", () => {
  const snapshot = (instanceId: string, supportsReviewGuides: boolean): ServerProvider => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-07-27T00:00:00.000Z",
    supportsReviewGuides,
    models: [
      {
        slug: "review-model",
        name: "Review model",
        isDefault: true,
        isCustom: false,
        capabilities: { optionDescriptors: [] },
      },
    ],
    slashCommands: [],
    skills: [],
  });
  it("skips incapable defaults and selects a compatible project-enabled provider", () => {
    const incapable = snapshot("writer", false);
    const capable = snapshot("reader", true);
    const projectId = ProjectId.make("project");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerationModelSelection: createModelSelection(incapable.instanceId, "writer-model"),
      providerInstances: {
        [incapable.instanceId]: { driver: incapable.driver, enabled: true, config: {} },
        [capable.instanceId]: { driver: capable.driver, enabled: true, config: {} },
      },
    };
    expect(resolveReviewGuideModelSelection(settings, [incapable, capable], projectId)).toEqual(
      createModelSelection(capable.instanceId, "review-model"),
    );
    const disabled = {
      ...settings,
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [capable.instanceId]: { enabled: false } } },
      },
    };
    expect(
      resolveReviewGuideModelSelection(disabled, [incapable, capable], projectId).instanceId,
    ).not.toBe(capable.instanceId);
    const saved = {
      ...settings,
      reviewGuideModelSelection: createModelSelection(capable.instanceId, "custom-model"),
    };
    expect(resolveReviewGuideModelSelection(saved, [incapable, capable], projectId)).toBe(
      saved.reviewGuideModelSelection,
    );
  });
});

describe("fallbackTextGenerationModelSelection", () => {
  it("falls back to the driver default when the thread default's custom model is unusable", () => {
    const threadDefault = {
      instanceId: ProviderInstanceId.make("opencode"),
      model: "opencode-go/glm-5.3",
    };
    const providerInstances = {
      [threadDefault.instanceId]: {
        driver: ProviderDriverKind.make("opencode"),
        config: { customModels: [threadDefault.model] },
      },
    };
    expect(
      fallbackTextGenerationModelSelection(
        providerInstances,
        (instanceId) => instanceId === "opencode",
        { defaultModelSelection: threadDefault },
      ),
    ).toEqual(threadDefault);
    // An exhausted Go quota leaves the custom model unusable but the driver default still works.
    expect(
      fallbackTextGenerationModelSelection(
        providerInstances,
        (instanceId, _driver, model) =>
          instanceId === "opencode" && !model.startsWith("opencode-go/"),
        { defaultModelSelection: threadDefault },
      ),
    ).toEqual({ instanceId: "opencode", model: "openai/gpt-5" });
  });
  it("replaces the sidebar row layout whole, so an empty one restores the stock layout", () => {
    const custom = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      defaultSidebarRowLayout: { top: ["title"], keep: ["middle"] },
    });
    expect(
      applyServerSettingsPatch(custom, { defaultSidebarRowLayout: {} }).defaultSidebarRowLayout,
    ).toEqual({});
  });
  it.each(["claude_work"])("uses the configured driver's text model for %s", (id) => {
    const configured = ProviderInstanceId.make(id);
    const providerInstances = {
      [configured]: { driver: ProviderDriverKind.make("claudeAgent"), config: {} },
    };
    const fallback = fallbackTextGenerationModelSelection(
      providerInstances,
      (instanceId) => instanceId === configured,
    );
    expect(fallback).toEqual({ instanceId: configured, model: "claude-haiku-5-5" });
  });
  // Cursor retired Composer 2; its runs now fail with "Composer 2 is retired".
  it("uses Composer 2.5 when only Cursor is enabled", () => {
    expect(
      fallbackTextGenerationModelSelection({}, (instanceId) => instanceId === "cursor"),
    ).toEqual({ instanceId: "cursor", model: "composer-2.5" });
  });
});

describe("serverSettings helpers", () => {
  it("applies MCP sign-in dismissals per server, so concurrent ones both stick", () => {
    const dismissed = [{ dismissMcpSignIn: "notion" }, { dismissMcpSignIn: "slack" }].reduce(
      applyServerSettingsPatch,
      DEFAULT_SERVER_SETTINGS,
    );
    expect(dismissed.dismissedMcpSignIns).toEqual(["notion", "slack"]);
    expect(
      applyServerSettingsPatch(dismissed, { restoreMcpSignIn: "notion" }).dismissedMcpSignIns,
    ).toEqual(["slack"]);
  });

  it("changes a cleanup rule without replacing the machine's other rules", () => {
    const enabled = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      storageCleanup: { worktreeAfterDays: 8, worktreeOnMerge: true, logsAfterDays: 30 },
    });
    expect(
      applyServerSettingsPatch(enabled, {
        storageCleanup: { worktreeAfterDays: null },
      }).storageCleanup,
    ).toEqual({
      worktreeAfterDays: null,
      worktreeDoneAfterDays: null,
      worktreeOnMerge: true,
      worktreeOnDelete: true,
      worktreeUnchanged: true,
      worktreeKeepWhen: "uncommitted-changes",
      browserArtifactsAfterDays: null,
      logsAfterDays: 30,
    });
  });

  it("applies an older client's prompt suggestion toggle under the current name", () => {
    const off = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      nextPromptSuggestionsEnabled: false,
    });
    expect(off.promptSuggestionsEnabled).toBe(false);
    expect(off).not.toHaveProperty("nextPromptSuggestionsEnabled");
    expect(
      applyServerSettingsPatch(off, {
        promptSuggestionsEnabled: true,
        nextPromptSuggestionsEnabled: false,
      }).promptSuggestionsEnabled,
    ).toBe(true);
  });

  it("keeps a source control host's saved tokens when a patch sets another host's token", () => {
    const reference = { provider: "vault", reference: "github/token" };
    const saved = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      sourceControlHosts: { github: { tokens: { "github.com": reference } } },
    });
    const patched = applyServerSettingsPatch(saved, {
      sourceControlHosts: { github: { tokens: { "ghe.example": "x" } } },
    });
    expect(patched.sourceControlHosts.github?.tokens).toEqual({
      "github.com": reference,
      "ghe.example": "x",
    });
    const recased = applyServerSettingsPatch(saved, {
      sourceControlHosts: { github: { tokens: { " GitHub.com ": "ghp_new" } } },
    });
    expect(recased.sourceControlHosts.github?.tokens).toEqual({ "github.com": "ghp_new" });
  });

  it("composes independent GitHub rule and host default changes from stale clients", () => {
    const tokens = { "github.com": "fixture-token" };
    const otherHosts = { "ghe.acme.test": { enabled: false } };
    const initial = decodeServerSettings({
      sourceControlHosts: { github: { hosts: otherHosts, tokens } },
    });
    const host = "github.com";
    const patches: ServerSettingsPatch[] = [
      {
        updateGitHubHostAccount: {
          host,
          rule: { kind: "repository", name: "Acme/Web", account: "web-login" },
        },
      },
      {
        updateGitHubHostAccount: {
          host: " GitHub.com ",
          rule: { kind: "repository", name: "acme/docs", account: "docs-login" },
        },
      },
      {
        updateGitHubHostAccount: {
          host,
          rule: { kind: "owner", name: "Acme", account: "work-login" },
        },
      },
      { updateGitHubHostAccount: { host, account: "personal-login" } },
      {
        updateGitHubHostAccount: {
          host,
          rule: { kind: "repository", name: " ACME/Web ", account: null },
        },
      },
    ];
    const saved = patches.reduce(applyServerSettingsPatch, initial);
    expect(saved.sourceControlHosts.github).toEqual({
      hosts: {
        ...otherHosts,
        [host]: {
          account: "personal-login",
          owners: { acme: "work-login" },
          repositories: { "acme/docs": "docs-login" },
        },
      },
      tokens,
    });
    expect(saved).not.toHaveProperty("updateGitHubHostAccount");

    const legacyChange = applyServerSettingsPatch(saved, {
      sourceControlHosts: {
        github: {
          hosts: {
            ...otherHosts,
            " GitHub.com ": { enabled: true, account: "legacy-login" },
          },
        },
      },
    });
    const rules = { owners: { acme: "work-login" }, repositories: { "acme/docs": "docs-login" } };
    expect(legacyChange.sourceControlHosts.github?.hosts).toEqual({
      ...otherHosts,
      [host]: { ...rules, enabled: true, account: "legacy-login" },
    });
    const reset = applyServerSettingsPatch(legacyChange, {
      sourceControlHosts: { github: { hosts: {} } },
    });
    expect(reset.sourceControlHosts.github).toEqual({ hosts: { [host]: rules }, tokens });
    const stale = applyServerSettingsPatch(reset, {
      sourceControlHosts: {
        github: {
          hosts: {
            [host]: {
              enabled: false,
              owners: { acme: "old-login" },
              repositories: { "acme/web": "old-login" },
            },
          },
        },
      },
    });
    expect(stale.sourceControlHosts.github?.hosts).toEqual({
      [host]: { ...rules, enabled: false },
    });
    const removed = applyServerSettingsPatch(stale, {
      updateGitHubHostAccount: {
        host,
        rule: { kind: "owner", name: "acme", account: null },
      },
    });
    const replayed = applyServerSettingsPatch(removed, {
      sourceControlHosts: { github: { hosts: { [host]: rules } } },
    });
    expect(replayed.sourceControlHosts.github?.hosts).toEqual({
      [host]: { repositories: rules.repositories },
    });
  });

  it("inherits actions, preserves existing actions, and supports empty overrides and reset", () => {
    const project = { id: ProjectId.make("project-actions"), scripts: [] };
    const action = {
      id: "check",
      name: "Check",
      command: "npm test",
      icon: "play" as const,
      runOnWorktreeCreate: false,
    };
    const existing = { ...project, scripts: [{ ...action, command: "npm run lint" }] };
    const unfolded = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      defaultProjectScripts: [action],
    });
    expect(savedProjectScripts(unfolded, existing)).toEqual(existing.scripts);
    const defaults = applyServerSettingsPatch(FOLDED_SERVER_SETTINGS, {
      defaultProjectScripts: [action],
    });
    expect(savedProjectScripts(defaults, project)).toEqual([action]);
    expect(savedProjectScripts(defaults, existing)).toEqual([action]);
    const disabled = applyServerSettingsPatch(defaults, {
      projectSettingsOverrides: { [project.id]: { defaultProjectScripts: [] } },
    });
    expect(savedProjectScripts(disabled, project)).toEqual([]);
    const changedDefault = applyServerSettingsPatch(disabled, {
      defaultProjectScripts: [{ ...action, command: "npm run build" }],
    });
    expect(savedProjectScripts(changedDefault, project)).toEqual([]);
    const reset = applyServerSettingsPatch(changedDefault, {
      projectSettingsOverrides: { [project.id]: null },
    });
    expect(savedProjectScripts(reset, existing)).toEqual(changedDefault.defaultProjectScripts);
    expect(
      savedProjectScripts(applyServerSettingsPatch(reset, { defaultProjectScripts: [] }), existing),
    ).toEqual([]);
  });

  it("preserves other projects' actions when overriding, clearing, or resetting one project", () => {
    const firstProject = { id: ProjectId.make("first-project"), scripts: [] };
    const secondProject = { id: ProjectId.make("second-project"), scripts: [] };
    const defaultAction = {
      id: "check",
      name: "Check",
      command: "npm test",
      icon: "play" as const,
      runOnWorktreeCreate: false,
    };
    const firstAction = { ...defaultAction, command: "npm run lint" };
    const secondAction = { ...defaultAction, command: "npm run build" };
    const firstUpdate = applyServerSettingsPatch(FOLDED_SERVER_SETTINGS, {
      defaultProjectScripts: [defaultAction],
      projectSettingsOverrides: { [firstProject.id]: { defaultProjectScripts: [firstAction] } },
    });
    const secondUpdate = applyServerSettingsPatch(firstUpdate, {
      projectSettingsOverrides: { [secondProject.id]: { defaultProjectScripts: [secondAction] } },
    });
    expect(savedProjectScripts(secondUpdate, firstProject)).toEqual([firstAction]);
    expect(savedProjectScripts(secondUpdate, secondProject)).toEqual([secondAction]);

    const cleared = applyServerSettingsPatch(secondUpdate, {
      projectSettingsOverrides: { [firstProject.id]: { defaultProjectScripts: [] } },
    });
    expect(savedProjectScripts(cleared, firstProject)).toEqual([]);
    expect(savedProjectScripts(cleared, secondProject)).toEqual([secondAction]);

    const reset = applyServerSettingsPatch(cleared, {
      projectSettingsOverrides: { [firstProject.id]: null },
    });
    expect(savedProjectScripts(reset, { ...firstProject, scripts: [firstAction] })).toEqual([
      defaultAction,
    ]);
    expect(savedProjectScripts(reset, secondProject)).toEqual([secondAction]);
    expect(savedProjectScripts(secondUpdate, firstProject)).toEqual([firstAction]);
  });

  it("still deep merges text generation selection when only options are provided", () => {
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerationModelSelection: createModelSelection(
        ProviderInstanceId.make("codex"),
        "gpt-5.4-mini",
        [
          { id: "reasoningEffort", value: "high" },
          { id: "fastMode", value: true },
        ],
      ),
    };

    expect(
      applyServerSettingsPatch(current, {
        textGenerationModelSelection: {
          options: [{ id: "fastMode", value: false }],
        },
      }).textGenerationModelSelection,
    ).toEqual({
      instanceId: "codex",
      model: "gpt-5.4-mini",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: false },
      ],
    });
  });

  it("replaces text generation selection across providers without leaking stale options", () => {
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerationModelSelection: createModelSelection(
        ProviderInstanceId.make("codex"),
        "gpt-5.4-mini",
        [
          { id: "reasoningEffort", value: "high" },
          { id: "fastMode", value: true },
        ],
      ),
    };

    expect(
      applyServerSettingsPatch(current, {
        textGenerationModelSelection: {
          instanceId: ProviderInstanceId.make("opencode"),
          model: "openai/gpt-5",
        },
      }).textGenerationModelSelection,
    ).toEqual({
      instanceId: "opencode",
      model: "openai/gpt-5",
    });
  });

  it("falls back from a disabled source control writer provider without clearing its selection", () => {
    const instanceId = ProviderInstanceId.make("codex_writer");
    const sourceControlWriterModelSelection = createModelSelection(instanceId, "gpt-5.4-mini");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [instanceId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: false,
          config: {},
        },
      },
      sourceControlWriterModelSelection,
    };

    expect(isModelSelectionProviderEnabled(settings, sourceControlWriterModelSelection)).toBe(
      false,
    );
    expect(resolveSourceControlWriterModelSelection(settings, undefined, null)).toBe(
      settings.textGenerationModelSelection,
    );
    expect(settings.sourceControlWriterModelSelection).toBe(sourceControlWriterModelSelection);
  });

  it("keeps a writer on the legacy Grok only while the server still runs it", () => {
    const instanceId = ProviderInstanceId.make("grok");
    const driver = ProviderDriverKind.make("grok");
    const writer = createModelSelection(instanceId, "grok-build");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: { [instanceId]: { driver, enabled: true, config: {} } },
      sourceControlWriterModelSelection: writer,
      speechPostProcessingModelSelection: writer,
    };
    const live: ServerProvider = {
      instanceId,
      driver,
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-30T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    };
    const retired: ServerProvider = { ...live, enabled: false, availability: "unavailable" };

    expect(resolveSourceControlWriterModelSelection(settings, [live], null)).toBe(writer);
    expect(resolveSpeechPostProcessingModelSelection(settings, [live])).toBe(writer);
    expect(resolveSourceControlWriterModelSelection(settings, [retired], null)).toBe(
      settings.textGenerationModelSelection,
    );
  });

  it("falls back from a writer provider a project turned off, keeping it for other projects", () => {
    const instanceId = ProviderInstanceId.make("codex_writer");
    const projectId = ProjectId.make("project-a");
    const sourceControlWriterModelSelection = createModelSelection(instanceId, "gpt-5.4-mini");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true, config: {} },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
      sourceControlWriterModelSelection,
    };
    const provider = {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-07-27T00:00:00.000Z",
      availability: "available",
      models: [],
      slashCommands: [],
      skills: [],
    } satisfies ServerProvider;

    expect(resolveSourceControlWriterModelSelection(settings, [provider], projectId)).toBe(
      settings.textGenerationModelSelection,
    );
    expect(resolveSourceControlWriterModelSelection(settings, [provider], null)).toBe(
      sourceControlWriterModelSelection,
    );
  });

  it("replaces providerInstances maps so omitted instance fields are cleared", () => {
    const codexId = ProviderInstanceId.make("codex");
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [codexId]: {
          driver: ProviderDriverKind.make("codex"),
          displayName: "Codex Work",
          accentColor: "#7c3aed",
          enabled: true,
          config: { homePath: "~/.codex" },
        },
      },
    };

    expect(
      applyServerSettingsPatch(current, {
        providerInstances: {
          [codexId]: {
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex Work",
            enabled: true,
            config: { homePath: "~/.codex" },
          },
        },
      }).providerInstances[codexId],
    ).toEqual({
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex Work",
      enabled: true,
      config: { homePath: "~/.codex" },
    });
  });

  it("keeps a project's providerInstances override when a patch entry omits the key", () => {
    const instanceId = ProviderInstanceId.make("codex_work");
    const projectId = ProjectId.make("project-a");
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: false } },
        },
      },
    };

    const patched = applyServerSettingsPatch(current, {
      projectSettingsOverrides: {
        [projectId]: { newWorktreesStartFromOrigin: false },
      },
    });

    expect(patched.projectSettingsOverrides[projectId]).toEqual({
      newWorktreesStartFromOrigin: false,
      providerInstances: { [instanceId]: { enabled: false } },
    });
  });

  // A newer client must still see this server drop a key it does not know.
  it("drops an override key this server does not know from a patch and keeps one it stored", () => {
    const projectId = ProjectId.make("project-a");
    const current = decodeServerSettings({
      projectSettingsFolded: true,
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, addedByNewerServer: 3 },
      },
    });
    const patch = decodeServerSettingsPatch({
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: false, addedByNewerServer: 4, addedByNewerClient: "x" },
      },
    });

    const updated = applyServerSettingsPatch(current, patch);
    expect(updated.projectSettingsOverrides[projectId]).toEqual({
      defaultAutoPull: false,
      addedByNewerServer: 3,
    });
    const reset = applyServerSettingsPatch(updated, {
      projectSettingsOverrides: { [projectId]: {} },
    });
    expect(reset.projectSettingsOverrides[projectId]).toEqual({ addedByNewerServer: 3 });
    expect(
      applyServerSettingsPatch(reset, {
        projectSettingsOverrides: { [projectId]: null },
      }).projectSettingsOverrides[projectId],
    ).toBeUndefined();
  });

  describe("project override keys an older client does not know", () => {
    const projectId = ProjectId.make("project-a");
    const reviewGuideModelSelection = createModelSelection(
      ProviderInstanceId.make("codex"),
      "gpt-5.4",
    );
    const addedSinceV26_10_1 = {
      threadTitleInstructions: "Name the feature first.",
      sidebarAutoMarkDoneKeepPullRequests: true,
      speechProjectCustomWords: [{ term: "Supaterm", aliases: ["super term"] }],
      mcpServers: { docs: { enabled: false } },
      disabledSkills: { review: true },
      disabledFileScripts: ["Clean"],
    } satisfies ProjectSettingsOverrides;
    const rulesAddedSinceV26_10_1 = {
      worktreeDoneAfterDays: 3,
    } satisfies Partial<WorktreeCleanupRules>;
    const stored = {
      defaultAutoPull: false,
      reviewGuideModelSelection,
      reviewGuideInstructions: "Lead with the migration.",
      ...addedSinceV26_10_1,
      worktreeCleanup: {
        mode: "custom" as const,
        rules: {
          worktreeKeepWhen: "any-local-files" as const,
          worktreeAfterDays: 7,
          ...rulesAddedSinceV26_10_1,
          worktreeOnMerge: true,
          worktreeOnDelete: false,
          worktreeUnchanged: false,
        },
      },
    };
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { [projectId]: stored },
    };

    it("covers every key v26.10.1 clients leave out of the entries they resend", () => {
      const v26_10_1Keys = new Set([
        "worktreeCleanup",
        "defaultModelSelection",
        "defaultRuntimeMode",
        "defaultThreadEnvMode",
        "newWorktreesStartFromOrigin",
        "worktreeSubmodules",
        "defaultAutoPull",
        "defaultProjectScripts",
        "enableAgentBrowserAccess",
        "enableAgentDeviceAccess",
        "textGenerationModelSelection",
        "sourceControlWriterModelSelection",
        "reviewGuideModelSelection",
        "reviewGuideInstructions",
        "sourceControlWritingStyle",
        "removeAgentCreditsOnMerge",
        "branchNamingMode",
        "branchNamePrefix",
        "branchNamePrefixFromRepository",
        "branchNameInstructions",
        "pullRequestMergeMethod",
        "sidebarAutoMarkDoneOnMerge",
        "sidebarAutoMarkDoneAfterDays",
        "continueThreadsAfterServerUpdate",
        "responseStreamingMode",
        "providerInstances",
      ]);
      const v26_10_1RuleKeys = new Set([
        "worktreeKeepWhen",
        "worktreeAfterDays",
        "worktreeOnMerge",
        "worktreeOnDelete",
        "worktreeUnchanged",
      ]);

      expect(
        Object.keys(ProjectSettingsOverrides.fields).filter((key) => !v26_10_1Keys.has(key)),
      ).toEqual(Object.keys(addedSinceV26_10_1));
      expect(
        Object.keys(WorktreeCleanupRules.fields).filter((key) => !v26_10_1RuleKeys.has(key)),
      ).toEqual(Object.keys(rulesAddedSinceV26_10_1));
    });

    it("keeps them when the client resends the entry to edit another key", () => {
      // Decoded the way the server receives it, from a client whose schema predates the keys.
      const patch = decodeServerSettingsPatch({
        projectSettingsOverrides: {
          [projectId]: {
            defaultAutoPull: true,
            worktreeCleanup: {
              mode: "custom",
              rules: {
                worktreeAfterDays: 7,
                worktreeOnMerge: true,
                worktreeOnDelete: false,
                worktreeUnchanged: false,
              },
            },
          },
        },
      });

      expect(applyServerSettingsPatch(current, patch).projectSettingsOverrides[projectId]).toEqual({
        ...stored,
        defaultAutoPull: true,
      });
    });

    it("removes them when a client lists them as removed", () => {
      const {
        reviewGuideModelSelection: _model,
        reviewGuideInstructions: _instructions,
        ...rest
      } = stored;

      const patched = applyServerSettingsPatch(current, {
        projectSettingsOverrides: { [projectId]: rest },
        projectSettingsOverrideRemovals: {
          [projectId]: ["reviewGuideModelSelection", "reviewGuideInstructions"],
        },
      });

      expect(patched.projectSettingsOverrides[projectId]).toEqual(rest);
    });

    it("clears a done-worktree rule a current client sends as null", () => {
      const patch = decodeServerSettingsPatch({
        projectSettingsOverrides: {
          [projectId]: {
            ...stored,
            worktreeCleanup: {
              mode: "custom",
              rules: { ...stored.worktreeCleanup.rules, worktreeDoneAfterDays: null },
            },
          },
        },
      });

      expect(
        applyServerSettingsPatch(current, patch).projectSettingsOverrides[projectId]
          ?.worktreeCleanup,
      ).toEqual({
        mode: "custom",
        rules: { ...stored.worktreeCleanup.rules, worktreeDoneAfterDays: null },
      });
    });
  });

  it("upserts and removes secretProviders per entry so concurrent edits cannot clobber", () => {
    const personal = SecretProviderId.make("personal");
    const work = SecretProviderId.make("work");
    const onePassword = (label: string, account: string) => ({
      kind: SecretProviderKind.make("one_password"),
      label,
      config: { account },
    });
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      secretProviders: { [personal]: onePassword("Personal", "my.1password.com") },
    };

    const added = applyServerSettingsPatch(current, {
      secretProviders: { [work]: onePassword("Work", "team.1password.com") },
    });
    expect(Object.keys(added.secretProviders)).toEqual([personal, work]);

    const removed = applyServerSettingsPatch(added, { secretProviders: { [personal]: null } });
    expect(Object.keys(removed.secretProviders)).toEqual([work]);
  });

  it("keeps the chosen base profile when custom values match another preset", () => {
    const { profile: _profile, ...performanceValues } =
      getBackgroundActivityPresetSettings("performance");
    const next = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      backgroundActivity: {
        schemaVersion: 1,
        profile: "custom",
        baseProfile: "balanced",
        overrides: performanceValues,
      },
    });

    expect(next.backgroundActivity.profile).toBe("custom");
    expect(next.backgroundActivity.baseProfile).toBe("balanced");
  });

  it("stores background activity profiles as a versioned object and syncs legacy aliases", () => {
    const next = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      backgroundActivity: {
        schemaVersion: 1,
        profile: "battery-saver",
        overrides: {},
      },
    });

    expect(next.backgroundActivity).toEqual({
      schemaVersion: 1,
      profile: "battery-saver",
      overrides: {},
    });
    expect(resolveServerBackgroundActivitySettings(next).profile).toBe("battery-saver");
    expect(
      Duration.toMillis(resolveServerBackgroundActivitySettings(next).automaticGitFetchInterval),
    ).toBe(0);
    expect(
      Duration.toMillis(
        resolveServerBackgroundActivitySettings(next).providerHealthRefreshInterval,
      ),
    ).toBe(Duration.toMillis(Duration.minutes(15)));
  });

  it("turns legacy interval patches into custom background activity overrides", () => {
    const next = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      automaticGitFetchInterval: Duration.seconds(15),
    });

    expect(next.backgroundActivity).toEqual({
      schemaVersion: 1,
      profile: "custom",
      baseProfile: "balanced",
      overrides: {
        automaticGitFetchInterval: Duration.seconds(15),
      },
    });
    expect(resolveServerBackgroundActivitySettings(next).profile).toBe("balanced");
    expect(
      Duration.toMillis(resolveServerBackgroundActivitySettings(next).automaticGitFetchInterval),
    ).toBe(15_000);
  });
});

describe("worktreesDirectory", () => {
  it("remembers previous custom locations so their worktrees stay managed", () => {
    const first = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, { worktreesDirectory: "/a" });
    expect(first.previousWorktreesDirectories).toEqual([]);
    const second = applyServerSettingsPatch(first, { worktreesDirectory: "/b" });
    expect(second.previousWorktreesDirectories).toEqual(["/a"]);
    const reset = applyServerSettingsPatch(second, { worktreesDirectory: "" });
    expect(reset.previousWorktreesDirectories).toEqual(["/a", "/b"]);
    const back = applyServerSettingsPatch(reset, { worktreesDirectory: "/a" });
    expect(back.previousWorktreesDirectories).toEqual(["/b"]);
  });
});

describe("synchronized model preferences", () => {
  const provider = ProviderInstanceId.make("codex_work");
  const saved = {
    favorites: [{ provider, model: "sol" }],
    providerModelPreferences: { [provider]: { hiddenModels: ["astra"], modelOrder: ["sol"] } },
  };

  it("preserves unrelated models and providers during bulk visibility and order edits", () => {
    const otherProvider = ProviderInstanceId.make("claude_work");
    const initial = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      providerModelPreferences: {
        ...saved.providerModelPreferences,
        [otherProvider]: { hiddenModels: ["opus"], modelOrder: ["sonnet", "opus"] },
      },
    });
    const mobile = applyServerSettingsPatch(initial, {
      setModelsHidden: [{ provider, model: "luna", hidden: true }],
    });
    const web = applyServerSettingsPatch(mobile, {
      setModelsHidden: [
        { provider, model: "astra", hidden: false },
        { provider, model: "sol", hidden: true },
      ],
      setProviderModelOrder: { provider, modelOrder: ["sol", "luna", "astra"] },
    });
    expect(initial.providerModelPreferences?.[provider]).toEqual(
      saved.providerModelPreferences[provider],
    );
    expect(web.providerModelPreferences?.[provider]).toEqual({
      hiddenModels: ["luna", "sol"],
      modelOrder: ["sol", "luna", "astra"],
    });
    expect(web.providerModelPreferences?.[otherProvider]).toEqual(
      initial.providerModelPreferences?.[otherProvider],
    );
    expect(
      applyServerSettingsPatch(web, {
        setProviderModelOrder: { provider, modelOrder: [] },
      }).providerModelPreferences?.[provider],
    ).toEqual({ hiddenModels: ["luna", "sol"], modelOrder: [] });
  });

  it("sets favorites without losing changes from other clients", () => {
    const first = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
      setModelFavorites: [{ provider, model: "sol", favorite: true }],
    });
    const second = applyServerSettingsPatch(first, {
      setModelFavorites: [{ provider, model: "astra", favorite: true }],
    });
    expect(second.favorites).toEqual([
      { provider, model: "sol" },
      { provider, model: "astra" },
    ]);
    const removed = applyServerSettingsPatch(second, {
      setModelFavorites: [{ provider, model: "sol", favorite: false }],
    });
    expect(removed.favorites).toEqual([{ provider, model: "astra" }]);
    expect(
      applyServerSettingsPatch(removed, {
        setModelFavorites: [{ provider, model: "astra", favorite: false }],
      }).favorites,
    ).toEqual([]);
  });

  it("unstars a favorite saved under an alias and stars it again by slug", () => {
    const other = ProviderInstanceId.make("codex_home");
    const model = (slug: string, aliases: ReadonlyArray<string>) => ({
      slug,
      name: slug,
      aliases,
      isCustom: false,
      capabilities: null,
    });
    // "carbon" is a slug here and an alias of another model. The slug wins.
    const providers = [
      { instanceId: provider, models: [model("carbon", ["default"]), model("flash", ["carbon"])] },
      { instanceId: other, models: [model("flash", ["default"])] },
    ];
    const favorites = [
      { provider, model: "default" },
      { provider, model: "carbon" },
      { provider, model: "default" },
      { provider, model: "sol" },
      { provider: other, model: "default" },
    ];
    expect(favorites.map((favorite) => resolveModelFavoriteSlug(providers, favorite))).toEqual([
      "carbon",
      "carbon",
      "carbon",
      "sol",
      "flash",
    ]);
    const row = { provider, model: "carbon" };
    const unstarred = applyServerSettingsPatch(
      { ...DEFAULT_SERVER_SETTINGS, favorites },
      { setModelFavorites: modelFavoriteChanges(providers, favorites, row, false) },
    );
    expect(unstarred.favorites).toEqual([favorites[3], favorites[4]]);
    expect(
      applyServerSettingsPatch(unstarred, {
        setModelFavorites: modelFavoriteChanges(providers, unstarred.favorites ?? [], row, true),
      }).favorites,
    ).toEqual([favorites[3], favorites[4], row]);
  });
});

describe("resolveSpeechPostProcessingModelSelection", () => {
  it("follows the text generation model until a usable cleanup model is set", () => {
    const textGeneration = createModelSelection(ProviderInstanceId.make("codex"), "gpt-6-luna");
    const cleanup = createModelSelection(ProviderInstanceId.make("claudeAgent"), "claude-haiku", [
      { id: "effort", value: "low" },
    ]);
    const base = { ...DEFAULT_SERVER_SETTINGS, textGenerationModelSelection: textGeneration };
    expect(resolveSpeechPostProcessingModelSelection(base)).toBe(textGeneration);
    const pinned = applyServerSettingsPatch(base, { speechPostProcessingModelSelection: cleanup });
    expect(resolveSpeechPostProcessingModelSelection(pinned)).toEqual(cleanup);
    expect(
      resolveSpeechPostProcessingModelSelection({
        ...pinned,
        providerInstances: {
          [ProviderInstanceId.make("claudeAgent")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: false,
            config: {},
          },
        },
      }),
    ).toBe(textGeneration);
    expect(
      resolveSpeechPostProcessingModelSelection(pinned, [
        {
          instanceId: "claudeAgent",
          enabled: true,
          installed: true,
          supportsTextGeneration: false,
        },
      ] as never),
    ).toBe(textGeneration);
    expect(
      applyServerSettingsPatch(pinned, { speechPostProcessingModelSelection: null })
        .speechPostProcessingModelSelection,
    ).toBeNull();
  });
});
