import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@supaterm/client-runtime/model-traits";
import {
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ProviderOptionDescriptor,
  type RuntimeMode,
} from "@supaterm/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
  withImplicitFastModeSelection,
} from "../../lib/providerOptions";
import {
  RUNTIME_MODE_CHOICES,
  managedRuntimeModeSwitch,
  reasoningSliderOptions,
  resolveNewThreadRuntimeMode,
  runtimeModeChoicesForBoth,
  withManagedRuntimeModeLimits,
} from "./thread-settings-options";

const policy = (organization: string, maxRuntimeMode?: RuntimeMode): ManagedPolicySummary => ({
  organization,
  lockedSettings: [],
  ...(maxRuntimeMode === undefined ? {} : { limits: { maxRuntimeMode } }),
});

describe("managed runtime mode limits", () => {
  it("disables modes above the strictest target's ceiling with that target's reason", () => {
    const choices = withManagedRuntimeModeLimits(RUNTIME_MODE_CHOICES, [
      policy("Wide Corp", "auto"),
      undefined,
      policy("Narrow Corp", "auto-accept-edits"),
    ]);

    expect(choices.map((choice) => [choice.mode, choice.disabledReason])).toEqual([
      ["approval-required", undefined],
      ["auto-accept-edits", undefined],
      ["auto", "Narrow Corp limits threads to Auto-accept edits."],
      ["full-access", "Wide Corp limits threads to Auto."],
    ]);
  });

  it("drops a new thread's draft mode above the ceiling for the default held to it", () => {
    const capped = policy("Corp", "auto");
    expect(resolveNewThreadRuntimeMode("full-access", "auto", capped)).toBe("auto");
    expect(resolveNewThreadRuntimeMode("approval-required", "auto", capped)).toBe(
      "approval-required",
    );
    expect(resolveNewThreadRuntimeMode(undefined, "auto", capped)).toBe("auto");
    expect(resolveNewThreadRuntimeMode(undefined, "full-access", capped)).toBe("auto");
    expect(resolveNewThreadRuntimeMode("full-access", "auto", undefined)).toBe("full-access");
  });

  it("offers the broadest mode the provider supports under the ceiling", () => {
    const capped = policy("Corp", "auto");
    expect(managedRuntimeModeSwitch(capped, "full-access", undefined)).toEqual({
      denial: "Corp limits threads to Auto.",
      target: expect.objectContaining({ mode: "auto", label: "Auto" }),
    });
    expect(
      managedRuntimeModeSwitch(capped, "full-access", ["approval-required", "full-access"])?.target
        ?.mode,
    ).toBe("approval-required");
    expect(managedRuntimeModeSwitch(capped, "auto", undefined)).toBeUndefined();
    expect(managedRuntimeModeSwitch(undefined, "full-access", undefined)).toBeUndefined();
  });
});

const effortDescriptor: Extract<ProviderOptionDescriptor, { type: "select" }> = {
  id: "effort",
  label: "Reasoning",
  type: "select",
  options: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium", isDefault: true },
    { id: "high", label: "High" },
    { id: "ultrathink", label: "Ultrathink" },
    { id: "ultracode", label: "Ultracode" },
  ],
  currentValue: "high",
  promptInjectedValues: ["ultrathink"],
};

describe("runtime choices while a model is staged", () => {
  it("offers only modes the applied model also takes, with its reasons", () => {
    const choice = (mode: RuntimeMode, disabledReason?: string) => ({
      ...RUNTIME_MODE_CHOICES.find((entry) => entry.mode === mode)!,
      ...(disabledReason === undefined ? {} : { disabledReason }),
    });
    const staged = [choice("approval-required"), choice("auto"), choice("full-access")];
    const applied = [choice("approval-required"), choice("full-access", "Capped by policy")];

    expect(runtimeModeChoicesForBoth(staged, applied)).toEqual([
      choice("approval-required"),
      choice("full-access", "Capped by policy"),
    ]);
  });
});

describe("fast mode switch", () => {
  // regression: #29729 Cursor reports Fast on by default, but its picker shows an unset fastMode as off
  it("shows an unset fast mode as off, saves it as off and turns it on when toggled", () => {
    const capabilities = {
      optionDescriptors: [
        { id: "fastMode", label: "Fast", type: "boolean", currentValue: true } as const,
      ],
    };
    const selection = { instanceId: ProviderInstanceId.make("cursor"), model: "composer-2.5" };
    const descriptors = resolveProviderOptionDescriptors({ capabilities, selections: undefined });
    const shown = descriptors.find((descriptor) => descriptor.id === "fastMode")?.currentValue;

    expect({
      shown,
      saved: withImplicitFastModeSelection(selection, [
        { instanceId: selection.instanceId, models: [{ slug: selection.model, capabilities }] },
      ]).options,
      afterToggle: applyProviderOptionSelection(descriptors, { id: "fastMode", value: !shown }),
    }).toEqual({
      shown: false,
      saved: [{ id: "fastMode", value: false }],
      afterToggle: [{ id: "fastMode", value: true }],
    });
  });
});

describe("reasoningSliderOptions", () => {
  it("positions the thumb among selectable levels after hidden choices are removed", () => {
    const descriptor = {
      ...effortDescriptor,
      options: [
        effortDescriptor.options[3]!,
        effortDescriptor.options[0]!,
        effortDescriptor.options[4]!,
        effortDescriptor.options[1]!,
        effortDescriptor.options[2]!,
      ],
    };
    expect(reasoningSliderOptions(descriptor, "high")).toEqual({
      choices: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
      ],
      selectedIndex: 2,
    });
  });

  it.each(["ultrathink", "ultracode", "unknown", undefined])(
    "preserves the choice picker when the current level is %s",
    (currentValue) => {
      expect(reasoningSliderOptions(effortDescriptor, currentValue)).toBeNull();
    },
  );

  it("supports a model with one fixed reasoning level", () => {
    expect(
      reasoningSliderOptions(
        { ...effortDescriptor, options: [{ id: "high", label: "High" }] },
        "high",
      ),
    ).toEqual({ choices: [{ id: "high", label: "High" }], selectedIndex: 0 });
  });

  it("does not create stops for a model with no selectable levels", () => {
    expect(reasoningSliderOptions({ ...effortDescriptor, options: [] }, "high")).toBeNull();
  });
});

describe("prompt-controlled reasoning", () => {
  it("removes the prefix when choosing a regular effort and saves Ultracode as an option", () => {
    const descriptors = [effortDescriptor];
    const prompt = "Ultrathink:\nsolve it";
    expect(
      getTraitSelectChange(
        { ...getPromptControlledTraits(descriptors, prompt), descriptors },
        effortDescriptor,
        prompt,
        "ultracode",
      ),
    ).toEqual({ prompt: "solve it", modelOptions: [{ id: "effort", value: "ultracode" }] });
    expect(
      getTraitSelectChange(
        { ...getPromptControlledTraits(descriptors, prompt), descriptors },
        effortDescriptor,
        prompt,
        "low",
      ),
    ).toEqual({ prompt: "solve it", modelOptions: [{ id: "effort", value: "low" }] });
  });
});
