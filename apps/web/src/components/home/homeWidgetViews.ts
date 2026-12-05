import type { HomeWidgetId } from "@supaterm/client-runtime/home-layout";
import { ActivityIcon, CircleCheckIcon, HandIcon } from "@supaterm/icons";
import { msg } from "gt-react";
import type { ComponentType } from "react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

interface HomeWidgetView {
  readonly Icon: ComponentType<{ className?: string }>;
  readonly countTone: "default" | "attention";
  readonly emptyTitle: string;
  readonly emptyHint: string;
}

export const HOME_WIDGET_VIEWS: Record<HomeWidgetId, HomeWidgetView> = {
  needsYou: {
    Icon: HandIcon,
    countTone: "attention",
    emptyTitle: msg("Nothing needs you"),
    emptyHint: msg("A thread that asks for an approval or an answer shows here."),
  },
  working: {
    Icon: ActivityIcon,
    countTone: "default",
    emptyTitle: msg("No agents at work"),
    emptyHint: msg("Threads show here while their agent runs."),
  },
  finished: {
    Icon: CircleCheckIcon,
    countTone: "default",
    emptyTitle: msg("Nothing finished yet"),
    emptyHint: msg("Threads show here when their latest run ends, until you mark them Done."),
  },
  pullRequests: {
    Icon: PullRequestGlyph.pullRequest,
    countTone: "default",
    emptyTitle: msg("No open pull requests"),
    emptyHint: msg("Pull requests your threads open or link show here with their checks."),
  },
};
