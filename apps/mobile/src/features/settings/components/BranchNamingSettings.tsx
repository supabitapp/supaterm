import {
  BRANCH_NAMING_CHOICES,
  branchNamingChoiceOf,
  branchNamingChoicePatch,
  type BranchNamingChoice,
  type BranchNamingMode,
  type ServerSettingsPatch,
} from "@supaterm/contracts/settings";
import { Fragment } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { ListChoiceRow as SettingsChoiceRow } from "../../../components/ui/ListChoiceRow";
import { WORD_JOINER } from "../../../lib/typography";
import { SettingsNote } from "./SettingsNote";
import { SettingsSection } from "./SettingsSection";
import { useSettingTextDrafts } from "./useSettingTextDrafts";
import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";

const MODES = {
  static: {
    label: msg("Static prefix"),
    description: msg("Add your prefix to the generated branch name."),
  },
  repository: {
    label: msg("Repository name prefix"),
    description: msg(
      "Prefix generated branches with the repository name. A fork uses its own name.",
    ),
  },
  semantic: {
    label: msg("Semantic prefix"),
    description: msg`Let the model choose ${{ examples: "feat/, fix/, refactor/" }}, or another prefix.`,
  },
  custom: {
    label: msg("Custom instructions"),
    description: msg("Generate the complete name with no added prefix or suffix."),
  },
} satisfies Record<BranchNamingChoice, { label: string; description: string | Msg }>;

export function BranchNamingSettings(props: {
  mode: BranchNamingMode | null;
  prefixFromRepository: boolean | null;
  prefix: string | null;
  instructions: string | null;
  disabled: Readonly<Record<"mode" | "prefix" | "instructions", boolean>>;
  onChange: (patch: ServerSettingsPatch) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { edit, save } = useSettingTextDrafts(
    { branchNamePrefix: props.prefix, branchNameInstructions: props.instructions },
    props.onChange,
  );
  const choice =
    props.mode === null || props.prefixFromRepository === null
      ? null
      : branchNamingChoiceOf(props.mode, props.prefixFromRepository);
  return (
    <SettingsSection
      title={gt`Worktree branch naming`}
      trailing={
        choice === null ? (
          <SettingsNote>
            <T>Mixed</T>
          </SettingsNote>
        ) : null
      }
    >
      {BRANCH_NAMING_CHOICES.map((mode, index) => (
        <Fragment key={mode}>
          <SettingsChoiceRow
            label={m(MODES[mode].label)}
            description={m(MODES[mode].description)}
            selected={choice === mode}
            separated={index > 0}
            disabled={props.disabled.mode}
            onPress={() => props.onChange(branchNamingChoicePatch(mode))}
          />
          {choice === mode && mode === "static" ? (
            <View className="gap-2 px-4 pb-3">
              <AppTextInput
                key={props.prefix}
                accessibilityLabel={gt`Branch prefix`}
                onChangeText={(text) => edit("branchNamePrefix", text)}
                defaultValue={props.prefix ?? ""}
                placeholder={props.prefix === null ? gt`Mixed` : gt`No prefix`}
                editable={!props.disabled.prefix}
                autoCapitalize="none"
                autoCorrect={false}
                className="min-h-[48px] rounded-xl px-3 py-2 text-base text-foreground"
                onEndEditing={() => save("branchNamePrefix")}
              />
              <Text
                textRole="footnote"
                className="text-foreground-muted"
                lineBreakStrategyIOS="push-out"
              >
                {gt`Use ${{ short: "supaterm" }} or ${{ slash: "supaterm/" }} for ${{ example: `supaterm/${WORD_JOINER}add-${WORD_JOINER}search` }}. Leave empty for no prefix.`}
              </Text>
            </View>
          ) : null}
          {choice === mode && mode === "custom" ? (
            <View className="gap-2 px-4 pb-3">
              <AppTextInput
                key={props.instructions}
                accessibilityLabel={gt`Branch naming instructions`}
                onChangeText={(text) => edit("branchNameInstructions", text)}
                defaultValue={props.instructions ?? ""}
                placeholder={
                  props.instructions === null
                    ? gt`Mixed. Enter instructions for all selected targets.`
                    : gt`Use ${{ prefix: "julius/" }} followed by the issue ID and a short description.`
                }
                editable={!props.disabled.instructions}
                multiline
                textAlignVertical="top"
                autoCapitalize="sentences"
                className="min-h-24 rounded-xl px-3 py-2 text-base text-foreground"
                onEndEditing={() => save("branchNameInstructions")}
              />
              <Text textRole="footnote" className="text-foreground-muted">
                <T>Append instructions to the naming prompt.</T>
              </Text>
            </View>
          ) : null}
        </Fragment>
      ))}
    </SettingsSection>
  );
}
