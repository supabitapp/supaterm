import type { PullRequestContextMetadata } from "@supaterm/contracts/composerContext";
import { ArrowRightIcon } from "@supaterm/icons";
import {
  capitalizeTerm,
  sourceControlClients,
} from "@supaterm/client-runtime/source-control-clients";

import { cn } from "~/lib/utils";

import { resolvePullRequestState } from "./pullRequest/pullRequestPresentation";
import { useMessages } from "gt-react";

export function PullRequestContextDetails({ metadata }: { metadata: PullRequestContextMetadata }) {
  const messages = useMessages();
  const state = resolvePullRequestState(metadata, messages);
  // A context chip carries the change request's URL alone, so the URL names its host.
  const { singular } = (
    sourceControlClients.findByChangeRequestUrl(metadata.url) ?? sourceControlClients.get(undefined)
  ).changeRequest;
  return (
    <div className="max-w-80 space-y-1 overflow-hidden py-0.5 text-left">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <state.Icon className={cn("size-3.5 shrink-0", state.toneClassName)} />
        <span className="text-foreground">
          {capitalizeTerm(singular)} #{metadata.number}
        </span>
        <span className={state.toneClassName}>{state.label}</span>
      </div>
      <div className="wrap-break-word text-foreground">{metadata.title}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-1 text-secondary-label text-3xs">
        <code className="min-w-0 wrap-anywhere">{metadata.headBranch}</code>
        <ArrowRightIcon className="size-3 shrink-0" aria-hidden="true" />
        <code className="min-w-0 wrap-anywhere">{metadata.baseBranch}</code>
      </div>
    </div>
  );
}
