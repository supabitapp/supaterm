import { useMessages } from "gt-react";
import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";
import { PULL_REQUEST_ROW_NUMBER_CLASS } from "../pullRequest/PullRequestListRow";
import {
  pullRequestChecksStatePresentation,
  PullRequestStateGlyph,
} from "../pullRequest/pullRequestPresentation";
import { HOME_WIDGET_ROW_DETAIL_CLASS } from "./HomeWidgetCard";

export function HomePullRequestRowContent({
  state,
  isDraft,
  title,
  number,
  checksState,
  detail,
}: Pick<ComponentProps<typeof PullRequestStateGlyph>, "state" | "isDraft"> & {
  readonly title: string;
  readonly number: number;
  readonly checksState: Parameters<typeof pullRequestChecksStatePresentation>[0] | null | undefined;
  readonly detail?: string;
}) {
  const m = useMessages();
  const checks = checksState ? pullRequestChecksStatePresentation(checksState, m) : null;
  return (
    <>
      <PullRequestStateGlyph state={state} isDraft={isDraft} className="size-3.5" />
      <span dir="auto" className="min-w-0 flex-1 truncate">
        {title}
      </span>
      {detail ? (
        <span dir="auto" className={HOME_WIDGET_ROW_DETAIL_CLASS}>
          {detail}
        </span>
      ) : null}
      {checks ? (
        <checks.Icon
          role="img"
          aria-label={checks.label}
          className={cn("size-3.5 shrink-0", checks.toneClassName)}
        />
      ) : null}
      <span className={PULL_REQUEST_ROW_NUMBER_CLASS}>#{number}</span>
    </>
  );
}
