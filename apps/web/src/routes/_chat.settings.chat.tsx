import { createFileRoute } from "@tanstack/react-router";

import { ChatSettingsPanel, DiffsSettingsPanel } from "../components/settings/SettingsPanels";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = { "/settings/chat": ChatSettingsPanel, "/settings/diffs": DiffsSettingsPanel };

function SettingsChatRoute() {
  return <SettingsSectionsPage page="/settings/chat" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/chat")({
  component: SettingsChatRoute,
});
