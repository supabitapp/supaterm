import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectId,
} from "@supaterm/contracts";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useRef, useState } from "react";

import {
  readCachedPullRequestResolution,
  usePreparePullRequestThreadAction,
  usePullRequestResolutionState,
} from "~/state/sourceControlActions";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { parsePullRequestReference } from "@supaterm/client-runtime/pull-request-link-input";
import { getSourceControlPresentation } from "~/sourceControlPresentation";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { vcsEnvironment } from "~/state/vcs";
import { PullRequestRowBranches } from "./pullRequest/PullRequestListRow";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Spinner } from "./ui/spinner";
import { isImeComposing } from "~/lib/imeComposition";
import { useGT, select, part } from "gt-react";
import { changeRequestTermKind } from "./pullRequest/changeRequestTerm";
import { usePullRequestHandoffs } from "./pullRequest/usePullRequestActions";

interface PullRequestThreadDialogProps {
  open: boolean;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  cwd: string | null;
  initialReference: string | null;
  onOpenChange: (open: boolean) => void;
}

function pullRequestStatusTone(state: string | undefined): string {
  switch (state) {
    case "merged":
      return "text-violet-600 dark:text-violet-300/90";
    case "closed":
      return "text-zinc-500 dark:text-zinc-400/80";
    case "open":
      return "text-emerald-600 dark:text-emerald-300/90";
    default:
      return "text-muted-foreground";
  }
}

export function PullRequestThreadDialog({
  open,
  environmentId,
  projectId,
  cwd,
  initialReference,
  onOpenChange,
}: PullRequestThreadDialogProps) {
  const gt = useGT();
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const [reference, setReference] = useState(initialReference ?? "");
  const [referenceDirty, setReferenceDirty] = useState(false);
  const [debouncedReference, referenceDebouncer] = useDebouncedValue(
    reference,
    { wait: 450 },
    (debouncerState) => ({ isPending: debouncerState.isPending }),
  );
  const { data: gitStatus } = useEnvironmentQuery(
    cwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: { cwd },
        }),
  );
  const sourceControlPresentation = getSourceControlPresentation(gitStatus?.sourceControlProvider);
  const terminology = sourceControlPresentation.terminology;
  const term = changeRequestTermKind(terminology);
  const SourceControlIcon = sourceControlPresentation.Icon;

  const parsedReference = parsePullRequestReference(reference);
  const parsedDebouncedReference = parsePullRequestReference(debouncedReference);
  const pullRequestResolution = usePullRequestResolutionState({
    environmentId,
    cwd,
    reference: open ? parsedDebouncedReference : null,
  });
  const cachedPullRequest =
    readCachedPullRequestResolution({
      environmentId,
      cwd,
      reference: parsedReference,
    })?.pullRequest ?? null;
  const preparePullRequestThreadAction = usePreparePullRequestThreadAction({ environmentId, cwd });
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { startHandoff } = usePullRequestHandoffs({
    environmentId,
    detail:
      projectId === null || cwd === null || parsedReference === null
        ? null
        : {
            projectId,
            workspaceRoot: cwd,
            url: parsedReference,
            sourceControlKind: gitStatus?.sourceControlProvider?.kind,
          },
  });

  const liveResolvedPullRequest =
    parsedReference !== null && parsedReference === parsedDebouncedReference
      ? (pullRequestResolution.data?.pullRequest ?? null)
      : null;
  const resolvedPullRequest = liveResolvedPullRequest ?? cachedPullRequest;
  const isResolving =
    open &&
    parsedReference !== null &&
    resolvedPullRequest === null &&
    (referenceDebouncer.state.isPending ||
      parsedReference !== parsedDebouncedReference ||
      pullRequestResolution.isPending ||
      pullRequestResolution.isFetching);
  const statusTone = pullRequestStatusTone(resolvedPullRequest?.state);
  const canCheckout = (mode: "local" | "worktree") =>
    preparePullRequestThreadAction.isAllowed &&
    (mode === "local" || canOperateThread) &&
    projectId !== null &&
    cwd !== null;

  const handleConfirm = (mode: "local" | "worktree") => {
    if (!canCheckout(mode)) return;
    if (!parsedReference) {
      setReferenceDirty(true);
      return;
    }
    void startHandoff(`checkout-${mode}`, null, mode);
    onOpenChange(false);
  };

  const validationMessage = !referenceDirty
    ? null
    : reference.trim().length === 0
      ? gt`Paste a ${{ singular: terminology.singular }} URL, checkout command, or enter 123 / #123.`
      : parsedReference === null
        ? gt`Use a ${{ singular: terminology.singular }} URL, checkout command, 123, or #123.`
        : null;
  const errorMessage =
    validationMessage ??
    (!isResolving && resolvedPullRequest === null ? pullRequestResolution.error : null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        className="max-w-xl"
        initialFocus={() => {
          referenceInputRef.current?.focus();
          referenceInputRef.current?.select();
          return false;
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center">
            <SourceControlIcon className="me-2 size-4" />
            {gt`Checkout ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )}`}
          </DialogTitle>
          <DialogDescription>
            {gt`Resolve a ${{ provider: sourceControlPresentation.providerName }} ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )}, then create the draft thread in the main repo or in a dedicated worktree.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="grid gap-1.5">
            <span className="text-xs font-medium text-foreground capitalize">
              {gt({ context: "field label, capitalized by CSS" })`${select(
                { term },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )}`}
            </span>
            <Input
              ref={referenceInputRef}
              placeholder={gt`${select({ term }, { mr: "MR", cr: "change request", other: "PR" })} URL, checkout command, or #42`}
              value={reference}
              onChange={(event) => {
                setReferenceDirty(true);
                setReference(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") {
                  return;
                }
                if (isImeComposing(event)) {
                  return;
                }
                event.preventDefault();
                handleConfirm("worktree");
              }}
            />
          </label>

          {resolvedPullRequest ? (
            <div className="rounded-xl border border-border/70 bg-muted/24 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p
                    dir={textDirection(resolvedPullRequest.title)}
                    className="line-clamp-2 font-medium text-sm wrap-anywhere"
                  >
                    {resolvedPullRequest.title}
                  </p>
                  <p className="flex min-w-0 gap-1 text-muted-foreground text-xs">
                    <span className="shrink-0">#{resolvedPullRequest.number} ·</span>
                    <PullRequestRowBranches
                      head={resolvedPullRequest.headBranch}
                      base={resolvedPullRequest.baseBranch}
                    />
                  </p>
                </div>
                <span className={cn("shrink-0 text-xs capitalize", statusTone)}>
                  {gt({ context: "pull request state, capitalized by CSS" })`${select(
                    { state: resolvedPullRequest.state },
                    {
                      open: "open",
                      closed: "closed",
                      merged: "merged",
                      other: part`${{ state: resolvedPullRequest.state }}`,
                    },
                  )}`}
                </span>
              </div>
            </div>
          ) : null}

          {isResolving ? (
            <div className="flex items-center gap-2 text-muted-foreground text-xs">
              <Spinner size="sm" />
              {gt`Resolving ${select(
                { term },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )}...`}
            </div>
          ) : null}

          {errorMessage ? <p className="text-destructive text-xs">{errorMessage}</p> : null}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {gt`Cancel`}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => handleConfirm("local")}
            disabled={!canCheckout("local")}
          >
            {gt({ context: "checkout in the main repo" })`Local`}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => handleConfirm("worktree")}
            disabled={!canCheckout("worktree")}
          >
            {gt({ context: "checkout in a new git worktree" })`Worktree`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
