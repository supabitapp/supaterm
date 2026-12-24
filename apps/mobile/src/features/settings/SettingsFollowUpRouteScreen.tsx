import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEFAULT_FOLLOW_UP_BEHAVIOR, type FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  mobilePreferencesAtom,
  resizeImageAttachmentsFromPreferences,
  saveMobilePreferences,
  showSkillsInSlashMenuAtom,
} from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";

const FOLLOW_UP_OPTIONS: ReadonlyArray<{
  readonly behavior: FollowUpBehavior;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    behavior: "queue",
    label: msg({ context: "verb, follow-up behavior" })`Queue`,
    description: msg("Your message waits and runs after the current turn finishes."),
  },
  {
    behavior: "steer",
    label: msg({ context: "verb, follow-up behavior" })`Steer`,
    description: msg("Your message reaches the agent right away, changing what it is working on."),
  },
];

export function SettingsFollowUpRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
    : null;
  const streamingHapticsEnabled = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.streamingHapticsEnabled === true
    : false;
  const openThreadsAtLastUserMessage = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.openThreadsAtLastUserMessage === true
    : false;
  const resizeImageAttachments = AsyncResult.isSuccess(preferencesResult)
    ? resizeImageAttachmentsFromPreferences(preferencesResult.value)
    : true;
  const showSkillsInSlashMenu = useAtomValue(showSkillsInSlashMenuAtom);

  const content = (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-6 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className="gap-2">
        <SettingsSection title={gt`While the agent is running`}>
          {FOLLOW_UP_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.behavior}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedBehavior === option.behavior}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences({ followUpBehavior: option.behavior });
              }}
            />
          ))}
        </SettingsSection>
        <SettingsNote>
          <T>
            Long-press the send button to use the other option for a single message. With a hardware
            keyboard, hold <Var>{Platform.OS === "android" ? "Ctrl" : "Command"}</Var> while
            sending.
          </T>
        </SettingsNote>
      </View>
      <SettingsSection>
        <SettingsSwitchRow
          label={gt`Open threads at your last message`}
          subtitle={gt`Show your last message at the top with the reply below it, instead of jumping to the end.`}
          value={openThreadsAtLastUserMessage}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ openThreadsAtLastUserMessage: value });
          }}
        />
        <ListRowSeparator />
        <SettingsSwitchRow
          label={gt`Resize image attachments`}
          subtitle={gt`Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB. Some providers reject oversized images in long threads. Saved on this device.`}
          value={resizeImageAttachments}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ resizeImageAttachments: value });
          }}
        />
        <ListRowSeparator />
        <SettingsSwitchRow
          label={gt`Streaming haptics`}
          subtitle={gt`Vibrate while replies stream in.`}
          value={streamingHapticsEnabled}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ streamingHapticsEnabled: value });
          }}
        />
        <ListRowSeparator />
        <SettingsSwitchRow
          label={gt`Show skills in slash menu`}
          subtitle={gt`Show skills when you type /. Skills always appear when you type $.`}
          value={showSkillsInSlashMenu}
          onValueChange={(value) => {
            void savePreferences({ showSkillsInSlashMenu: value });
          }}
        />
      </SettingsSection>
    </ScrollView>
  );

  return <SettingsScreen title={gt`Chat`}>{content}</SettingsScreen>;
}
