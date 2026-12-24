import type { PullRequestInvolvement, PullRequestListState } from "@supaterm/contracts/pullRequest";
import {
  ClockIcon,
  ExpandIcon,
  EyeIcon,
  LayersIcon,
  ListChecksIcon,
  PenLineIcon,
  ShrinkIcon,
  SortAscendingIcon,
  SortDescendingIcon,
  UserLockIcon,
} from "@supaterm/icons";

import type { PullRequestFilterOption } from "./PullRequestListFilters";
import type { PullRequestListSort } from "./pullRequestListPreferences";
import { PullRequestGlyph } from "./pullRequestIcons";
import { msg, type Msg } from "gt-react";
import type { MessageResolver, Unresolved } from "~/i18n/messages";

export const INVOLVEMENT_TABS = [
  { value: "all", label: msg({ context: "pull request filter" })`All`, Icon: LayersIcon },
  {
    value: "reviewing",
    label: msg({ context: "pull request filter" })`Reviewing`,
    Icon: EyeIcon,
  },
  {
    value: "authored",
    label: msg({ context: "pull request filter" })`Authored`,
    Icon: PenLineIcon,
  },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<PullRequestInvolvement>>>;

export const STATE_TABS = [
  { value: "all", label: msg({ context: "pull request filter" })`All`, Icon: LayersIcon },
  {
    value: "open",
    label: msg({ context: "pull request state" })`Open`,
    Icon: PullRequestGlyph.pullRequest,
  },
  {
    value: "closed",
    label: msg({ context: "pull request state" })`Closed`,
    Icon: PullRequestGlyph.closed,
  },
  {
    value: "merged",
    label: msg({ context: "pull request state" })`Merged`,
    Icon: PullRequestGlyph.merged,
  },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<PullRequestListState>>>;

export const SORT_OPTIONS = [
  { value: "ready", label: msg("Merge readiness"), Icon: ListChecksIcon },
  { value: "blocked", label: msg("Blocked on me"), Icon: UserLockIcon },
  { value: "updated", label: msg("Recently updated"), Icon: ClockIcon },
  { value: "newest", label: msg("Newest shown"), Icon: SortDescendingIcon },
  { value: "oldest", label: msg("Oldest shown"), Icon: SortAscendingIcon },
  { value: "largest", label: msg("Largest shown"), Icon: ExpandIcon },
  { value: "smallest", label: msg("Smallest shown"), Icon: ShrinkIcon },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<PullRequestListSort>>>;

/** Static option tables hold `msg()` labels; components resolve them with `useMessages()`. */
export function resolveFilterOptions<Option extends { readonly label: string | Msg }>(
  options: ReadonlyArray<Option>,
  resolve: MessageResolver,
): (Omit<Option, "label"> & { readonly label: string })[] {
  return options.map((option) => ({ ...option, label: resolve(option.label) }));
}
