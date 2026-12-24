import type { ServerSettingsPatch } from "@supaterm/contracts/settings";

import { View } from "react-native";

import { AppTextInput } from "../../../components/ui/AppText";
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
      <View className="px-4 py-3">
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
            "min-h-24 rounded-xl px-3 py-2 text-base text-foreground",
            props.disabled && "text-foreground-muted",
          )}
          onEndEditing={() => save("threadTitleInstructions")}
        />
      </View>
    </SettingsSection>
  );
}
