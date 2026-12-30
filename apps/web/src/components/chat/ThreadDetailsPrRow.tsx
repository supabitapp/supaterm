import { type DraggedReference, referenceActions } from "./referenceDrag";
import { resolvePullRequestDetailChecks } from "@supaterm/client-runtime/pull-request-checks";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { PullRequestChangeBreakdownRows } from "../pullRequest/PullRequestChangeBreakdownStat";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { preloadPullRequestDetailPanel } from "./rightPanelSurfacePreload";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
/**
 * The trailing slot shows the one action that unblocks the merge next. While checks run it offers
 * "Auto-merge", since a merge offered mid-run would race the runs that gate it. "Fix" and "Resolve"
 * fill this thread's composer because this thread already holds the pull request's context. Until
 * the detail arrives, or without pull request support, the row renders from the linked snapshot.
 */
import { selectEnvironmentQueryData } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { PullRequestMergeMethod, PullRequestRef } from "@supaterm/contracts/pullRequest";
import {
  ArrowUpRightIcon,
  DiffIcon,
  EyeIcon,
  EyeOffIcon,
  GitBranchIcon,
  EllipsisIcon,
  SquarePenIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

import type { DraftId } from "~/composerDraftStore";
import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { readLocalApi } from "~/localApi";
import { usePullRequestChecksRefresh } from "~/hooks/usePullRequestChecksRefresh";
import { cn } from "~/lib/utils";
import { useServerConfigEnvironmentIds } from "~/state/entities";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { usePullRequestStackGate } from "~/state/usePullRequestStack";
import { useUiStateStore } from "~/uiStateStore";
import {
  useEnvironmentQueryIsNewer,
  useEnvironmentQueryRefresh,
  useEnvironmentQuerySelector,
} from "~/state/query";

import {
  buildFixFindingsHandoff,
  buildResolveConflictsPrompt,
  buildSubagentFixChecksPrompt,
  buildSubagentResolveConflictsPrompt,
  classifyPullRequestChecks,
  describePullRequestChecks,
  isPullRequestConflicting,
  resolvePullRequestMergeMethod,
  pullRequestMergeQueueLabel,
  resolvePullRequestMenuActions,
  resolveThreadPanelPullRequestAction,
} from "../pullRequest/pullRequestDetail.logic";
import { PullRequestMergeMenuItems } from "../pullRequest/PullRequestActionsMenu";
import { openOnHostLabel } from "../pullRequest/pullRequestLinkContextMenu";
import {
  allowedPullRequestMergeMethods,
  canPerformPullRequestAction,
} from "@supaterm/client-runtime/pull-request-actions";
import { PullRequestChecksPopover } from "../pullRequest/PullRequestChecksPopover";
import {
  pullRequestChecksState,
  PullRequestCheckStatusIcon,
  PullRequestDiffStat,
  resolvePullRequestState,
} from "../pullRequest/pullRequestPresentation";
import {
  usePullRequestActionRunner,
  usePullRequestDefaultMergeMethod,
  usePullRequestHandoffs,
  writeHandoffToComposer,
} from "../pullRequest/usePullRequestActions";
import {
  ChangeRequestStatusIcon,
  type PrStatusIndicator,
  type ThreadPr,
} from "../ThreadStatusIndicators";
import { InlineConfirmLabel, InlineConfirmTooltip } from "../InlineConfirm";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";
import {
  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LINK_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "./threadDetailsPanelStyles";
import { T, useGT, Var, useMessages, plural, select, part } from "gt-react";

// A null checks response is settled; polling cannot find checks.
const isSettledWithoutChecks = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  result._tag === "Success" && result.value === null;

type HandoffKind = "conflicts" | "findings";

export function ThreadDetailsPrRow({
  environmentId,
  pr,
  number,
  reference: linkedReference,
  status,
  project,
  title,
  composerTarget,
  onOpen,
  onActed,
  onStopWatching,
}: {
  environmentId: EnvironmentId;
  pr: ThreadPr;
  number: number;
  reference?: Pick<PullRequestRef, "host" | "repository" | "number"> | null;
  status: PrStatusIndicator | null;
  project: EnvironmentProject | null;
  title: string | null;
  composerTarget: ScopedThreadRef | DraftId;
  onOpen: (event: ReactMouseEvent<HTMLElement>) => void;
  onActed?: () => void;
  onStopWatching?: (() => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const formatCount = new Intl.NumberFormat(useFormattingLocale()).format;
  const configuredEnvironmentIds = useServerConfigEnvironmentIds();
  const supportsPullRequests = configuredEnvironmentIds.has(environmentId);
  const repository = sourceControlClients.repositorySelector(project?.repositoryIdentity);
  const reference: PullRequestRef | null =
    supportsPullRequests && project !== null
      ? linkedReference
        ? { ...linkedReference, projectId: project.id as ProjectId }
        : repository !== null
          ? { projectId: project.id as ProjectId, repository, number }
          : null
      : null;
  const detailAtom =
    reference === null
      ? null
      : pullRequestEnvironment.detail({
          environmentId,
          input: { ...reference, allowStale: false },
        });
  // Select query parts because polling rebuilds unchanged results.
  const detailData = useEnvironmentQuerySelector(detailAtom, selectEnvironmentQueryData);
  const detailQuery = useEnvironmentQueryRefresh(detailAtom);
  const supportsChecks = configuredEnvironmentIds.has(environmentId);
  const checksAtom =
    supportsChecks && reference !== null && detailData !== null
      ? pullRequestEnvironment.checks({ environmentId, input: reference })
      : null;
  const checksData = useEnvironmentQuerySelector(checksAtom, selectEnvironmentQueryData);
  const checksSettledEmpty = useEnvironmentQuerySelector(checksAtom, isSettledWithoutChecks);
  const checksQuery = useEnvironmentQueryRefresh(checksAtom);
  const checksAreNewer = useEnvironmentQueryIsNewer(checksAtom, detailAtom);
  const detail = resolvePullRequestDetailChecks(detailData, checksData, checksAreNewer);
  const terminology = sourceControlClients.get(
    detail?.provider ?? project?.repositoryIdentity?.provider,
  ).changeRequest;
  const term =
    terminology.singular === "merge request"
      ? "mr"
      : terminology.singular === "change request"
        ? "cr"
        : "pr";
  const open = reference !== null && (detail?.state ?? pr?.state) === "open";
  const refreshKey = `${environmentId}:${project?.id}:${reference?.host}:${reference?.repository}:${number}`;
  useLiveRefresh(
    () => {
      if (!detailQuery.isPending()) detailQuery.refresh();
    },
    { enabled: open, key: `workspace-pr:${refreshKey}`, intervalMs: 10 * 60_000 },
  );
  usePullRequestChecksRefresh({
    refresh: () => {
      if (!checksQuery.isPending() && !detailQuery.isPending()) checksQuery.refresh();
    },
    enabled: open && supportsChecks && !checksSettledEmpty,
    key: `workspace-pr-checks:${refreshKey}`,
    checks: detail?.checks ?? [],
  });

  const [armedMergeHead, setArmedMergeHead] = useState<string>();
  const { actionKey, actionPending, pendingAction, perform } = usePullRequestActionRunner({
    environmentId,
    reference,
    // The row shows no diff, so a merge lands the head it had when the confirmation opened.
    headSha: armedMergeHead ?? detail?.headSha,
    terminology,
    onSuccess: () => {
      checksQuery.refresh();
      onActed?.();
    },
    // A refused merge usually means the row is stale, so show what the host has now.
    onFailure: () => detailQuery.refresh(),
  });
  const { handoff, startHandoff } = usePullRequestHandoffs({ environmentId, detail });
  const lastSelectedMergeMethod = useUiStateStore((state) => state.pullRequestMergeMethod);
  const setLastSelectedMergeMethod = useUiStateStore((state) => state.setPullRequestMergeMethod);
  const [mergeMethodSelection, setMergeMethodSelection] = useState<{
    key: string;
    method: PullRequestMergeMethod;
  } | null>(null);
  const projectDefaultMergeMethod = usePullRequestDefaultMergeMethod(
    environmentId,
    (project?.id as ProjectId | undefined) ?? null,
  );
  const confirm = useInlineConfirm<string>();
  const confirmationKey = (action: string) => `${action}:${actionKey}`;
  // Arming a merge records the head on the row, which the confirming click then lands.
  const pinnedConfirm = (key: "merge" | "enable-auto-merge", run: () => void) => {
    const target = confirmationKey(key);
    const control = confirm.bind(target, run);
    return {
      ...control,
      onClick: (event: Parameters<typeof control.onClick>[0]) => {
        if (actionKey === null) return;
        if (confirm.armed !== target) setArmedMergeHead(detail?.headSha);
        control.onClick(event);
      },
    };
  };
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { canMergeSinglePullRequest } = usePullRequestStackGate({
    environmentId,
    reference,
    detail,
    environmentSupported: supportsPullRequests,
  });

  const rowAction =
    pendingAction === "ready" || pendingAction === "merge"
      ? pendingAction
      : resolveThreadPanelPullRequestAction(detail, canMergeSinglePullRequest);
  const mergeBlockedReason =
    rowAction === "merge" && detail?.unresolvedThreadsBlockMerge
      ? gt`Resolve all threads before merging`
      : null;
  const menuActions = resolvePullRequestMenuActions({
    detail,
    primaryAction: rowAction,
    canMergeSinglePullRequest,
  });
  const conflicting = isPullRequestConflicting(detail);
  const checksState = detail === null ? "none" : classifyPullRequestChecks(detail.checks);
  // Checks stop refreshing once the pull request is no longer open, so jobs that start on merge or
  // close would otherwise show as pending forever.
  const checksRollup = detail?.state === "open" ? pullRequestChecksState(detail.checks) : null;
  const allowedMergeMethods = detail ? allowedPullRequestMergeMethods(detail) : [];
  const selectedMergeMethod = resolvePullRequestMergeMethod(
    allowedMergeMethods,
    mergeMethodSelection?.key === refreshKey
      ? mergeMethodSelection.method
      : (detail?.autoMergeMethod ?? null),
    projectDefaultMergeMethod,
    lastSelectedMergeMethod,
  );
  const mergeMethodKey =
    selectedMergeMethod === "fast-forward" ? "fastForward" : selectedMergeMethod;
  const selectMergeMethod = (method: PullRequestMergeMethod) => {
    setMergeMethodSelection({ key: refreshKey, method });
    setLastSelectedMergeMethod(method);
  };
  const autoMergeArmed = detail?.state === "open" && detail.autoMergeEnabled === true;
  const armedAutoMergeLabel = detail?.mergeQueue
    ? pullRequestMergeQueueLabel(detail.mergeQueue, messages)
    : gt`${select(
        {
          method:
            detail?.autoMergeMethod === "fast-forward"
              ? "fastForward"
              : (detail?.autoMergeMethod ?? "none"),
        },
        {
          merge: "Auto-merge (merge) enabled",
          squash: "Auto-merge (squash and merge) enabled",
          rebase: "Auto-merge (rebase and merge) enabled",
          fastForward: "Auto-merge (fast-forward merge) enabled",
          other: "Auto-merge enabled",
        },
      )}`;

  const startInNewThread = (kind: HandoffKind) => {
    if (detail === null) return;
    void startHandoff(
      kind,
      kind === "conflicts"
        ? {
            prompt: buildResolveConflictsPrompt({
              number: detail.number,
              url: detail.url,
              headBranch: detail.headBranch,
              baseBranch: detail.baseBranch,
            }),
          }
        : buildFixFindingsHandoff({
            number: detail.number,
            title: detail.title,
            url: detail.url,
            headBranch: detail.headBranch,
            baseBranch: detail.baseBranch,
            state: detail.state,
            isDraft: detail.isDraft,
            reviewThreads: [],
            comments: [],
            checks: detail.checks,
            commentsTruncated: false,
          }),
    );
  };

  const draftSubagentHandoff = (kind: HandoffKind) => {
    if (detail === null) return;
    writeHandoffToComposer(composerTarget, {
      prompt:
        kind === "conflicts"
          ? buildSubagentResolveConflictsPrompt(detail)
          : buildSubagentFixChecksPrompt(detail),
    });
    toastManager.add({
      type: "success",
      title: gt`Added to the composer`,
      description: gt`The task is in the composer. Read it over, then send.`,
    });
  };

  const statePresentation =
    detail === null
      ? null
      : resolvePullRequestState(
          {
            state: detail.state,
            isDraft: detail.isDraft,
          },
          messages,
        );
  const icon = statePresentation ? (
    <statePresentation.Icon
      aria-hidden
      className={cn("size-3.5 shrink-0", statePresentation.toneClassName)}
    />
  ) : pr && status ? (
    <ChangeRequestStatusIcon
      state={pr.state}
      className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, status.colorClass)}
    />
  ) : (
    <PullRequestGlyph.pullRequest className={THREAD_DETAILS_PANEL_ICON_CLASS} />
  );

  const stateLabel = (
    statePresentation ??
    (pr
      ? resolvePullRequestState({ state: pr.state, isDraft: pr.isDraft === true }, messages)
      : null)
  )?.label.toLowerCase();
  const dragged: DraggedReference | null = detail
    ? {
        type: "pull-request",
        pullRequest: {
          number: detail.number,
          title: detail.title,
          url: detail.url,
          headBranch: detail.headBranch,
          baseBranch: detail.baseBranch,
          state: detail.state,
          isDraft: detail.isDraft,
        },
      }
    : pr
      ? { type: "link", url: pr.url, title: pr.title }
      : null;
  const referenceProps = dragged ? referenceActions(dragged, gt`Add to message`) : {};
  const accessibleTitle = (detail?.title ?? pr?.title)?.trim();
  const openAriaLabel =
    stateLabel && accessibleTitle
      ? gt`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}, ${{ state: stateLabel }}: ${{ title: accessibleTitle }}`
      : stateLabel
        ? gt`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}, ${{ state: stateLabel }}`
        : accessibleTitle
          ? gt`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}: ${{ title: accessibleTitle }}`
          : gt`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}`;

  // Everything the host reported, at a glance, styled like the sidebar's thread tooltip.
  const rowTooltip =
    detail === null || statePresentation === null
      ? {
          label:
            status?.tooltip ??
            gt`${select({ term }, { mr: "Merge request", cr: "Change request", other: "Pull request" })} #${{ number }}`,
        }
      : ({
          align: "start",
          sideOffset: 4,
          variant: "glass",
          className: "max-w-80 text-left whitespace-normal",
          label: (
            <div className="flex min-w-0 max-w-80 flex-col gap-2 px-1 py-2">
              <div className="flex min-w-0 items-baseline gap-1.5 text-xs leading-none">
                <span
                  className="min-w-0 truncate font-medium text-foreground"
                  dir={textDirection(detail.title)}
                >
                  {detail.title}
                </span>
                <span className="shrink-0 text-muted-foreground">#{detail.number}</span>
              </div>
              <div className="grid gap-1.5 pl-0.5 text-xs text-muted-foreground">
                <div className="flex min-w-0 items-center gap-2">
                  <statePresentation.Icon
                    aria-hidden
                    className={cn("size-3 shrink-0", statePresentation.toneClassName)}
                  />
                  <div className="min-w-0 truncate text-foreground/75">
                    {statePresentation.label}
                  </div>
                </div>
                <div className="flex min-w-0 items-center gap-2">
                  <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
                  <div dir="ltr" className="min-w-0 truncate text-foreground/75">
                    {detail.baseBranch} ← {detail.headBranch}
                  </div>
                </div>
                {detail.state === "open" && checksState !== "none" ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <PullRequestCheckStatusIcon
                      status={
                        checksState === "failing"
                          ? "failure"
                          : checksState === "pending"
                            ? "pending"
                            : "success"
                      }
                    />
                    <div className="min-w-0 truncate text-foreground/75">
                      {describePullRequestChecks(detail.checks, messages)}
                    </div>
                  </div>
                ) : null}
                {autoMergeArmed ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <PullRequestGlyph.merged aria-hidden className="size-3 shrink-0 text-info" />
                    <div className="min-w-0 truncate text-foreground/75">{armedAutoMergeLabel}</div>
                  </div>
                ) : null}
                {detail.isDraft && conflicting ? (
                  <div className="flex min-w-0 items-start gap-2 text-destructive">
                    <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0" />
                    <div className="min-w-0 flex-1 wrap-break-word">
                      <T>
                        Merge conflicts with <Var>{detail.baseBranch}</Var>
                      </T>
                    </div>
                  </div>
                ) : null}
                <div className="flex min-w-0 items-center gap-2">
                  <DiffIcon className="size-3 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex items-baseline gap-1 truncate text-foreground/75">
                    {gt`${plural({ count: detail.changedFiles }, { one: part`${{ formatted: formatCount(detail.changedFiles) }} file`, other: part`${{ formatted: formatCount(detail.changedFiles) }} files` })}`}
                    <PullRequestDiffStat
                      formatCount={formatCount}
                      additions={detail.additions}
                      deletions={detail.deletions}
                    />
                  </div>
                </div>
                {reference !== null && (detail.additions > 0 || detail.deletions > 0) ? (
                  <PullRequestChangeBreakdownRows
                    formatCount={formatCount}
                    environmentId={environmentId}
                    reference={reference}
                    className="pl-5 text-foreground/75"
                  />
                ) : null}
              </div>
            </div>
          ),
        } as const);

  const trailingAction =
    rowAction === "resolve"
      ? {
          label: gt({ context: "verb, resolves merge conflicts" })`Resolve`,
          pendingLabel: gt`Preparing...`,
          pending: handoff === "conflicts",
          destructive: true,
          suffix: null,
          tooltip: gt`Draft a prompt in this thread for a subagent to resolve the conflicts`,
          controlProps: { onClick: () => draftSubagentHandoff("conflicts") },
        }
      : rowAction === "ready"
        ? {
            label: gt({ context: "verb, marks a draft pull request ready for review" })`Ready`,
            pendingLabel: gt`Marking...`,
            pending: pendingAction === "ready",
            destructive: false,
            suffix: null,
            tooltip: gt`Mark this ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} as ready for review`,
            controlProps: { onClick: () => void perform("ready") },
          }
        : rowAction === "fix"
          ? {
              label: gt({ context: "verb, fixes failing checks" })`Fix`,
              pendingLabel: gt({ context: "verb, fixes failing checks" })`Fix`,
              pending: handoff === "findings",
              destructive: true,
              suffix:
                handoff === "findings" ? (
                  <Spinner size="xs" aria-label={gt`Preparing fix`} />
                ) : null,
              tooltip: gt`Draft a prompt in this thread for a subagent to fix the failing checks`,
              controlProps: { onClick: () => draftSubagentHandoff("findings") },
            }
          : rowAction === "merge"
            ? {
                label: (
                  <InlineConfirmLabel
                    armed={confirm.armed === confirmationKey("merge")}
                    idle={gt({ context: "verb, merges a pull request" })`Merge`}
                    confirm={gt({ context: "verb, confirms the armed action" })`Confirm`}
                  />
                ),
                pendingLabel: gt`Merging...`,
                pending: pendingAction === "merge",
                destructive: false,
                suffix: null,
                tooltip: gt`Merge this ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} (${select({ method: mergeMethodKey }, { merge: "merge", squash: "squash", rebase: "rebase", fastForward: "fast-forward", other: "merge" })})`,
                armedTooltip: gt`Click again to merge #${{ number }} into ${{ base: detail?.baseBranch }} (${select({ method: mergeMethodKey }, { merge: "merge", squash: "squash", rebase: "rebase", fastForward: "fast-forward", other: "merge" })})`,
                controlProps: pinnedConfirm(
                  "merge",
                  () => void perform("merge", selectedMergeMethod),
                ),
              }
            : rowAction === "enable-auto-merge"
              ? {
                  label: (
                    <InlineConfirmLabel
                      armed={confirm.armed === confirmationKey("enable-auto-merge")}
                      idle={gt`Auto-merge`}
                      confirm={gt({ context: "verb, confirms the armed action" })`Confirm`}
                    />
                  ),
                  pendingLabel: gt`Enabling...`,
                  pending: pendingAction === "enable-auto-merge",
                  destructive: false,
                  suffix: null,
                  tooltip: gt`Merge into ${{ base: detail?.baseBranch }} (${select({ method: mergeMethodKey }, { merge: "merge", squash: "squash", rebase: "rebase", fastForward: "fast-forward", other: "merge" })}) once its checks pass`,
                  armedTooltip: gt`Click again to enable auto-merge. The host may merge #${{ number }} right away.`,
                  controlProps: pinnedConfirm(
                    "enable-auto-merge",
                    () => void perform("enable-auto-merge", selectedMergeMethod),
                  ),
                }
              : null;

  const rowContent = (
    <>
      {icon}
      <span className="flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden text-left">
        <span className="min-w-0 truncate">#{number}</span>
        {title ? (
          <span className="min-w-8 flex-1 basis-0 truncate contain-inline-size">
            : <bdi dir={textDirection(title)}>{title}</bdi>
          </span>
        ) : null}
      </span>
    </>
  );

  // The server ends a watch when the pull request closes, so only an open one shows the eye.
  const watchControl =
    onStopWatching && (detail?.state ?? pr?.state ?? "open") === "open" ? (
      <SharedTooltipTrigger
        render={
          <ThreadDetailsControl
            type="button"
            variant="ghost"
            size="sm"
            part={detail === null ? "secondary" : "icon"}
            className="group/watch"
            aria-label={gt`Stop watching #${{ number }}`}
            onClick={onStopWatching}
          />
        }
        label={
          <>
            <T>
              Watching: the agent wakes when checks finish, someone comments, or the branch
              conflicts. Click to stop.
            </T>
          </>
        }
      >
        <EyeIcon aria-hidden className="size-3.5 group-hover/watch:hidden" />
        <EyeOffIcon aria-hidden className="hidden size-3.5 group-hover/watch:block" />
      </SharedTooltipTrigger>
    ) : null;

  const canClose = detail !== null && canPerformPullRequestAction(detail, "close");
  const canReopen = detail !== null && canPerformPullRequestAction(detail, "reopen");
  const actionsMenu =
    detail === null ? null : (
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <ThreadDetailsControl
                  type="button"
                  variant="ghost"
                  size="sm"
                  part="icon"
                  aria-label={gt`More ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} actions`}
                />
              }
            >
              <EllipsisIcon aria-hidden className={THREAD_DETAILS_PANEL_CHEVRON_CLASS} />
            </MenuTrigger>
          }
          label={gt`More ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} actions`}
        />
        <MenuPopup align="end" anchor={rowRef} className="w-(--anchor-width)">
          {rowAction === "fix" || rowAction === "resolve" ? (
            <>
              <MenuItem
                disabled={actionPending || handoff !== null}
                onClick={() => startInNewThread(rowAction === "fix" ? "findings" : "conflicts")}
              >
                <SquarePenIcon className="size-3.5" />
                {rowAction === "fix" ? <T>Fix in a new thread</T> : <T>Resolve in a new thread</T>}
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <PullRequestMergeMenuItems
            detail={detail}
            actions={menuActions}
            allowedMergeMethods={allowedMergeMethods}
            selectedMergeMethod={selectedMergeMethod}
            onSelectMergeMethod={selectMergeMethod}
            actionPending={actionPending}
            perform={perform}
          />
          <MenuItem onClick={() => void readLocalApi()?.shell.openExternal(detail.url)}>
            <ArrowUpRightIcon className="size-3.5" />
            {openOnHostLabel(sourceControlClients.get(detail.provider), undefined, messages)}
          </MenuItem>
          {canClose ? (
            <>
              <MenuSeparator />
              <MenuItem
                {...confirm.bind(confirmationKey("close"), () => void perform("close"))}
                variant="destructive"
                disabled={actionPending}
              >
                <PullRequestGlyph.closed className="size-3.5" />
                {confirm.armed === confirmationKey("close") ? (
                  <T>Confirm close</T>
                ) : (
                  gt`Close ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })}`
                )}
              </MenuItem>
            </>
          ) : canReopen ? (
            <>
              <MenuSeparator />
              <MenuItem disabled={actionPending} onClick={() => void perform("reopen")}>
                <PullRequestGlyph.reopen className="size-3.5" />
                {gt`Reopen ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })}`}
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    );

  const showChecks = detail !== null && checksRollup !== null && !conflicting && !detail.isDraft;

  return (
    <>
      {detail ? (
        <div
          ref={rowRef}
          className={cn(THREAD_DETAILS_PANEL_LINK_SPLIT_GROUP_CLASS, "flex-col items-stretch pb-1")}
        >
          <SharedTooltipTrigger
            {...rowTooltip}
            render={
              <ThreadDetailsControl
                type="button"
                variant="ghost"
                size="sm"
                part="title"
                {...referenceProps}
                aria-label={openAriaLabel}
                onPointerEnter={preloadPullRequestDetailPanel}
                onFocus={preloadPullRequestDetailPanel}
                onClick={onOpen}
                onAuxClick={onOpen}
              />
            }
          >
            {icon}
            {/* A conventional-commit prefix eats most of one line. */}
            <span
              className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-start leading-4.5 whitespace-normal"
              dir={textDirection(detail.title)}
            >
              {detail.title}
            </span>
          </SharedTooltipTrigger>
          <div className="flex min-w-0 items-center ps-7.75 text-xs text-muted-foreground">
            <span aria-hidden className="me-1 min-w-0 truncate tabular-nums">
              #{number}
            </span>
            {autoMergeArmed ? (
              <PullRequestGlyph.merged
                role="img"
                aria-label={armedAutoMergeLabel}
                className="size-3.5 shrink-0 text-info"
              />
            ) : null}
            {showChecks && checksRollup !== null ? (
              <PullRequestChecksPopover
                checksState={checksRollup}
                checks={detail.checks}
                variant="button"
                render={<ThreadDetailsControl part="checks" />}
              />
            ) : null}
            {watchControl}
            <div className="ms-auto flex shrink-0 items-center gap-0.5">
              {trailingAction ? (
                <InlineConfirmTooltip
                  armed={rowAction !== null && confirm.armed === confirmationKey(rowAction)}
                  required={rowAction === "merge" || rowAction === "enable-auto-merge"}
                  tip={mergeBlockedReason ?? trailingAction.tooltip}
                  armedTip={trailingAction.armedTooltip}
                  render={
                    <Button
                      size="micro"
                      variant={trailingAction.destructive ? "destructive-outline" : "outline"}
                      disabled={actionPending || handoff !== null}
                      aria-disabled={mergeBlockedReason !== null || undefined}
                      aria-description={mergeBlockedReason ?? undefined}
                      {...(mergeBlockedReason === null ? trailingAction.controlProps : {})}
                    />
                  }
                >
                  {trailingAction.pending ? trailingAction.pendingLabel : trailingAction.label}
                  {trailingAction.suffix}
                </InlineConfirmTooltip>
              ) : null}
              {actionsMenu}
            </div>
          </div>
        </div>
      ) : watchControl ? (
        <div className={THREAD_DETAILS_PANEL_LINK_SPLIT_GROUP_CLASS}>
          <SharedTooltipTrigger
            {...rowTooltip}
            render={
              <ThreadDetailsControl
                type="button"
                variant="ghost"
                size="sm"
                part="link-primary"
                {...referenceProps}
                aria-label={openAriaLabel}
                onPointerEnter={preloadPullRequestDetailPanel}
                onFocus={preloadPullRequestDetailPanel}
                onClick={onOpen}
                onAuxClick={onOpen}
              />
            }
          >
            {rowContent}
          </SharedTooltipTrigger>
          <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
          {watchControl}
        </div>
      ) : (
        <SharedTooltipTrigger
          {...rowTooltip}
          render={
            <ThreadDetailsControl
              type="button"
              variant="ghost"
              size="sm"
              part="row"
              {...referenceProps}
              aria-label={openAriaLabel}
              onPointerEnter={preloadPullRequestDetailPanel}
              onFocus={preloadPullRequestDetailPanel}
              onClick={onOpen}
              onAuxClick={onOpen}
            />
          }
        >
          {rowContent}
        </SharedTooltipTrigger>
      )}
    </>
  );
}
