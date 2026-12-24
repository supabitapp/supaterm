import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PullRequestDetailView, PullRequestRef } from "@supaterm/contracts/pullRequest";
import { MessageSquareIcon, TrashIcon, XIcon } from "@supaterm/icons";
import { useRef, useState } from "react";

import { InlineConfirmButton } from "../InlineConfirm";
import { Button } from "../ui/button";
import { OpenPopupRegistration } from "../ui/open-popups";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { PullRequestCommentForm } from "./PullRequestCommentForm";
import { PullRequestReviewForm } from "./PullRequestReviewForm";
import {
  pullRequestReviewKey,
  usePendingReviewComments,
  usePullRequestReviewStore,
} from "./pullRequestReviewStore";
import { pullRequestCompletionScope } from "./PullRequestMarkdownTextarea";
import { useGT, T, plural, select, part } from "gt-react";
import { changeRequestTermKind } from "./changeRequestTerm";

export function PullRequestComposer({
  environmentId,
  reference,
  detail,
  shownHeadSha,
  actionPending,
  onCommentAction,
  onCommented,
  onReviewSubmitted,
  openReviewRequest,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  /** The head the reader was shown, which a background refresh of `detail` can run ahead of. */
  shownHeadSha: string | undefined;
  actionPending: boolean;
  onCommentAction: (
    body: string,
    action: "close" | "reopen",
  ) => Promise<{ readonly commentPosted: boolean }>;
  onCommented: () => void;
  onReviewSubmitted: () => void;
  openReviewRequest?: number | undefined;
}) {
  const gt = useGT();
  const term = changeRequestTermKind(sourceControlClients.get(detail.provider).changeRequest);
  const [open, setOpen] = useState(false);
  const [reviewPending, setReviewPending] = useState(false);
  const [requestedMode, setRequestedMode] = useState<"comment" | "review">("comment");
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLTextAreaElement>(null);
  const pendingComments = usePendingReviewComments(reference);
  const clearComments = usePullRequestReviewStore((store) => store.clear);
  // Unsent summaries outlive the popover; select a boolean to avoid per-keystroke renders.
  const reviewKey = pullRequestReviewKey(reference);
  const summaryStarted = usePullRequestReviewStore(
    (store) => (store.summaries[reviewKey] ?? "").trim().length > 0,
  );
  const reviewStarted = pendingComments.length > 0 || summaryStarted;
  const [answeredOpenRequest, setAnsweredOpenRequest] = useState(openReviewRequest);
  if (openReviewRequest !== answeredOpenRequest) {
    setAnsweredOpenRequest(openReviewRequest);
    setRequestedMode("review");
    setOpen(true);
  }

  const canComment = detail.capabilities.comment && detail.viewerPermissions.comment;
  const verdicts = detail.capabilities.review.verdicts.filter((verdict) =>
    detail.viewerPermissions.verdicts.includes(verdict),
  );
  if (!canComment && verdicts.length === 0) return null;

  const mode = canComment ? (verdicts.length === 0 ? "comment" : requestedMode) : "review";

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setRequestedMode(reviewStarted ? "review" : "comment");
        setOpen(next);
      }}
    >
      {open ? <OpenPopupRegistration /> : null}
      <PopoverTrigger
        render={<Button size="icon" variant="glass" />}
        aria-label={
          pendingComments.length > 0
            ? gt`${plural(
                { count: pendingComments.length },
                {
                  one: part`Review ${select(
                    { term },
                    {
                      mr: "merge request",
                      cr: "change request",
                      other: "pull request",
                    },
                  )}, ${{ count: pendingComments.length }} comment pending`,
                  other: part`Review ${select(
                    { term },
                    {
                      mr: "merge request",
                      cr: "change request",
                      other: "pull request",
                    },
                  )}, ${{ count: pendingComments.length }} comments pending`,
                },
              )}`
            : reviewStarted || !canComment
              ? gt`Review ${select(
                  { term },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )}`
              : gt`Comment on ${select(
                  { term },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )}`
        }
      >
        <MessageSquareIcon className="size-4" />
        {pendingComments.length > 0 ? (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-info px-1 text-3xs font-semibold tabular-nums text-white"
          >
            {pendingComments.length}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup
        keepMounted
        side="top"
        align="end"
        sideOffset={8}
        width="lg"
        initialFocus={mode === "review" ? reviewRef : commentRef}
        aria-label={gt`${select(
          { term },
          {
            mr: "Merge request",
            cr: "Change request",
            other: "Pull request",
          },
        )} composer`}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          {canComment && verdicts.length > 0 ? (
            <ToggleGroup
              aria-label={gt`Composer mode`}
              variant="segmented"
              value={[mode]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === "comment" || value === "review") setRequestedMode(value);
              }}
            >
              <Toggle value="comment">
                <T context="noun, composer mode">Comment</T>
              </Toggle>
              <Toggle value="review">
                {pendingComments.length > 0
                  ? gt`Review (${{ count: pendingComments.length }})`
                  : gt({ context: "noun, composer mode" })`Review`}
              </Toggle>
            </ToggleGroup>
          ) : (
            <PopoverTitle>
              {mode === "review"
                ? gt`Review ${select(
                    { term },
                    {
                      mr: "merge request",
                      cr: "change request",
                      other: "pull request",
                    },
                  )}`
                : gt`Comment on ${select(
                    { term },
                    {
                      mr: "merge request",
                      cr: "change request",
                      other: "pull request",
                    },
                  )}`}
            </PopoverTitle>
          )}
          <div className="flex items-center gap-1">
            {mode === "review" && pendingComments.length > 0 ? (
              <InlineConfirmButton
                size="icon-xs"
                variant="ghost"
                disabled={reviewPending}
                icon={<TrashIcon className="size-3.5" />}
                label={gt`Discard pending line comments`}
                confirmLabel={gt`Confirm discard`}
                tooltip={gt`Discard pending line comments`}
                confirmTooltip={gt`${plural({ count: pendingComments.length }, { one: part`Click again to discard ${{ count: pendingComments.length }} pending line comment`, other: part`Click again to discard ${{ count: pendingComments.length }} pending line comments` })}`}
                onConfirm={() => clearComments(reviewKey)}
              />
            ) : null}
            <PopoverClose
              render={<Button size="icon-xs" variant="ghost" />}
              aria-label={gt`Close composer`}
            >
              <XIcon className="size-3.5" />
            </PopoverClose>
          </div>
        </div>
        {/* Keep forms mounted to preserve drafts and submit guards across dismissal. */}
        {verdicts.length > 0 ? (
          <div hidden={mode !== "review"}>
            <PullRequestReviewForm
              active={open && mode === "review"}
              environmentId={environmentId}
              reference={reference}
              headSha={shownHeadSha}
              completionScope={pullRequestCompletionScope(detail, environmentId, reference)}
              verdicts={verdicts}
              approvalAdvisory={detail.viewerPermissions.approvalAdvisory === true}
              requestChangesSummaryRequired={sourceControlClients
                .get(detail.provider)
                .reviewSummaryRequired("request-changes")}
              textareaRef={reviewRef}
              pending={reviewPending}
              onPendingChange={setReviewPending}
              onSubmitted={() => {
                setOpen(false);
                onReviewSubmitted();
              }}
              // A refusal usually means new commits, so show what the host has now.
              onRefused={onReviewSubmitted}
            />
          </div>
        ) : null}
        {canComment ? (
          <div hidden={mode !== "comment"}>
            <PullRequestCommentForm
              active={open && mode === "comment"}
              environmentId={environmentId}
              reference={reference}
              detail={detail}
              actionPending={actionPending}
              textareaRef={commentRef}
              onCommentAction={onCommentAction}
              onCommented={onCommented}
              onClose={() => setOpen(false)}
            />
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
