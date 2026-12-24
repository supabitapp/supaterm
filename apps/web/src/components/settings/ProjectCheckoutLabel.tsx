import { fileDisplayName } from "@supaterm/shared/path";

import { textDirection } from "../../textDirection";
import { Badge } from "../ui/badge";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipPath } from "../ui/tooltip";

export function ProjectCheckoutTitle({
  workspaceRoot,
  environmentLabel,
}: {
  readonly workspaceRoot: string;
  /** Set only when the project spans environments, where the folder alone is ambiguous. */
  readonly environmentLabel: string | null;
}) {
  const name = fileDisplayName(workspaceRoot);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate" dir={textDirection(name)}>
        {name}
      </span>
      {environmentLabel ? (
        <Badge size="sm" variant="outline">
          <bdi>{environmentLabel}</bdi>
        </Badge>
      ) : null}
    </span>
  );
}

export function ProjectCheckoutPath({ workspaceRoot }: { readonly workspaceRoot: string }) {
  return (
    <SharedTooltipTrigger
      render={<span className="flex min-w-0" />}
      label={<TooltipPath>{workspaceRoot}</TooltipPath>}
    >
      <MiddleTruncate dir="ltr" value={workspaceRoot} showTitle={false} />
    </SharedTooltipTrigger>
  );
}
