import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentsSettings } from "../components/settings/EnvironmentsSettings";

export const Route = createFileRoute("/_chat/settings/connections")({
  component: EnvironmentsSettings,
});
