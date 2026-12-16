import { createFileRoute } from "@tanstack/react-router";

import {
  BrowserSettingsPanel,
  DevicesSettingsPanel,
} from "../components/settings/IntegrationsSettings";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/browser": BrowserSettingsPanel,
  "/settings/devices": DevicesSettingsPanel,
};

function SettingsBrowserRoute() {
  return <SettingsSectionsPage page="/settings/browser" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/browser")({
  component: SettingsBrowserRoute,
});
