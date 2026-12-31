import { useState } from "react";
import { useIsFocused } from "@react-navigation/native";
import {
  getPromptControlledTraits,
  selectableProviderOptionChoices,
} from "@supaterm/client-runtime/model-traits";
import type { ProviderOptionDescriptor } from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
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
import { resolveReasoningControls, ULTRATHINK_LABEL } from "../../lib/providerOptions";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ComposerModelPicker } from "./ComposerModelPicker";
import {
  ComposerPickerSession,
  type ExistingThreadSettingsRouteParams,
} from "./ThreadSettingsSheet";
import { useGT } from "gt-react-native";

export function ComposerModelControl(props: {
  readonly settingsParams: ExistingThreadSettingsRouteParams | undefined;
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
  const [page, setPage] = useState<"models" | "effort" | null>(null);
  const focused = useIsFocused();
  const descriptor = resolveReasoningControls(props.descriptors)?.descriptor;
  const promptTraits = getPromptControlledTraits(props.descriptors, props.prompt);
  const promptControlled =
    promptTraits.ultrathinkPromptControlled &&
    descriptor?.id === promptTraits.primarySelectDescriptor?.id;
  const value = getProviderOptionCurrentValue(
    descriptor,
    props.selectedModel,
    props.reportedModelSelection,
  );
  const choices = descriptor?.type === "select" ? selectableProviderOptionChoices(descriptor) : [];
  const selected = choices.findIndex((choice) => choice.id === value);
  const effort =
    descriptor && !promptControlled && choices.length > 1 && selected >= 0
      ? { id: descriptor.id, label: descriptor.label, choices, selected }
      : null;
  if (page && (!focused || (page === "effort" && !effort))) setPage(null);
  const reasoningLabel = (() => {
    if (!descriptor) return;
    const { selectedModel, reportedModelSelection } = props;
    if (descriptor.type === "boolean") {
      return value === undefined ? gt`Default` : value ? gt`On` : gt`Off`;
    }
    return promptControlled
      ? ULTRATHINK_LABEL
      : (getProviderOptionCurrentLabel(descriptor, selectedModel, reportedModelSelection) ??
          gt`Default`);
  })();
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
              badgeText={badge.initials}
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
        onPress={
          props.modelOption && !props.modelOption.isUnavailable
            ? () => setPage("models")
            : props.onPress
        }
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
            maxWidth="100%"
            onPress={effort ? () => setPage("effort") : props.onOpenReasoning}
          />
        </>
      ) : null}
      {page ? (
        <ComposerPickerSession
          effortOnly={page === "effort"}
          params={props.settingsParams}
          onClose={() => setPage("effort")}
        >
          <ComposerModelPicker
            page={page}
            modelLabel={shortLabel}
            effort={effort}
            onPageChange={setPage}
            onOptions={props.onOpenReasoning}
            onSearch={props.onPress}
          />
        </ComposerPickerSession>
      ) : null}
    </View>
  );
}
