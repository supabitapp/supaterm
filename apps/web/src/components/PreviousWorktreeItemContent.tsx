import { HistoryIcon } from "@supaterm/icons";

import { MiddleTruncate } from "./ui/middle-truncate";
import { T } from "gt-react";

export function PreviousWorktreeItemContent({ branch }: { branch: string | null }) {
  return (
    <span className="flex min-w-0 items-start gap-2">
      <HistoryIcon className="mt-0.5 size-4" />
      <span className="flex min-w-0 flex-col">
        <span>
          <T>Previous worktree</T>
        </span>
        {branch ? (
          <span className="min-w-0 text-xs text-muted-foreground">
            <MiddleTruncate dir="ltr" value={branch} />
          </span>
        ) : null}
      </span>
    </span>
  );
}
