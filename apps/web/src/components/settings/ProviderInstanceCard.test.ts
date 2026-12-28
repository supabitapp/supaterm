import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerProviderModel } from "@supaterm/contracts/server";

import { providerModelsForDisplay } from "@supaterm/client-runtime/provider-models";
import type { CustomModelDefinition } from "@supaterm/shared/model";
function deriveProviderModelsForDisplay(input: {
  readonly driver: ProviderDriverKind;
  readonly liveModels: ReadonlyArray<ServerProviderModel> | undefined;
  readonly customModels: ReadonlyArray<CustomModelDefinition>;
}): ReadonlyArray<ServerProviderModel> {
  return providerModelsForDisplay(input.liveModels, input.customModels, input.driver);
}

describe("deriveProviderModelsForDisplay", () => {
  it("does not restore unsupported Claude Fast from a saved custom definition", () => {
    const capabilities = {
      optionDescriptors: [{ id: "fastMode", label: "Fast Mode", type: "boolean" as const }],
    };
    const customModels = [{ slug: "custom", name: "Custom", capabilities }];
    const models = deriveProviderModelsForDisplay({
      driver: ProviderDriverKind.make("claudeAgent"),
      liveModels: [
        { ...customModels[0]!, isCustom: true, capabilities: { optionDescriptors: [] } },
      ],
      customModels,
    });
    expect(models[0]?.capabilities?.optionDescriptors).toEqual([]);
    expect(customModels[0]?.capabilities).toBe(capabilities);
  });

  it("prefers the entry's name and capabilities over the stale live custom row", () => {
    const liveCapabilities = { optionDescriptors: [] };
    const customCapabilities = {
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select" as const,
          options: [{ id: "high", label: "High", isDefault: true }],
          currentValue: "high",
        },
      ],
    };
    const liveModels: ReadonlyArray<ServerProviderModel> = [
      { slug: "bare", name: "bare", isCustom: true, capabilities: liveCapabilities },
      { slug: "named", name: "named", isCustom: true, capabilities: liveCapabilities },
    ];

    const display = deriveProviderModelsForDisplay({
      driver: ProviderDriverKind.make("codex"),
      liveModels,
      customModels: [
        { slug: "bare", name: "bare", capabilities: null },
        { slug: "named", name: "My Model", capabilities: customCapabilities },
      ],
    });

    expect(display[0]).toEqual({
      slug: "bare",
      name: "bare",
      isCustom: true,
      capabilities: liveCapabilities,
    });
    expect(display[1]).toEqual({
      slug: "named",
      name: "My Model",
      isCustom: true,
      capabilities: customCapabilities,
    });
  });
});
