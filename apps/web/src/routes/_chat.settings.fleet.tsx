import { createFileRoute } from "@tanstack/react-router";
import { FleetSettings } from "../components/settings/FleetSettings";

export const Route = createFileRoute("/_chat/settings/fleet")({
  component: FleetSettings,
});
