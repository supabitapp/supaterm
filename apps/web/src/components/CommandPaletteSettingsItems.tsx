import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages, mSource } from "gt-react";
import { SettingsIcon } from "@supaterm/icons";
import { composerRequiresModifier } from "@supaterm/client-runtime/composer-shortcut-context";
import { useAtomValue } from "@effect/atom-react";

import { useClientSettings } from "../hooks/useSettings";
import { shortcutContextForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import { settingsForThisPlatform, SETTINGS_SECTION_LABELS } from "./settings/settingsSearch";
import { settingsSearchNavigation } from "./settings/settingsScopeNavigation";
import { useAvailableSettingsSearchItems } from "./settings/useAvailableSettingsSearchItems";

const NO_SETTINGS_ITEMS: ReadonlyArray<CommandPaletteActionItem> = [];

/**
 * Every setting as a palette row, so settings get the palette's word starts and typo
 * tolerance. Its own hook so the compiler keeps the rows across keystrokes. Only a search
 * lists settings, so opening the palette does not translate them.
 */
export function useCommandPaletteSettingsItems(
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const messages = useMessages();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const availableSettingsSearchItems = useAvailableSettingsSearchItems();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const requiresModifier = useClientSettings((settings) =>
    composerRequiresModifier(settings.sendShortcut, ""),
  );
  if (!searching) return NO_SETTINGS_ITEMS;
  return settingsForThisPlatform(availableSettingsSearchItems).map((item) => ({
    kind: "action",
    value: `setting:${item.id}`,
    // Matches the English and the displayed language, like the settings search.
    searchTerms: [
      item.title,
      SETTINGS_SECTION_LABELS[item.to],
      ...(item.searchTerms ?? []),
    ].flatMap((term) => [messages(term), mSource(term)]),
    title: messages(item.title),
    description: messages(SETTINGS_SECTION_LABELS[item.to]),
    ...(item.secondary ? { secondary: true } : {}),
    ...(item.keybindingCommand
      ? {
          shortcutCommand: item.keybindingCommand,
          shortcutContext: shortcutContextForCommand(keybindings, item.keybindingCommand, {
            context: { composerRequiresModifier: requiresModifier },
          }),
        }
      : {}),
    icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({
        ...settingsSearchNavigation(item),
        replace: pathname === item.to,
      });
    },
  }));
}
