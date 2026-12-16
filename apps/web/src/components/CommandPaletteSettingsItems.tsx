import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages, mSource } from "gt-react";
import { SettingsIcon } from "@supaterm/icons";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import {
  settingsForThisPlatform,
  settingsPageOf,
  settingsSectionLocation,
} from "./settings/settingsSearch";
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
  if (!searching) return NO_SETTINGS_ITEMS;
  return settingsForThisPlatform(availableSettingsSearchItems).map((item) => ({
    kind: "action",
    value: `setting:${item.id}`,
    // Matches the English and the displayed language, like the settings search.
    searchTerms: [
      item.title,
      ...settingsSectionLocation(item.to),
      ...(item.searchTerms ?? []),
    ].flatMap((term) => [messages(term), mSource(term)]),
    title: messages(item.title),
    description: settingsSectionLocation(item.to)
      .map((label) => messages(label))
      .join(" › "),
    ...(item.secondary ? { secondary: true } : {}),
    icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      const page = settingsPageOf(item.to);
      await navigate({
        to: page,
        hash: item.targetId ?? item.id,
        replace: pathname === page,
        hashScrollIntoView: false,
      });
    },
  }));
}
