import type { ProviderOptionDescriptor } from "@supaterm/contracts/model";
import { describe, expect, it } from "vite-plus/test";

import { buildTraitsTriggerLabel, getDescriptorStringValue } from "./modelTraits.ts";
import { getSpeedToggle } from "./providerSpeedToggle.ts";

describe("buildTraitsTriggerLabel", () => {
  it.each([
    { currentValue: undefined, defaultValue: undefined, value: null, label: "Thinking" },
    { currentValue: undefined, defaultValue: "high", value: "high", label: "High" },
    { currentValue: "low", defaultValue: undefined, value: "low", label: "Low" },
    { currentValue: "max", defaultValue: "high", value: "max", label: "Max" },
    { id: "effort", currentValue: undefined, defaultValue: undefined, value: null, label: "" },
  ])("labels Pi thinking without inventing a selection: $label ($value)", (input) => {
    const descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: input.id ?? "thinking",
      label: "Thinking",
      type: "select",
      options: ["low", "high", "max"].map((id) => ({
        id,
        label: id[0]!.toUpperCase() + id.slice(1),
        ...(id === input.defaultValue ? { isDefault: true } : {}),
      })),
      ...(input.currentValue ? { currentValue: input.currentValue } : {}),
    };

    expect(
      buildTraitsTriggerLabel({
        descriptors: [descriptor],
        speedToggle: null,
        primarySelectDescriptorId: descriptor.id,
        ultrathinkPromptControlled: false,
      }),
    ).toBe(input.label);
    expect(getDescriptorStringValue(descriptor)).toBe(input.value);
  });

  it("keeps the Fast indicator when a custom preset's tier labels are translated", () => {
    const descriptors: ReadonlyArray<ProviderOptionDescriptor> = [
      {
        id: "serviceTier",
        label: "Velocidad",
        type: "select",
        options: [
          { id: "default", label: "Estándar", isDefault: true },
          { id: "fast", label: "Rápido" },
        ],
        currentValue: "fast",
      },
    ];
    const speedToggle = getSpeedToggle(descriptors);

    expect(speedToggle?.level).toBe("fast");
    expect(
      buildTraitsTriggerLabel({
        descriptors,
        speedToggle,
        primarySelectDescriptorId: null,
        ultrathinkPromptControlled: false,
      }),
    ).toBe("Rápido");
  });
});
