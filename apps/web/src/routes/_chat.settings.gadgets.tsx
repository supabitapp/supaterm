import { createFileRoute, redirect } from "@tanstack/react-router";

import { GadgetsSettings } from "../components/settings/GadgetsSettings";
import { isSettingsSectionAvailable } from "../components/settings/settingsSearch";

export const Route = createFileRoute("/_chat/settings/gadgets")({
  beforeLoad: () => {
    if (!isSettingsSectionAvailable("/settings/gadgets")) {
      throw redirect({ to: "/settings/general", replace: true });
    }
  },
  component: GadgetsSettings,
});
