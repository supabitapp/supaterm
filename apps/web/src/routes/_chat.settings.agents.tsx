import { createFileRoute } from "@tanstack/react-router";

import {
  BrowserSettingsPanel,
  DevicesSettingsPanel,
} from "../components/settings/IntegrationsSettings";
import { ThreadsSettingsPanel } from "../components/settings/SettingsPanels";
import { SkillsSettingsPanel } from "../components/settings/SkillsSettings";
import { VoiceSettingsPanel } from "../components/settings/VoiceSettingsPanel";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/threads": ThreadsSettingsPanel,
  "/settings/skills": SkillsSettingsPanel,
  "/settings/voice": VoiceSettingsPanel,
  "/settings/browser": BrowserSettingsPanel,
  "/settings/devices": DevicesSettingsPanel,
};

function SettingsAgentsRoute() {
  return <SettingsSectionsPage page="/settings/agents" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/agents")({
  component: SettingsAgentsRoute,
});
