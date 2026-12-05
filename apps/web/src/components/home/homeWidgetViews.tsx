import type { HomeWidgetId } from "@supaterm/client-runtime/home-layout";
import { ActivityIcon, CircleCheckIcon, HandIcon } from "@supaterm/icons";
import type { ComponentType } from "react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import {
  FinishedCount,
  FinishedWidget,
  NeedsYouCount,
  NeedsYouWidget,
  PullRequestsCount,
  PullRequestsWidget,
  WorkingCount,
  WorkingWidget,
} from "./HomeThreadWidgets";

export interface HomeWidgetView {
  readonly Icon: ComponentType<{ className?: string }>;
  readonly Body: ComponentType;
  readonly Count: ComponentType;
}

export const HOME_WIDGET_VIEWS: Record<HomeWidgetId, HomeWidgetView> = {
  needsYou: { Icon: HandIcon, Body: NeedsYouWidget, Count: NeedsYouCount },
  working: { Icon: ActivityIcon, Body: WorkingWidget, Count: WorkingCount },
  finished: { Icon: CircleCheckIcon, Body: FinishedWidget, Count: FinishedCount },
  pullRequests: {
    Icon: PullRequestGlyph.pullRequest,
    Body: PullRequestsWidget,
    Count: PullRequestsCount,
  },
};
