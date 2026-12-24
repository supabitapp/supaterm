import { describe, expect, it } from "vite-plus/test";
import type { ProviderOptionDescriptor } from "@supaterm/contracts/model";
import { getSpeedToggle } from "@supaterm/client-runtime/provider-speed-toggle";
import { buildTraitsTriggerLabel } from "@supaterm/client-runtime/model-traits";

function selectDescriptor(
  id: string,
  options: ReadonlyArray<{ id: string; label: string; isDefault?: boolean }>,
  currentValue: string,
): Extract<ProviderOptionDescriptor, { type: "select" }> {
  return { id, label: id, type: "select", options: [...options], currentValue };
}

function fastModeDescriptor(
  currentValue: boolean,
): Extract<ProviderOptionDescriptor, { type: "boolean" }> {
  return { id: "fastMode", label: "Fast Mode", type: "boolean", currentValue };
}

function serviceTierDescriptor(
  currentValue: "default" | "priority" | "ultrafast" | "flex",
): Extract<ProviderOptionDescriptor, { type: "select" }> {
  return {
    id: "serviceTier",
    label: "Service Tier",
    type: "select",
    options: [
      { id: "default", label: "Standard", isDefault: true },
      { id: "priority", label: "Fast" },
      { id: "ultrafast", label: "Ultrafast" },
      { id: "flex", label: "Flex" },
    ],
    currentValue,
  };
}

const EFFORT = selectDescriptor(
  "reasoningEffort",
  [
    { id: "high", label: "High" },
    { id: "max", label: "Max" },
  ],
  "high",
);
const CONTEXT_WINDOW = selectDescriptor(
  "contextWindow",
  [
    { id: "200k", label: "200k" },
    { id: "1m", label: "1M" },
  ],
  "1m",
);

function label(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  ultrathinkPromptControlled = false,
) {
  return buildTraitsTriggerLabel({
    descriptors,
    speedToggle: getSpeedToggle(descriptors),
    primarySelectDescriptorId: "reasoningEffort",
    ultrathinkPromptControlled,
  });
}

describe("buildTraitsTriggerLabel", () => {
  it("leaves speed to the toggle", () => {
    for (const fastMode of [false, true]) {
      expect(label([EFFORT, fastModeDescriptor(fastMode), CONTEXT_WINDOW])).toBe("High · 1M");
    }
    const unsetFastMode: ProviderOptionDescriptor = {
      id: "fastMode",
      label: "Fast Mode",
      type: "boolean",
    };
    expect(label([EFFORT, unsetFastMode])).toBe("High");
    for (const tier of ["default", "priority", "ultrafast"] as const) {
      expect(label([EFFORT, serviceTierDescriptor(tier)])).toBe("High");
    }
  });

  it("keeps other Codex service tiers in the label", () => {
    expect(label([EFFORT, serviceTierDescriptor("flex")])).toBe("High · Flex");
  });

  it("keeps Standard as text for models without speed tiers", () => {
    const descriptor = serviceTierDescriptor("default");
    const nonSpeedDescriptor = {
      ...descriptor,
      options: descriptor.options.filter(({ id }) => id === "default" || id === "flex"),
    };
    expect(label([EFFORT, nonSpeedDescriptor])).toBe("High · Standard");
    expect(label([nonSpeedDescriptor])).toBe("Standard");
  });

  it("keeps the Codex service tier readable when it is the only trait", () => {
    expect(label([serviceTierDescriptor("default")])).toBe("Standard");
    expect(label([serviceTierDescriptor("priority")])).toBe("Fast");
    expect(label([serviceTierDescriptor("ultrafast")])).toBe("Ultrafast");
  });

  it("names single-option selects only when no other trait has a label", () => {
    const fixed = (id: string, label: string) => selectDescriptor(id, [{ id, label }], id);
    const cyberAccess = fixed("standard", "Standard");
    expect(label([EFFORT, cyberAccess])).toBe("High");
    expect(label([fixed("medium", "Medium"), cyberAccess])).toBe("Medium · Standard");
    expect(label([fixed("high", "High"), serviceTierDescriptor("default")])).toBe("High");
  });

  it("keeps non-fastMode booleans as text labels", () => {
    const thinking: Extract<ProviderOptionDescriptor, { type: "boolean" }> = {
      id: "thinking",
      label: "Thinking",
      type: "boolean",
      currentValue: true,
    };
    expect(label([EFFORT, thinking])).toBe("High · Thinking On");
  });

  it("names the Ultracode toggle beside any effort only while it is on", () => {
    const ultracode = (currentValue: boolean): ProviderOptionDescriptor => ({
      id: "ultracode",
      label: "Ultracode",
      type: "boolean",
      currentValue,
    });
    expect(label([EFFORT, ultracode(true)])).toBe("High · Ultracode");
    expect(label([EFFORT, ultracode(false)])).toBe("High");
  });

  it("stays blank when descriptors resolve to no label and there is no speed tier", () => {
    const unresolved: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: "effort",
      label: "effort",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    };
    expect(label([unresolved])).toBe("");
    expect(label([fastModeDescriptor(true)])).toBe("");
  });

  it("still renders the prompt-controlled ultrathink label", () => {
    expect(label([EFFORT, serviceTierDescriptor("priority")], true)).toBe("Ultrathink");
  });
});
