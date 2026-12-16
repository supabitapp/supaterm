import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import {
  SETTINGS_SECTION_LABELS,
  settingsTabbedSection,
  type SettingsPath,
} from "./settingsSearch";
import { useSettingsSectionPrefetch } from "./useSettingsSectionPrefetch";

export function SettingsSectionTabs({ current }: { readonly current: SettingsPath }) {
  const m = useMessages();
  const preloadSection = useSettingsSectionPrefetch();
  const section = settingsTabbedSection(current);
  if (section === null) return null;
  return (
    <nav
      aria-label={m(section.label)}
      className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-xl bg-input/40 p-0.5"
    >
      {section.tabs.map(({ to, summary }) => (
        <Link
          key={to}
          to={to}
          hash=""
          replace
          aria-current={to === current ? "page" : undefined}
          onPointerEnter={() => preloadSection(to)}
          onFocus={() => preloadSection(to)}
          className="flex min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2 text-muted-foreground outline-none transition-[color,background-color,box-shadow,scale] duration-150 ease-out hover:bg-background/55 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.99] aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-xs/10 motion-reduce:transition-none dark:hover:bg-input/32 dark:aria-[current=page]:bg-input/72 forced-colors:aria-[current=page]:outline-2 forced-colors:aria-[current=page]:outline-solid"
        >
          <span className="truncate text-sm font-medium">{m(SETTINGS_SECTION_LABELS[to])}</span>
          <span className="text-pretty text-xs text-muted-foreground">{m(summary)}</span>
        </Link>
      ))}
    </nav>
  );
}
