import type { PullRequestReplyAvailability } from "./pullRequestDetail.logic";
import { T, useGT, plural, part } from "gt-react";

export function PullRequestMoreReplies({
  moreReplies,
  hasMoreReplies,
  url,
}: PullRequestReplyAvailability) {
  const gt = useGT();
  if (!hasMoreReplies) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-2 py-1 text-xs text-muted-foreground">
      <span>
        {moreReplies > 0
          ? gt`${plural(
              { count: moreReplies },
              {
                one: part`${{ formatted: moreReplies.toLocaleString() }} more reply`,
                other: part`${{ formatted: moreReplies.toLocaleString() }} more replies`,
              },
            )}`
          : gt`More replies`}
      </span>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-foreground hover:underline"
        >
          <T>View on host</T>
        </a>
      ) : null}
    </div>
  );
}
