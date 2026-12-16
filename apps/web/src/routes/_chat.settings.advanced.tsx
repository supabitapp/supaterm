import { createFileRoute } from "@tanstack/react-router";

import { LabsSettingsPanel } from "../components/settings/LabsSettingsPanel";
import {
  AboutSettingsPanel,
  MaintenanceSettingsPanel,
} from "../components/settings/SettingsPanels";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/maintenance": MaintenanceSettingsPanel,
  "/settings/labs": LabsSettingsPanel,
  "/settings/about": AboutSettingsPanel,
};

function SettingsAdvancedRoute() {
  return <SettingsSectionsPage page="/settings/advanced" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/advanced")({
  component: SettingsAdvancedRoute,
});
