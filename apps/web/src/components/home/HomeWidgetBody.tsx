import type { HomeWidgetId } from "@supaterm/client-runtime/home-layout";
import type { ReactElement } from "react";

import { AssignedIssuesWidget } from "./AssignedIssuesWidget";
import { EnvironmentsWidget } from "./EnvironmentsWidget";
import { PullRequestListWidget } from "./PullRequestListWidget";
import { SpendWidget } from "./SpendWidget";
import { ThreadGroupWidget, ThreadPullRequestsWidget } from "./ThreadGroupWidgets";
import { UsageLimitsWidget } from "./UsageLimitsWidget";

export function HomeWidgetBody({ id }: { readonly id: HomeWidgetId }): ReactElement {
  switch (id) {
    case "needsYou":
    case "working":
    case "finished":
      return <ThreadGroupWidget group={id} />;
    case "pullRequests":
      return <ThreadPullRequestsWidget />;
    case "reviewRequests":
      return <PullRequestListWidget involvement="reviewing" />;
    case "myPullRequests":
      return <PullRequestListWidget involvement="authored" />;
    case "assignedIssues":
      return <AssignedIssuesWidget />;
    case "environments":
      return <EnvironmentsWidget />;
    case "usageLimits":
      return <UsageLimitsWidget />;
    case "spend":
      return <SpendWidget />;
  }
}
