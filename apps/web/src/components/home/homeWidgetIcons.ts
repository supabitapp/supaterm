import type { HomeWidgetId } from "@supaterm/client-runtime/home-layout";
import {
  ActivityIcon,
  CircleCheckIcon,
  DollarSignIcon,
  EyeIcon,
  GaugeIcon,
  HandIcon,
  ServerIcon,
  UserIcon,
} from "@supaterm/icons";
import type { ComponentType } from "react";

import { IssueGlyph } from "../issue/issuePresentation";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

export const HOME_WIDGET_ICONS: Record<HomeWidgetId, ComponentType<{ className?: string }>> = {
  needsYou: HandIcon,
  working: ActivityIcon,
  finished: CircleCheckIcon,
  pullRequests: PullRequestGlyph.pullRequest,
  reviewRequests: EyeIcon,
  myPullRequests: UserIcon,
  assignedIssues: IssueGlyph.issue,
  environments: ServerIcon,
  usageLimits: GaugeIcon,
  spend: DollarSignIcon,
};
