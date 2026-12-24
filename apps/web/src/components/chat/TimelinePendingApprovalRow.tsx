import {
  approvalTextParts,
  PUSH_HOOKS_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@supaterm/client-runtime/state/thread-requests";
import type { OrchestrationV2TurnItem } from "@supaterm/contracts";
import { msg, T, useMessages, type Msg } from "gt-react";
import { ShieldIcon } from "@supaterm/icons";
import { memo, use } from "react";
import type { MessageResolver } from "~/i18n/messages";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import { type PendingApproval } from "../../session-logic";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { InlineDiff } from "./InlineDiff";
import { workEntryPathLabel } from "./MessagesTimeline.logic";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { TimelineRowCtx } from "./timelineRowContext";

const APPROVAL_PRESENTATION = {
  command: {
    label: msg("Command approval"),
    detailLabel: msg({ context: "noun, shell command awaiting approval" })`Command`,
  },
  "file-change": { label: msg("File change approval"), detailLabel: msg("File change") },
  "file-read": { label: msg("File read approval"), detailLabel: msg("File to read") },
  permission: { label: msg("App permission approval"), detailLabel: msg("Permission request") },
  "mcp-elicitation": { label: msg("App access approval"), detailLabel: msg("App access request") },
} satisfies Record<PendingApproval["requestKind"], { label: string; detailLabel: string | Msg }>;

const ABSOLUTE_PATH = /^(?:[/~]|[A-Za-z]:[\\/])/;

function approvalFilePath(requestKind: string, detail: string | undefined): string | null {
  if (requestKind !== "file-change" && requestKind !== "file-read") return null;
  const text = detail?.trim();
  if (!text || text.includes("\n")) return null;
  if (/\s/.test(text) && !ABSOLUTE_PATH.test(text)) return null;
  const { parts, hiddenLength } = approvalTextParts(text);
  return hiddenLength === 0 && parts.every((part) => !part.named) ? text : null;
}

export function approvalPathLabel(
  item: OrchestrationV2TurnItem | undefined,
  label: string,
  workspaceRoot: string | undefined,
  resolve: MessageResolver,
): { text: string; path: string; tail: number } | null {
  if (item?.type !== "approval_request") return null;
  const path = approvalFilePath(item.requestKind, item.prompt);
  if (path === null || path !== label.trim()) return null;
  const relative = formatWorkspaceRelativePath(path, workspaceRoot);
  const text =
    item.status === "completed"
      ? resolve(msg`Approved ${{ path: relative }}`)
      : item.status === "cancelled"
        ? resolve(msg`Not approved · ${{ path: relative }}`)
        : relative;
  return workEntryPathLabel(text, relative);
}

export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const {
    respondingRequestIds,
    approvalAnswers,
    canOperateThread,
    onRespondToApproval,
    activeThreadEnvironmentId,
    workspaceRoot,
  } = use(TimelineRowCtx);
  const m = useMessages();
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const { pushHooks } = approval;
  const label = pushHooks ? PUSH_HOOKS_APPROVAL_LABEL : presentation.label;
  const canRespond = approval.responseCapability === "live";
  const answer = approvalAnswers?.get(approval.requestId);
  const filePath = pushHooks ? null : approvalFilePath(approval.requestKind, approval.detail);
  const filePathLine =
    filePath === null ? null : (
      <p
        dir="ltr"
        aria-label={m(presentation.detailLabel)}
        className="min-w-0 text-sm text-foreground select-text! wrap-anywhere"
        data-approval-detail="path"
      >
        {formatWorkspaceRelativePath(filePath, workspaceRoot)}
      </p>
    );
  return (
    <div
      role="group"
      aria-label={m(label)}
      data-v2-item-type="approval_request"
      className="my-1.5 flex min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 bg-card p-3 text-xs"
    >
      <div className="flex min-w-0 items-start gap-2">
        <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">
            {m(label)}
          </span>
          {approval.appName ? (
            <span className="min-w-0 wrap-anywhere text-muted-foreground">{approval.appName}</span>
          ) : null}
        </div>
      </div>
      {filePath !== null && approval.proposedDiff === undefined ? (
        <div className="min-w-0 ps-6">{filePathLine}</div>
      ) : (
        <div className="min-w-0 divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
          <div className="flex min-w-0 flex-col gap-2 px-2.5 py-2">
            {pushHooks ? (
              <>
                <span className="block min-w-0 text-foreground select-text! wrap-anywhere">
                  {m(PUSH_HOOKS_APPROVAL_QUESTION)}
                </span>
                <PushHooksApprovalDetails pushHooks={pushHooks} />
              </>
            ) : (
              (filePathLine ?? (
                <ApprovalText
                  text={approval.detail || m(presentation.label)}
                  label={m(presentation.detailLabel)}
                  {...(approval.requestKind === "command"
                    ? {}
                    : { className: "text-muted-foreground" })}
                />
              ))
            )}
          </div>
          {approval.proposedDiff === undefined ? null : (
            <InlineDiff
              change={{ diffStr: approval.proposedDiff, fileName: approval.detail ?? "" }}
              workspaceRoot={workspaceRoot}
            />
          )}
        </div>
      )}
      {approval.reason ? (
        <p className="text-muted-foreground select-text wrap-anywhere">{approval.reason}</p>
      ) : null}
      {canRespond ? (
        onRespondToApproval ? (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            {typeof answer === "string" ? (
              <p role="alert" className="min-w-0 flex-1 text-destructive wrap-anywhere">
                {answer}
              </p>
            ) : null}
            <ComposerPendingApprovalActions
              environmentId={activeThreadEnvironmentId}
              requestId={approval.requestId}
              disabled={!canOperateThread}
              isResponding={answer === null || respondingRequestIds.includes(approval.requestId)}
              canRespond={canRespond}
              options={approval.options}
              onRespondToApproval={onRespondToApproval}
            />
          </div>
        ) : null
      ) : (
        <p className="text-warning-foreground">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      )}
    </div>
  );
});
