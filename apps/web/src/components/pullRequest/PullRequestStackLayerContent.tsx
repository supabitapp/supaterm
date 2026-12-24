import type { PullRequestStack } from "@supaterm/contracts/pullRequest";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { resolvePullRequestState } from "./pullRequestPresentation";
import { useMessages } from "gt-react";

export function PullRequestStackLayerContent({
  layer,
}: {
  layer: PullRequestStack["layers"][number];
}) {
  const messages = useMessages();
  const state = resolvePullRequestState(
    {
      state: layer.state,
      isDraft: layer.isDraft ?? false,
    },
    messages,
  );
  return (
    <>
      <state.Icon aria-hidden className={cn("size-4 shrink-0", state.toneClassName)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate" dir={layer.title ? textDirection(layer.title) : undefined}>
          {layer.title || layer.headBranch}
        </span>
        <span dir="ltr" className="block truncate text-xs font-normal text-muted-foreground">
          #{layer.number} · {layer.headBranch} · {state.label}
        </span>
      </span>
    </>
  );
}
