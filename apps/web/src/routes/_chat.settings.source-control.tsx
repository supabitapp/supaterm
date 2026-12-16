import { createFileRoute } from "@tanstack/react-router";

import { SourceControlSettingsPanel } from "../components/settings/SourceControlSettings";
import { WorktreesSettingsPanel } from "../components/settings/WorktreesSettings";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

const PANELS = {
  "/settings/source-control": SourceControlSettingsPanel,
  "/settings/worktrees": WorktreesSettingsPanel,
};

function SettingsSourceControlRoute() {
  return <SettingsSectionsPage page="/settings/source-control" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/source-control")({
  component: SettingsSourceControlRoute,
});
