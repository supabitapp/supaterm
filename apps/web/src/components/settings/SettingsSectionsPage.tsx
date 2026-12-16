import type { ComponentType } from "react";
import { useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import {
  SettingsHeadingLevelContext,
  SettingsPageContainer,
  SettingsSearchTarget,
} from "./settingsLayout";
import {
  isSettingsSectionAvailable,
  SETTINGS_PAGES,
  SETTINGS_SECTION_LABELS,
  settingsSectionAnchor,
  type SettingsPath,
} from "./settingsSearch";

export function SettingsSectionsPage({
  page,
  panels,
}: {
  page: SettingsPath;
  panels: Partial<Record<SettingsPath, ComponentType>>;
}) {
  const m = useMessages();
  const sections = (
    SETTINGS_PAGES.find((candidate) => candidate.path === page)?.sections ?? []
  ).filter(isSettingsSectionAvailable);

  return (
    <SettingsPageContainer>
      {sections.map((section, index) => {
        const Panel = panels[section];
        if (!Panel) return null;
        return (
          <SettingsSearchTarget
            key={section}
            id={settingsSectionAnchor(section)}
            className={cn("flex flex-col gap-6", index > 0 && "mt-4 border-t pt-8")}
          >
            {index === 0 ? (
              <Panel />
            ) : (
              <>
                <h2 data-settings-scroll-target className="text-lg font-semibold text-foreground">
                  {m(SETTINGS_SECTION_LABELS[section])}
                </h2>
                <SettingsHeadingLevelContext value="h3">
                  <Panel />
                </SettingsHeadingLevelContext>
              </>
            )}
          </SettingsSearchTarget>
        );
      })}
    </SettingsPageContainer>
  );
}
