import type { ServerSettingsPatch } from "@supaterm/contracts";

import { AppTextInput, PLAIN_INPUT_CLASS_NAME } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { SettingsSection } from "./SettingsSection";
import { useSettingTextDrafts } from "./useSettingTextDrafts";
import { useGT } from "gt-react-native";

export function ThreadTitleInstructionsSettings(props: {
  instructions: string | null;
  disabled: boolean;
  onChange: (patch: ServerSettingsPatch) => void;
}) {
  const gt = useGT();
  const { edit, save } = useSettingTextDrafts(
    { threadTitleInstructions: props.instructions },
    props.onChange,
  );
  return (
    <SettingsSection
      title={gt`Thread titles`}
      footer={gt`Appended to the prompt for new and regenerated thread titles.`}
    >
      <AppTextInput
        key={props.instructions}
        accessibilityLabel={gt`Thread title instructions`}
        onChangeText={(text) => edit("threadTitleInstructions", text)}
        defaultValue={props.instructions ?? ""}
        placeholder={
          props.instructions === null
            ? gt`Mixed. Enter instructions for all selected targets.`
            : gt`Keep titles to a few words. Lead with the main subject.`
        }
        editable={!props.disabled}
        multiline
        textAlignVertical="top"
        autoCapitalize="sentences"
        className={cn(
          PLAIN_INPUT_CLASS_NAME,
          "min-h-24 px-4 py-3",
          props.disabled && "text-foreground-muted",
        )}
        onEndEditing={() => save("threadTitleInstructions")}
      />
    </SettingsSection>
  );
}
