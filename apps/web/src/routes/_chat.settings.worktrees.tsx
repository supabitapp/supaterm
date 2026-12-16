import { createFileRoute } from "@tanstack/react-router";

// Shown on /settings/source-control; the settings route redirects old links.
export const Route = createFileRoute("/_chat/settings/worktrees")({});
