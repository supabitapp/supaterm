import {
  getPromptControlledTraits,
  isReasoningControl,
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@supaterm/client-runtime/model-traits";
import type {
  ModelCapabilities,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProviderModel } from "@supaterm/contracts/server";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionDescriptors,
  withImplicitFastModeDefault,
} from "@supaterm/shared/model";

export function resolveProviderOptionDescriptors(input: {
  readonly capabilities: ModelCapabilities | null | undefined;
  readonly selections: ReadonlyArray<ProviderOptionSelection> | null | undefined;
}): ReadonlyArray<ProviderOptionDescriptor> {
  if (!input.capabilities) {
    return [];
  }
  return getProviderOptionDescriptors({
    caps: input.capabilities,
    selections: withImplicitFastModeDefault(input.capabilities, input.selections),
  });
}

export const ULTRATHINK_LABEL = "Ultrathink";

export function resolveReasoningControls(descriptors: ReadonlyArray<ProviderOptionDescriptor>) {
  const select = descriptors.find(
    (entry) => isReasoningSelect(entry) && selectableProviderOptionChoices(entry).length > 0,
  );
  const switches = descriptors.filter(
    (entry) => entry.type === "boolean" && (isReasoningControl(entry) || entry.id === "ultracode"),
  );
  const descriptor = select ?? switches.find(isReasoningControl);
  return descriptor ? { descriptor, switches } : null;
}

export function quickEffortOptions(
  descriptors: readonly ProviderOptionDescriptor[],
  prompt: string,
) {
  const controls = resolveReasoningControls(descriptors);
  if (!controls || controls.switches.length || controls.descriptor.type !== "select") return null;
  if (getPromptControlledTraits(descriptors, prompt).ultrathinkPromptControlled) return null;
  const choices = selectableProviderOptionChoices(controls.descriptor);
  if (choices.length > 8 || choices.some((choice) => choice.description)) return null;
  return { descriptor: controls.descriptor, choices };
}

/** Spells out the Fast off the picker shows, or a provider such as Cursor applies its own default. */
export function withImplicitFastModeSelection(
  selection: ModelSelection,
  providers: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "capabilities">>;
  }>,
): ModelSelection {
  const capabilities = providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.slug === selection.model)?.capabilities;
  const options = capabilities
    ? withImplicitFastModeDefault(capabilities, selection.options)
    : selection.options;
  return options === selection.options ? selection : { ...selection, options };
}

export function applyProviderOptionSelection(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  change: ProviderOptionSelection,
): ReadonlyArray<ProviderOptionSelection> | null {
  const descriptor = descriptors.find((candidate) => candidate.id === change.id);
  if (!descriptor) {
    return null;
  }
  if (
    (descriptor.type === "boolean" && typeof change.value !== "boolean") ||
    (descriptor.type === "select" &&
      (typeof change.value !== "string" ||
        !descriptor.options.some((option) => option.id === change.value)))
  ) {
    return null;
  }

  const nextDescriptors = descriptors.map((candidate) =>
    candidate.id === descriptor.id
      ? {
          ...candidate,
          currentValue: change.value,
        }
      : candidate,
  ) as ReadonlyArray<ProviderOptionDescriptor>;

  return buildProviderOptionSelectionsFromDescriptors(nextDescriptors) ?? [];
}
