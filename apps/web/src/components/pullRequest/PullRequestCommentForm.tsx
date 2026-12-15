import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { useAtomCommand } from "~/state/use-atom-command";
import type { EnvironmentId, PullRequestDetailView, PullRequestRef } from "@supaterm/contracts";
import { SendIcon } from "@supaterm/icons";
import { useEffect, useState, type RefObject } from "react";

import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { pullRequestEnvironment } from "~/state/pullRequests";

import { InlineConfirmIcon, InlineConfirmLabel } from "../InlineConfirm";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { PullRequestGlyph } from "./pullRequestIcons";
import { trimCommentBody } from "./pullRequestDetail.logic";
import {
  PullRequestMarkdownTextarea,
  pullRequestCompletionScope,
} from "./PullRequestMarkdownTextarea";
import { isImeComposing } from "~/lib/imeComposition";
import { msg, useGT, select, getMessages } from "gt-react";
import { pullRequestReviewKey, usePullRequestReviewStore } from "./pullRequestReviewStore";
import { changeRequestTermKind } from "./changeRequestTerm";

export function PullRequestCommentForm({
  environmentId,
  active,
  reference,
  detail,
  actionPending,
  textareaRef,
  onCommentAction,
  onCommented,
  onClose,
}: {
  environmentId: EnvironmentId;
  /** False while the form stays mounted but hidden; dictation is cancelled then. */
  active: boolean;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  actionPending: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onCommentAction: (
    body: string,
    action: "close" | "reopen",
  ) => Promise<{ readonly commentPosted: boolean }>;
  onCommented: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const reviewKey = pullRequestReviewKey(reference);
  // Kept outside the form, which unmounts when the user leaves the pull request.
  const body = usePullRequestReviewStore((store) => store.commentBodies[reviewKey] ?? "");
  const setCommentBody = usePullRequestReviewStore((store) => store.setCommentBody);
  const clearCommentBody = usePullRequestReviewStore((store) => store.clearCommentBody);
  const setBody = (next: string) => setCommentBody(reviewKey, next);
  const [submitting, setSubmitting] = useState<"comment" | "close" | "reopen" | null>(null);
  const locked = submitting !== null || actionPending;
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: reference.projectId,
    ownerKey: JSON.stringify(["pr-comment", environmentId, reference]),
    text: body,
    textareaRef,
    onTextChange: setBody,
    disabled: !active || locked,
  });
  const { cancel } = speech;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- discards a recording when the hidden form can no longer be submitted
  useEffect(() => {
    if (!active) cancel();
  }, [active, cancel]);
  const postComment = useAtomCommand(pullRequestEnvironment.comment, {
    reportFailure: false,
  });
  const followUpAction =
    detail.state === "open" &&
    detail.capabilities.actions.includes("close") &&
    detail.viewerPermissions.actions.includes("close")
      ? ("close" as const)
      : detail.state === "closed" &&
          detail.capabilities.actions.includes("reopen") &&
          detail.viewerPermissions.actions.includes("reopen")
        ? ("reopen" as const)
        : null;
  const confirm = useInlineConfirm<"close">();

  const submit = async (action: "comment" | "close" | "reopen", text: string) => {
    const trimmed = trimCommentBody(text);
    if (trimmed.length === 0 || submitting !== null || actionPending) return;
    setSubmitting(action);
    if (action !== "comment") {
      const result = await onCommentAction(trimmed, action);
      if (result.commentPosted) {
        clearCommentBody(reviewKey, text);
        onClose();
      }
      setSubmitting(null);
      return;
    }
    const result = await postComment({
      environmentId,
      input: {
        ...reference,
        body: trimmed,
      },
    });
    if (result._tag === "Failure") {
      setSubmitting(null);
      toastManager.add({
        type: "error",
        title: (await getMessages())(msg("Could not post the comment")),
      });
      return;
    }
    clearCommentBody(reviewKey, text);
    setSubmitting(null);
    onClose();
    onCommented();
  };
  const submitAfterDictation = (action: "comment" | "close" | "reopen") =>
    speech.submitAfterDictation((text) => void submit(action, text));
  const disabled =
    speech.preparing || (body.trim().length === 0 && !speech.blocksSubmission) || locked;

  return (
    <div className="space-y-2">
      <TextFieldDictationCover speech={speech}>
        <PullRequestMarkdownTextarea
          ref={textareaRef}
          completionScope={pullRequestCompletionScope(detail, environmentId, reference)}
          // Lock while posting because success clears the draft.
          disabled={locked}
          readOnly={speech.freezesEditor}
          value={body}
          rows={3}
          placeholder={gt`Leave a comment`}
          aria-label={gt`Comment on this ${select({ term: changeRequestTermKind(sourceControlClients.get(detail.provider).changeRequest) }, { mr: "merge request", cr: "change request", other: "pull request" })}`}
          onValueChange={setBody}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) submitAfterDictation("comment");
            }
          }}
        />
      </TextFieldDictationCover>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <TextFieldSpeechControls speech={speech} disabled={locked} />
        {followUpAction === "close" ? (
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={disabled}
            {...confirm.bind("close", () => submitAfterDictation("close"))}
          >
            <InlineConfirmIcon armed={confirm.armed === "close"}>
              <PullRequestGlyph.closed className="size-3.5" />
            </InlineConfirmIcon>
            <InlineConfirmLabel
              armed={confirm.armed === "close"}
              idle={submitting === "close" ? gt`Closing...` : gt`Close with comment`}
              confirm={gt`Confirm close`}
            />
          </Button>
        ) : followUpAction === "reopen" ? (
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => submitAfterDictation("reopen")}
          >
            <PullRequestGlyph.reopen className="size-3.5" />
            {submitting === "reopen" ? gt`Reopening...` : gt`Reopen with comment`}
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => submitAfterDictation("comment")}
        >
          <SendIcon className="size-3.5" />
          {submitting === "comment"
            ? gt`Posting...`
            : gt({ context: "verb, submit button" })`Comment`}
        </Button>
      </div>
    </div>
  );
}
