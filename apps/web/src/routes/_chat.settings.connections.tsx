import { createFileRoute } from "@tanstack/react-router";

import { ConnectionsSettings } from "../components/settings/ConnectionsSettings";
import { SettingsSectionsPage } from "../components/settings/SettingsSectionsPage";

function EnvironmentsPanel() {
  return <ConnectionsSettings view="environments" />;
}

function AccessPanel() {
  return <ConnectionsSettings view="access" />;
}

const PANELS = { "/settings/connections": EnvironmentsPanel, "/settings/access": AccessPanel };

function SettingsConnectionsRoute() {
  return <SettingsSectionsPage page="/settings/connections" panels={PANELS} />;
}

export const Route = createFileRoute("/_chat/settings/connections")({
  component: SettingsConnectionsRoute,
});
