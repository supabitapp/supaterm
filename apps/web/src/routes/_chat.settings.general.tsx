import { createFileRoute } from "@tanstack/react-router";

import { AppearanceSettingsPanel } from "../components/settings/AppearanceSettingsPanel";
import { CodexMicroSettings } from "../components/codexMicro/settings/CodexMicroSettings";
import { GeneralSettingsPanel } from "../components/settings/SettingsPanels";
import { SidePulseSettings } from "../components/sidePulse/settings/SidePulseSettings";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/general": GeneralSettingsPanel,
  "/settings/appearance": AppearanceSettingsPanel,
  "/settings/codex-micro": CodexMicroSettings,
  "/settings/sidepulse": SidePulseSettings,
};

function SettingsGeneralRoute() {
  return <SettingsSectionsPage page="/settings/general" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/general")({
  component: SettingsGeneralRoute,
});
