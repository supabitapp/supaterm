import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import {
  GADGET_SETTINGS_PATHS,
  isSettingsSectionAvailable,
  SETTINGS_SECTION_LABELS,
} from "./settingsSearch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

const GADGET_DESCRIPTIONS = {
  "/settings/codex-micro": msg("Run your agents from a Work Louder macro keyboard."),
  "/settings/sidepulse": msg("Show what your agents are doing on SidePulse Pro."),
} satisfies Record<(typeof GADGET_SETTINGS_PATHS)[number], string>;

export function GadgetsSettings() {
  const gt = useGT();
  const messages = useMessages();
  return (
    <SettingsPageContainer>
      <SettingsSection id="gadgets" title={gt`Gadgets`}>
        {GADGET_SETTINGS_PATHS.filter(isSettingsSectionAvailable).map((to) => {
          const gadget = messages(SETTINGS_SECTION_LABELS[to]);
          return (
            <SettingsRow
              key={to}
              title={gadget}
              description={messages(GADGET_DESCRIPTIONS[to])}
              control={
                <Button
                  render={<Link to={to} />}
                  size="sm"
                  variant="outline"
                  aria-label={gt`Configure ${{ gadget }}`}
                >
                  <T>Configure</T>
                </Button>
              }
            />
          );
        })}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
