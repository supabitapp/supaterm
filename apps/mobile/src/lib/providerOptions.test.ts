import { describe, expect, it } from "vite-plus/test";

import type { ModelCapabilities } from "@supaterm/contracts/model";

import {
  applyProviderOptionSelection,
  quickEffortOptions,
  resolveReasoningControls,
  resolveProviderOptionDescriptors,
} from "./providerOptions";

const CODEX_CAPABILITIES = {
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: [
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
      ],
      currentValue: "medium",
    },
    {
      id: "serviceTier",
      label: "Service Tier",
      type: "select",
      options: [
        { id: "default", label: "Standard", isDefault: true },
        { id: "priority", label: "Fast" },
      ],
      currentValue: "default",
    },
  ],
} as const satisfies ModelCapabilities;

describe("mobile provider options", () => {
  it("only offers quick effort for independent choices and leaves prompt and toggle controls on the sheet", () => {
    const effort = {
      ...CODEX_CAPABILITIES.optionDescriptors[0],
      promptInjectedValues: ["ultrathink"],
      options: [
        ...CODEX_CAPABILITIES.optionDescriptors[0].options,
        { id: "ultrathink", label: "Ultrathink" },
      ],
    };
    expect(quickEffortOptions([effort], "")?.choices).toEqual(
      CODEX_CAPABILITIES.optionDescriptors[0].options,
    );
    expect(quickEffortOptions([effort], "Ultrathink: review this")).toBeNull();
    expect(
      quickEffortOptions([effort, { id: "ultracode", type: "boolean", label: "Ultracode" }], ""),
    ).toBeNull();
  });

  it.each(["reasoningEffort", "effort", "reasoning", "variant", "thinking"])(
    "finds the %s reasoning option without selecting other model settings",
    (id) => {
      const reasoning = { ...CODEX_CAPABILITIES.optionDescriptors[0], id };
      const descriptors = [CODEX_CAPABILITIES.optionDescriptors[1], reasoning];

      expect(resolveReasoningControls(descriptors)?.descriptor).toBe(reasoning);
      expect(applyProviderOptionSelection(descriptors, { id, value: "high" })).toEqual([
        { id: "serviceTier", value: "default" },
        { id, value: "high" },
      ]);
    },
  );

  it("uses the provider’s reasoning field and preserves the thinking toggle and tier", () => {
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: {
        optionDescriptors: [
          { id: "thinking", label: "Thinking", type: "boolean", currentValue: true },
          { ...CODEX_CAPABILITIES.optionDescriptors[0], id: "thought_level", role: "reasoning" },
          CODEX_CAPABILITIES.optionDescriptors[1],
        ],
      },
      selections: [{ id: "serviceTier", value: "priority" }],
    });

    expect(resolveReasoningControls(descriptors)?.descriptor.id).toBe("thought_level");
    expect(
      applyProviderOptionSelection(descriptors, { id: "thought_level", value: "high" }),
    ).toEqual([
      { id: "thinking", value: true },
      { id: "thought_level", value: "high" },
      { id: "serviceTier", value: "priority" },
    ]);
  });

  it("supports a thinking toggle and hides reasoning for models without it", () => {
    const thinking = { id: "thinking", label: "Thinking", type: "boolean" as const };
    const promptOnly = { ...CODEX_CAPABILITIES.optionDescriptors[0], options: [] };
    expect(resolveReasoningControls([promptOnly, thinking])).toEqual({
      descriptor: thinking,
      switches: [thinking],
    });
    expect(resolveReasoningControls([promptOnly])).toBeNull();
    expect(resolveReasoningControls([CODEX_CAPABILITIES.optionDescriptors[1]])).toBeNull();
    expect(resolveReasoningControls([])).toBeNull();
  });
});
