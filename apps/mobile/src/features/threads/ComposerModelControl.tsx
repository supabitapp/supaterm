import { getPromptControlledTraits } from "@supaterm/client-runtime/model-traits";
import type { ModelSelection, ProviderOptionDescriptor } from "@supaterm/contracts";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@supaterm/shared/model";

import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import type { ModelOption } from "../../lib/modelOptions";
import { getReasoningOptionDescriptor } from "../../lib/providerOptions";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { selectableChoices } from "./thread-settings-options";
import { useGT } from "gt-react-native";

export function ComposerModelControl(props: {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly selectedModel: ModelSelection | null;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly modelOption: ModelOption | null;
  readonly label: string;
  readonly prompt: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly onOpenReasoning: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const descriptor = getReasoningOptionDescriptor(props.descriptors);
  const promptTraits = getPromptControlledTraits(props.descriptors, props.prompt);
  const currentValue = getProviderOptionCurrentValue(
    descriptor,
    props.selectedModel,
    props.reportedModelSelection,
  );
  const reasoningLabel =
    promptTraits.ultrathinkPromptControlled &&
    descriptor !== undefined &&
    descriptor.id === promptTraits.primarySelectDescriptor?.id
      ? "Ultrathink"
      : descriptor && (descriptor.type === "boolean" || selectableChoices(descriptor).length > 0)
        ? typeof currentValue === "boolean"
          ? currentValue
            ? gt`On`
            : gt`Off`
          : (getProviderOptionCurrentLabel(
              descriptor,
              props.selectedModel,
              props.reportedModelSelection,
            ) ?? gt`Default`)
        : undefined;
  const badge = props.modelOption?.providerBadge;
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const shortLabel = props.modelOption?.shortName ?? props.label;

  return (
    <View className="min-w-0 flex-row items-center">
      <ComposerInlineControl
        accessibilityLabel={[gt`Choose model`, props.label, providerNameLabel]
          .filter(Boolean)
          .join(", ")}
        compact
        disabled={props.disabled}
        emphasized
        renderIcon={(size) =>
          badge?.showBadge ? (
            <ProviderInstanceIcon
              iconUrl={props.modelOption?.providerIconUrl}
              provider={props.modelOption?.providerDriver}
              displayName={badge.displayName}
              accentColor={badge.accentColor}
              showBadge
              surfaceColor={themeVariables["--color-composer-panel"]}
              size={size}
            />
          ) : (
            <ProviderIcon
              iconUrl={props.modelOption?.providerIconUrl}
              provider={props.modelOption?.providerDriver}
              size={size}
            />
          )
        }
        label={providerNameLabel ? `${shortLabel} · ${providerNameLabel}` : shortLabel}
        showChevron={!reasoningLabel}
        maxWidth="100%"
        onPress={props.onPress}
      />
      {descriptor && reasoningLabel ? (
        <>
          <Text accessible={false} className="text-sm text-foreground-muted">
            ·
          </Text>
          <ComposerInlineControl
            accessibilityLabel={`${descriptor.label}, ${reasoningLabel}`}
            compact
            disabled={props.disabled}
            label={reasoningLabel}
            maxWidth="45%"
            onPress={props.onOpenReasoning}
          />
        </>
      ) : null}
    </View>
  );
}
