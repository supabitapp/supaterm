import { createFileRoute } from "@tanstack/react-router";

import { ThreadsSettingsPanel } from "../components/settings/SettingsPanels";
import { SkillsSettingsPanel } from "../components/settings/SkillsSettings";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/threads": ThreadsSettingsPanel,
  "/settings/skills": SkillsSettingsPanel,
};

function SettingsThreadsRoute() {
  return <SettingsSectionsPage page="/settings/threads" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/threads")({
  component: SettingsThreadsRoute,
});
