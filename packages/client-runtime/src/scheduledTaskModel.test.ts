import { describe, expect, it } from "@effect/vitest";
import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@supaterm/contracts/model";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerConfig } from "@supaterm/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";

import { scheduledTaskDefaultModel } from "./scheduledTaskModel.ts";

const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const projectId = ProjectId.make("project");

const provider = (instanceId: ProviderInstanceId, models: ReadonlyArray<object>, extra = {}) => ({
  instanceId,
  driver: instanceId === codex ? "codex" : "claudeAgent",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  models: models.map((model) => ({ isCustom: false, capabilities: null, ...model })),
  ...extra,
});

describe("scheduledTaskDefaultModel", () => {
  const projectSelection = { instanceId: codex, model: "project-model" };
  const config = {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      defaultModelSelection: { instanceId: codex, model: "environment-model" },
    },
    providers: [
      provider(codex, [
        { slug: "environment-model", name: "Environment" },
        { slug: "project-model", name: "Project" },
      ]),
    ],
  } as unknown as ServerConfig;

  it("prefers the project's configured model", () => {
    expect(
      scheduledTaskDefaultModel(config, { id: projectId, defaultModelSelection: projectSelection }),
    ).toEqual(projectSelection);
    const overridden = {
      ...config,
      settings: {
        ...config.settings,
        projectSettingsOverrides: { [projectId]: { defaultModelSelection: projectSelection } },
      },
    };
    expect(scheduledTaskDefaultModel(overridden, { id: projectId })).toEqual(projectSelection);
  });

  it("uses the environment default with its provider options", () => {
    const selection = {
      instanceId: codex,
      model: "environment-model",
      options: [{ id: "reasoning", value: "high" }],
    };
    expect(
      scheduledTaskDefaultModel(
        { ...config, settings: { ...config.settings, defaultModelSelection: selection } },
        { id: projectId },
      ),
    ).toEqual(selection);
  });

  it("falls back to the environment default when the project provider is unavailable", () => {
    expect(
      scheduledTaskDefaultModel(config, {
        id: projectId,
        defaultModelSelection: {
          instanceId: ProviderInstanceId.make("unavailable"),
          model: "missing",
        },
      }),
    ).toEqual({ instanceId: codex, model: "environment-model" });
  });

  it("uses the advertised default instead of catalog order when no default is configured", () => {
    const settings = { ...config.settings, defaultModelSelection: null };
    const providers = [
      provider(codex, [{ slug: "first-model" }, { slug: "catalog-default", isDefault: true }]),
    ] as unknown as ServerConfig["providers"];
    expect(scheduledTaskDefaultModel({ settings, providers }, null)).toEqual({
      instanceId: codex,
      model: "catalog-default",
    });
  });

  it("does not choose an implicit model on a disabled provider", () => {
    const settings = {
      ...config.settings,
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [codex]: { enabled: false } } },
      },
    };
    expect(scheduledTaskDefaultModel({ ...config, settings }, { id: projectId })).toBeNull();
  });

  it("keeps a default model saved as the alias of the provider's default", () => {
    const antigravity = ProviderInstanceId.make("antigravity");
    const saved = { instanceId: antigravity, model: ANTIGRAVITY_DEFAULT_MODEL };
    const withAlias = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: saved,
        providerInstances: { [antigravity]: { driver: "antigravity", enabled: true } },
      },
      providers: [
        {
          ...provider(antigravity, [
            { slug: "gemini-4-carbon", isDefault: true, aliases: [ANTIGRAVITY_DEFAULT_MODEL] },
          ]),
          driver: "antigravity",
        },
      ],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(withAlias, null)).toEqual(saved);
  });

  // Clients drifted on these: mobile kept a signed-out default, web offered hidden models.
  it("skips defaults and models a new task could not run or the picker hides", () => {
    const drifted = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: { instanceId: claude, model: "opus" },
        providerModelPreferences: { [codex]: { hiddenModels: ["hidden"], modelOrder: [] } },
      },
      providers: [
        provider(claude, [{ slug: "opus" }], { auth: { status: "unauthenticated" } }),
        provider(codex, [
          { slug: "legacy", isLegacy: true },
          { slug: "hidden", isDefault: true },
          { slug: "listed" },
        ]),
      ],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(drifted, null)).toEqual({
      instanceId: codex,
      model: "listed",
    });
  });

  it("skips a saved default the user hid, unless it is a custom model", () => {
    const withSavedDefault = (isCustom: boolean) =>
      ({
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: { instanceId: codex, model: "hidden" },
          providerModelPreferences: { [codex]: { hiddenModels: ["hidden"], modelOrder: [] } },
        },
        providers: [
          provider(claude, [{ slug: "other-provider", isDefault: true }]),
          provider(codex, [
            { slug: "hidden", isCustom },
            { slug: "listed", isDefault: true },
          ]),
        ],
      }) as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(withSavedDefault(true), null)?.model).toBe("hidden");
    expect(scheduledTaskDefaultModel(withSavedDefault(false), null)?.model).toBe("listed");
  });

  it("keeps a hidden default saved as a custom model before the provider reports it", () => {
    const customModels = ["gpt-team"];
    const beforeRefresh = {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: { instanceId: codex, model: "gpt-team" },
        providerModelPreferences: { [codex]: { hiddenModels: ["gpt-team"], modelOrder: [] } },
        providerInstances: {
          [codex]: { driver: "codex", enabled: true, config: { customModels } },
        },
      },
      providers: [provider(codex, [{ slug: "gpt-other", isDefault: true }])],
    } as unknown as ServerConfig;
    expect(scheduledTaskDefaultModel(beforeRefresh, null)?.model).toBe("gpt-team");
  });
});
