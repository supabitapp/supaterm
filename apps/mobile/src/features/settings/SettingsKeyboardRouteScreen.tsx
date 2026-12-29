import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment } from "react";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DEFAULT_COMPOSER_ENTER_BEHAVIOR,
  type ComposerEnterBehavior,
} from "../../lib/composerEnterBehavior";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import type { HardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { useGT, msg, useMessages, type Msg } from "gt-react-native";

const SEND_MODIFIER = Platform.OS === "android" ? "Ctrl" : "Command";

const ENTER_BEHAVIOR_OPTIONS: ReadonlyArray<{
  readonly behavior: ComposerEnterBehavior;
  readonly label: string;
  readonly description: string | Msg;
}> = [
  {
    behavior: "send",
    label: msg("Send message"),
    description: msg`${{ returnKey: "Return" }} sends the message. ${{ shiftReturn: "Shift-Return" }} inserts a new line.`,
  },
  {
    behavior: "newline",
    label: msg("Insert new line"),
    description: msg`${{ returnKey: "Return" }} inserts a new line. ${{ sendKeys: `${SEND_MODIFIER}-Return` }} sends the message.`,
  },
];

const KEYBOARD_SHORTCUTS: ReadonlyArray<{
  command: HardwareKeyboardCommand;
  label: string | Msg;
  keys: string;
}> =
  Platform.OS === "ios"
    ? [
        { command: "threadPicker", label: msg("Search threads"), keys: "⌘P" },
        { command: "toggleThreadPin", label: msg("Pin or unpin thread"), keys: "⌥⌘P" },
        { command: "newTask", label: msg("New thread"), keys: "⌘N" },
        ...(Platform.isPad
          ? ([
              { command: "commandPalette", label: msg("Command palette"), keys: "⌘K" },
              { command: "thread.jump.1", label: msg("Go to thread"), keys: "⌘1–9" },
              { command: "toggleSidebar", label: msg("Toggle sidebar"), keys: "⌘\\" },
            ] as const)
          : []),
        { command: "focusSearch", label: msg("Search"), keys: Platform.isPad ? "⌘F" : "⌘F, ⌘K" },
        { command: "back", label: msg("Back"), keys: "⌘[" },
        { command: "files", label: msg("Open files"), keys: "⇧⌘P, ⇧⌘F" },
        { command: "terminal", label: msg("Open terminal"), keys: "⇧⌘T" },
        { command: "review", label: msg("Review changes"), keys: "⇧⌘R" },
        { command: "forkThread", label: msg("Fork thread"), keys: "⌥⌘F" },
        { command: "copyThreadReference", label: msg("Copy PR link or thread"), keys: "⇧⌘C" },
        { command: "cycleHost", label: msg("Next machine"), keys: "⇧⌘H" },
      ]
    : [
        { command: "commandPalette", label: msg("Command palette"), keys: "Ctrl+K" },
        { command: "threadPicker", label: msg("Search threads"), keys: "Ctrl+P" },
        { command: "toggleThreadPin", label: msg("Pin or unpin thread"), keys: "Ctrl+Alt+P" },
        { command: "files", label: msg("Open files"), keys: "Ctrl+Shift+P" },
        { command: "forkThread", label: msg("Fork thread"), keys: "Ctrl+Alt+F" },
        {
          command: "copyThreadReference",
          label: msg("Copy PR link or thread"),
          keys: "Ctrl+Shift+C",
        },
        { command: "cycleHost", label: msg("Next machine"), keys: "Ctrl+Shift+H" },
      ];

export function SettingsKeyboardRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.composerEnterBehavior ?? DEFAULT_COMPOSER_ENTER_BEHAVIOR)
    : null;

  return (
    <SettingsScreen title={gt`Keyboard`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={gt`Return key`}
          footer={gt`Applies to the composer when a hardware keyboard is connected.`}
        >
          {ENTER_BEHAVIOR_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.behavior}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedBehavior === option.behavior}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences({ composerEnterBehavior: option.behavior });
              }}
            />
          ))}
        </SettingsSection>
        <SettingsSection title={gt`Keyboard shortcuts`}>
          {KEYBOARD_SHORTCUTS.map(({ command, label, keys }, index) => (
            <Fragment key={command}>
              {index > 0 ? <ListRowSeparator /> : null}
              <ListRowLayout label={m(label)} detail={keys} />
            </Fragment>
          ))}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
