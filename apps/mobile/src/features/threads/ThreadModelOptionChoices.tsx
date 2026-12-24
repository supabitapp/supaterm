import type { getPromptControlledTraits } from "@supaterm/client-runtime/model-traits";
import type { ProviderOptionDescriptor } from "@supaterm/contracts/model";
import type { ModelSelection } from "@supaterm/contracts/modelSelection";
import { getProviderOptionCurrentValue } from "@supaterm/shared/model";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { READABLE_WIDTH_STYLE } from "../../components/ui/listMetrics";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { resolveReasoningControls } from "../../lib/providerOptions";
import { ChoiceRow } from "./ThreadSettingsRows";
import { selectableChoices } from "./thread-settings-options";

export type ThreadModelOptions = {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly promptTraits: ReturnType<typeof getPromptControlledTraits>;
  readonly selectedModel: ModelSelection | null;
  readonly reportedModelSelection: ModelSelection | null;
  readonly applyOptionChange: (id: string, value: string | boolean) => void;
};

export function SwitchRow(props: {
  readonly label: string;
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly isLast?: boolean;
}) {
  return (
    <View
      className={cn(
        "min-h-[48px] flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-1",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      <Text className="min-w-0 flex-1 text-sm font-supaterm-medium text-foreground">
        {props.label}
      </Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        onValueChange={props.onValueChange}
        value={props.value}
      />
    </View>
  );
}

export function OptionList(props: { readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      nestedScrollEnabled
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingBottom: insets.bottom + 12,
        paddingHorizontal: 16,
        paddingTop: 16,
        gap: 16,
      }}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
    >
      {props.children}
    </ScrollView>
  );
}

export function DescriptorChoices(props: {
  readonly options: ThreadModelOptions;
  readonly descriptor: ProviderOptionDescriptor | undefined;
  readonly onSelected: () => void;
}) {
  const gt = useGT();
  const { options, descriptor } = props;
  const primary = descriptor && descriptor.id === options.promptTraits.primarySelectDescriptor?.id;
  const selected =
    primary && options.promptTraits.ultrathinkPromptControlled
      ? "ultrathink"
      : getProviderOptionCurrentValue(
          descriptor,
          options.selectedModel,
          options.reportedModelSelection,
        );
  const choices = descriptor?.type === "select" ? selectableChoices(descriptor) : [];

  return (
    <>
      {primary && options.promptTraits.ultrathinkPromptControlled ? (
        <Text className="px-4 text-sm text-foreground-muted">{gt`Reasoning controlled by prompt`}</Text>
      ) : null}
      {descriptor && choices.length > 0 ? (
        <View className="overflow-hidden rounded-2xl bg-grouped-card">
          {choices.map((choice, index) => (
            <ChoiceRow
              key={choice.id}
              label={choice.label}
              isDefault={choice.isDefault}
              description={choice.description}
              selected={choice.id === selected}
              isLast={index === choices.length - 1}
              onPress={() => {
                if (primary && options.promptTraits.ultrathinkInBodyText) {
                  Dialog.alert(
                    gt`Reasoning controlled by prompt`,
                    gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`,
                  );
                  return;
                }
                void Haptics.selectionAsync();
                options.applyOptionChange(descriptor.id, choice.id);
                props.onSelected();
              }}
            />
          ))}
        </View>
      ) : null}
    </>
  );
}

export function ThreadReasoningSheet(props: {
  readonly options: ThreadModelOptions;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const controls = resolveReasoningControls(props.options.descriptors);
  const switches = controls?.switches ?? [];
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={controls?.descriptor.label ?? gt`Options`} onClose={props.onClose} />
      <ScreenContent>
        <OptionList>
          <DescriptorChoices
            options={props.options}
            descriptor={controls?.descriptor}
            onSelected={props.onClose}
          />
          {switches.length > 0 ? (
            <View className="overflow-hidden rounded-2xl bg-grouped-card">
              {switches.map((entry, index) => (
                <SwitchRow
                  key={entry.id}
                  label={entry.label}
                  value={entry.currentValue === true}
                  isLast={index === switches.length - 1}
                  onValueChange={(value) => props.options.applyOptionChange(entry.id, value)}
                />
              ))}
            </View>
          ) : null}
        </OptionList>
      </ScreenContent>
    </View>
  );
}
