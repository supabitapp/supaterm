import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@supaterm/contracts/providerInstance";

import {
  DESCRIPTOR_PRESETS_BY_KIND,
  definitionFromDraft,
  descriptorsFromCapabilities,
  draftFromDefinition,
  type CustomModelDraft,
} from "./customModelEditor.logic";

const draft = (overrides: Partial<CustomModelDraft>): CustomModelDraft => ({
  slug: "my-model",
  name: "",
  descriptors: [],
  ...overrides,
});

describe("customModelEditor.logic", () => {
  it("does not offer or copy Fast for custom Claude models", () => {
    const claude = ProviderDriverKind.make("claudeAgent");
    expect(DESCRIPTOR_PRESETS_BY_KIND[claude]?.some((preset) => preset.id === "fastMode")).toBe(
      false,
    );
    expect(
      descriptorsFromCapabilities(
        { optionDescriptors: [{ id: "fastMode", label: "Fast", type: "boolean" }] },
        claude,
      ),
    ).toEqual([]);
  });
  it("hides legacy custom Fast when reopening Claude models and preserves other providers", () => {
    const entry = {
      slug: "custom",
      name: "Custom",
      capabilities: {
        optionDescriptors: [
          { id: "fastMode", label: "Fast", type: "boolean" as const, currentValue: true },
          { id: "thinking", label: "Thinking", type: "boolean" as const },
        ],
      },
    };
    expect(
      draftFromDefinition(entry, ProviderDriverKind.make("claudeAgent")).descriptors.map(
        (descriptor) => descriptor.id,
      ),
    ).toEqual(["thinking"]);
    expect(
      draftFromDefinition(entry, ProviderDriverKind.make("cursor")).descriptors.map(
        (descriptor) => descriptor.id,
      ),
    ).toEqual(["fastMode", "thinking"]);
  });
  it("round-trips a definition through the draft, marking the current value as default", () => {
    const definition = definitionFromDraft(
      draft({
        name: " My Model ",
        descriptors: [
          {
            key: "a",
            type: "select",
            id: "reasoningEffort",
            label: "Reasoning",
            choices: [
              { key: "a1", id: "low", label: "Low", isDefault: false },
              { key: "a2", id: "high", label: "", isDefault: true },
            ],
          },
          { key: "b", type: "boolean", id: "fastMode", label: "Fast Mode", choices: [] },
        ],
      }),
    );

    expect(definition).toEqual({
      slug: "my-model",
      name: "My Model",
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select",
            options: [
              { id: "low", label: "Low" },
              { id: "high", label: "high", isDefault: true },
            ],
            currentValue: "high",
          },
          { id: "fastMode", label: "Fast Mode", type: "boolean" },
        ],
      },
    });

    const reopened = draftFromDefinition(definition);
    expect(reopened.name).toBe("My Model");
    expect(reopened.descriptors.map((descriptor) => descriptor.id)).toEqual([
      "reasoningEffort",
      "fastMode",
    ]);
    expect(reopened.descriptors[0]!.choices.map((choice) => choice.isDefault)).toEqual([
      false,
      true,
    ]);
  });
});
