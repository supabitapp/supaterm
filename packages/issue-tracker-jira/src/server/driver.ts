import * as Effect from "effect/Effect";

import * as JiraApi from "./JiraApi.ts";
import * as JiraIssueTracker from "./JiraIssueTracker.ts";

export const make = JiraIssueTracker.make.pipe(
  Effect.provideServiceEffect(JiraApi.JiraApi, JiraApi.make),
);
