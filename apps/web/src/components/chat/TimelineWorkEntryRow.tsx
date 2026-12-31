import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import {
  type TimelineWorkEntry,
  TimelineRowCtx,
  TimelineRowActivityCtx,
  WorkGroupViewCtx,
} from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, TimelineRowTimestamp } from "./TimelineRowParts";
import { failedToolIconClassName, ToolActivityIconView } from "./TimelineToolActivityIcon";
import {
  workToneIcon,
  workEntryRawCommand,
  thoughtPreviewDirection,
  thoughtPreviewPlugins,
  sliceThoughtPreviewSource,
  buildToolCallExpandedBody,
} from "./TimelineWorkEntryRow.logic";
import { workEntryDisplay, workEntryReadOutput } from "./MessagesTimeline.logic";
import { inspectorHasDetail, inspectorRepeatsLabel } from "./V2ItemInspector.logic";
import { workEntryIconName } from "@supaterm/client-runtime/work-log/entry-icon";
import { WorkLogDetails, WorkLogList, WorkLogRow } from "./WorkLog";
import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import {
  type OrchestrationV2ThreadReference,
  type OrchestrationV2TurnItem,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
} from "@supaterm/contracts/orchestrationV2";
import {
  getQuestionAnswerHistory,
  getQuestionTextPreview,
  userInputRequestQuestions,
} from "@supaterm/client-runtime/work-log/user-input";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { splitThreadNames } from "@supaterm/client-runtime/thread-origin";
import { useSyncLayout } from "@legendapp/list/react";
import { Link } from "@tanstack/react-router";
import { notificationChildThreadId } from "@supaterm/client-runtime/state/thread-execution";
import {
  workEntryViewedImagePath,
  resolveViewedImageAsset,
  resolveWorkEntryToolPresentation,
  toolGroupAction,
  workEntryViewedImageDimensions,
  type ViewedImageAsset,
} from "@supaterm/client-runtime/work-log/presentation";
import { supatermToolResultIndicatesFailure } from "@supaterm/client-runtime/supatermToolSummary";
import {
  threadActionReference,
  threadReadTarget,
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@supaterm/client-runtime/work-log/item-detail";
import { claudeSkillInvocation, commandNotificationLabel } from "@supaterm/shared/toolActivity";
import { use, memo, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  workEntryDisplayIndicatesToolFailure,
  workEntrySignalsSevereFailure,
  workLogEntryIsToolLike,
} from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { assetMediaActionsSource, ChatMarkdownAssetImage } from "./ChatMarkdownMedia";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { findRevealRef } from "./markdownFindContext";
import { viewedImageGallery } from "./markdownImageGallery";
import { assetEnvironment } from "~/state/assets";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { readPreparedConnection } from "~/state/session";
import { CircleAlertIcon, ExternalLinkIcon, RotateCcwIcon, XIcon } from "@supaterm/icons";
import { McpSignInAction } from "./McpSignInAction";
import { useMcpServerIcon } from "./McpServerIconsContext";
import { McpSignInCard } from "./McpSignInCard";
import * as DateTime from "effect/DateTime";
import type { SideThreadOpenIntent } from "@supaterm/client-runtime/side-thread";
import { Button, InlineButton } from "../ui/button";
import { SideThreadsOpenContext, useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { resolveAssetUrl, useAssetUrls } from "../../assets/assetUrls";
import { observeResize } from "../../lib/observeResize";
import { useThreadTitle } from "../../state/threadTitles";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { environmentPresentations } from "../../state/presentation";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useTurnItemDetail } from "../../state/queries";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import type { MessageResolver } from "~/i18n/messages";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { V2ItemInspector, FetchedToolOutput, TurnItemDetailStatus } from "./V2ItemInspector";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ThreadNameLink } from "./ThreadNameLink";
import { SubagentNotificationLink } from "./V2LifecycleRow";
import { msg, T, useGT, useMessages, Var, select, part } from "gt-react";

const NO_TARGET = Atom.make(null);

export function useThreadReadTarget(
  entry: TimelineWorkEntry,
  sourceEnvironmentId: EnvironmentId,
  canNavigate: boolean,
) {
  const target = threadReadTarget(entry.structuredPayload, sourceEnvironmentId);
  const ref = target?.ref ?? null;
  const remote = ref !== null && ref.environmentId !== sourceEnvironmentId;
  const connectionPhase = useAtomValue(
    canNavigate && remote
      ? environmentPresentations.presentationAtom(ref.environmentId)
      : NO_TARGET,
    (environment) => environment?.connection.phase ?? null,
  );
  const connected = connectionPhase === "connected";
  const knownTitle = useThreadTitle(canNavigate ? ref : null, sourceEnvironmentId);
  if (target === null) return null;
  const { environmentId, threadId } = target.ref;
  const title = knownTitle || target.title;
  if (!title) return null;
  return {
    environmentId,
    threadId,
    sourceEnvironmentId,
    title,
    useLinkedRoute: remote && connectionPhase === null,
    checkLinkedRoute: remote && !connected,
  };
}

const THREAD_READ_STATUSES = ["inProgress", "completed", "failed", "declined", "stopped"] as const;
type ThreadReadStatus = (typeof THREAD_READ_STATUSES)[number];

// The label arrives resolved (or still English), so its status is found by resolving each one.
function threadReadStatus(
  label: string,
  entry: TimelineWorkEntry,
  resolve: MessageResolver,
): ThreadReadStatus | null {
  const payload = entry.structuredPayload;
  if (payload?.type !== "dynamic_tool") return null;
  if (supatermToolResultIndicatesFailure(payload.output)) return "failed";
  for (const resolver of [resolve, undefined]) {
    for (const status of THREAD_READ_STATUSES) {
      const presentation = resolveWorkEntryToolPresentation(
        { ...entry, toolLifecycleStatus: status },
        undefined,
        resolver,
      );
      if (presentation?.displayName === label) return status;
    }
  }
  return null;
}

export function threadReadLabel(
  label: string,
  entry: TimelineWorkEntry,
  target: ReturnType<typeof useThreadReadTarget>,
  resolve: MessageResolver,
) {
  const status = target && threadReadStatus(label, entry, resolve);
  if (!target || !status) return null;
  return {
    ...target,
    status,
    text: resolve(
      msg`${select(
        { status },
        {
          inProgress: part`Reading thread “${{ title: target.title }}”`,
          completed: part`Read thread “${{ title: target.title }}”`,
          failed: part`Failed to read thread “${{ title: target.title }}”`,
          declined: part`Declined to read thread “${{ title: target.title }}”`,
          stopped: part`Stopped reading thread “${{ title: target.title }}”`,
          other: part`Reading thread “${{ title: target.title }}”`,
        },
      )}`,
    ),
  };
}

export function ThreadReadLabel({
  label,
  linked,
}: {
  label: NonNullable<ReturnType<typeof threadReadLabel>>;
  linked: boolean;
}) {
  const links = useLinkedEnvironments(
    linked && label.checkLinkedRoute ? label.sourceEnvironmentId : null,
    linked && label.checkLinkedRoute ? label.environmentId : undefined,
  );
  const dir = textDirection(label.title);
  const linkProps = {
    className:
      "min-w-0 truncate rounded-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring",
    onClick: stopRowToggle,
    onKeyDown: stopRowToggle,
    dir,
    children: label.title,
  };
  const title = !linked ? (
    <span className="min-w-0 truncate" dir={dir}>
      {label.title}
    </span>
  ) : label.useLinkedRoute || links.has(label.environmentId) ? (
    <Link
      {...linkProps}
      to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
      params={{
        viaEnvironmentId: label.sourceEnvironmentId,
        linkedEnvironmentId: label.environmentId,
        linkedThreadId: label.threadId,
      }}
    />
  ) : (
    <Link
      {...linkProps}
      to="/$environmentId/$threadId"
      params={{ environmentId: label.environmentId, threadId: label.threadId }}
    />
  );
  return (
    <span className="flex min-w-0">
      {label.status === "completed" ? (
        <T>
          <span className="shrink-0">Read thread “</span>
          <Var>{title}</Var>
          <span className="shrink-0">”</span>
        </T>
      ) : label.status === "failed" ? (
        <T>
          <span className="shrink-0">Failed to read thread “</span>
          <Var>{title}</Var>
          <span className="shrink-0">”</span>
        </T>
      ) : label.status === "declined" ? (
        <T>
          <span className="shrink-0">Declined to read thread “</span>
          <Var>{title}</Var>
          <span className="shrink-0">”</span>
        </T>
      ) : label.status === "stopped" ? (
        <T>
          <span className="shrink-0">Stopped reading thread “</span>
          <Var>{title}</Var>
          <span className="shrink-0">”</span>
        </T>
      ) : (
        <T>
          <span className="shrink-0">Reading thread “</span>
          <Var>{title}</Var>
          <span className="shrink-0">”</span>
        </T>
      )}
    </span>
  );
}

const toolCallExpandedBodyClassName =
  "max-h-64 cursor-text overflow-auto whitespace-pre-wrap break-words font-mono text-secondary-label text-(length:--font-size-code,var(--text-2xs)) leading-relaxed select-text";

const stopRowToggle = (e: { stopPropagation: () => void }) => e.stopPropagation();

function ReasoningTraceEntry({
  entry,
  isStreaming,
}: {
  readonly entry: TimelineWorkEntry;
  readonly isStreaming: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const projected = entry.projectedItem;
  const fetches =
    projected !== undefined &&
    projected.item.type === "reasoning" &&
    turnItemNeedsDetailFetch(projected.item);
  const detail = useTurnItemDetail(
    fetches && projected !== undefined
      ? {
          environmentId: ctx.activeThreadEnvironmentId,
          threadId: projected.sourceThreadId,
          itemId: projected.sourceItemId,
          revision: turnItemDetailRevision(projected.item),
        }
      : null,
    ctx.turnItemSource?.detail,
  );
  const fetchedItem = detail.data?.item;
  const fetchedReasoning = fetchedItem?.type === "reasoning" ? fetchedItem : null;
  const text = fetchedReasoning !== null ? fetchedReasoning.text : (entry.detail ?? "");
  const pending = fetches && fetchedReasoning === null && detail.isPending;
  const unavailable = fetches && fetchedReasoning === null && detail.data?.item === null;
  const error = fetches && fetchedReasoning === null && !unavailable ? detail.error : null;
  return (
    <>
      {text ? (
        <ChatMarkdown
          className="text-foreground"
          text={text}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          isStreaming={isStreaming}
          streamingId={entry.id}
          fadeInitialBlocks={false}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onImageExpand={ctx.onImageExpand}
          lineBreaks
        />
      ) : null}
      {pending || error || unavailable ? (
        <TurnItemDetailStatus pending={pending} error={error} unavailable={unavailable} />
      ) : null}
    </>
  );
}

export function ReasoningTraceContent({ entries }: { entries: ReadonlyArray<TimelineWorkEntry> }) {
  const { isWorking, latestRunId } = use(TimelineRowActivityCtx);
  const isStreaming = (entry: TimelineWorkEntry) =>
    isWorking && entry.runId === latestRunId && entry.toolLifecycleStatus === "inProgress";
  return (
    <WorkLogDetails followLive={entries.some(isStreaming)}>
      {entries.map((entry) => (
        <ReasoningTraceEntry key={entry.id} entry={entry} isStreaming={isStreaming(entry)} />
      ))}
    </WorkLogDetails>
  );
}

type WorkEntryRowProps = {
  workEntry: TimelineWorkEntry;
  workspaceRoot: string | undefined;
  displayLabel?: string | undefined;
  groupAnchorKey?: string;
  headless?: boolean;
};

/** The threads a row names: what a notice is about, who answered, or what a tool call acted on. */
function rowRelatedThreads(
  item: OrchestrationV2TurnItem | undefined,
  environmentId: EnvironmentId,
): ReadonlyArray<OrchestrationV2ThreadReference> {
  if (item?.type === "notification") return item.threads ?? [];
  const reference =
    item?.type === "user_input_request"
      ? item.answeredBy
      : threadActionReference(item, environmentId);
  return reference ? [reference] : [];
}

export const SimpleWorkEntryRow = memo(function SimpleWorkEntryRow(props: WorkEntryRowProps) {
  const item = props.workEntry.projectedItem?.item;
  const childThreadId =
    item?.type === "notification" ? notificationChildThreadId(item.source) : undefined;
  if (item?.type !== "notification" || childThreadId === undefined) {
    return <WorkEntryLogRow {...props} />;
  }
  const ctx = use(TimelineRowCtx);
  const link = (
    <SubagentNotificationLink
      parentRef={scopeThreadRef(ctx.activeThreadEnvironmentId, item.threadId)}
      childThreadId={childThreadId}
      taskIds={item.source.kind === "delegated_task" ? item.source.taskIds : undefined}
      outcome={item.outcome}
      createdAt={props.workEntry.createdAt}
      timestampFormat={ctx.timestampFormat}
      onOpenThread={ctx.onOpenThread}
      fallback={<WorkEntryLogRow {...props} headless={false} />}
    />
  );
  return props.headless ? <WorkLogList>{link}</WorkLogList> : link;
});

function useViewedImageExpand(runId: RunId | null | undefined, groupPaths?: readonly string[]) {
  const { threadRef, workspaceRoot, onImageExpand, turnImagePaths } = use(TimelineRowCtx);
  const gt = useGT();
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  return (path: string, preview: ExpandedImagePreview) => {
    const paths = (runId ? turnImagePaths(runId) : undefined) ?? new Set(groupPaths);
    if (!threadRef || preview.images.length >= paths.size) return onImageExpand(preview);
    const { environmentId, threadId } = threadRef;
    onImageExpand(
      viewedImageGallery(paths, path, preview, (otherPath) => {
        const image = resolveViewedImageAsset(otherPath, { threadId, workspaceRoot });
        if (!image) return null;
        const name =
          image.alt.trim() || gt({ context: "fallback name of an image without alt text" })`image`;
        const resource = image.resource;
        const actionsSource = assetMediaActionsSource({
          environmentId,
          resource,
          kind: "image",
          name,
          src: null,
          workspaceRoot,
        });
        return {
          name,
          src: null,
          actionsSource,
          srcFragment: image.srcFragment,
          load: async () => {
            const connection = readPreparedConnection(environmentId);
            if (!connection) return null;
            const result = await createUrl({ environmentId, input: { resource } });
            if (result._tag === "Failure") return null;
            const url = resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl);
            if (!url) return null;
            const src = url + image.srcFragment;
            return { name, src, actionsSource: { ...actionsSource, src } };
          },
        };
      }),
    );
  };
}

export function ViewedImageThumbnails({
  paths,
  runId,
  pendingPaths,
  live,
}: {
  paths: readonly string[];
  runId?: RunId | null | undefined;
  pendingPaths?: readonly string[] | undefined;
  live?: boolean;
}) {
  const { threadRef, workspaceRoot } = use(TimelineRowCtx);
  const expandImage = useViewedImageExpand(runId, paths);
  const gt = useGT();
  if (!threadRef) return null;
  return (
    <div className="ms-auto flex max-w-[min(45%,11rem)] shrink-0 flex-row-reverse overflow-x-auto [scrollbar-width:none]">
      <div className="flex shrink-0 gap-1 py-0.5" data-image-gallery>
        {paths.map((path) => {
          const image = resolveViewedImageAsset(path, {
            threadId: threadRef.threadId,
            workspaceRoot,
          });
          return image ? (
            <ChatMarkdownAssetImage
              key={path}
              environmentId={threadRef.environmentId}
              resource={image.resource}
              alt={image.alt}
              srcFragment={image.srcFragment}
              workspaceRoot={workspaceRoot}
              thumbnail
              style={{ width: "auto", height: "1.5rem", minWidth: "1.5rem", maxWidth: "4rem" }}
              className={cn(
                "shrink-0 rounded-sm bg-muted/60 object-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                live &&
                  "motion-safe:transition-[opacity,scale] motion-safe:duration-200 motion-safe:ease-out motion-safe:starting:scale-90 motion-safe:starting:opacity-0",
              )}
              onImageExpand={(preview) => expandImage(path, preview)}
            />
          ) : null;
        })}
        {pendingPaths?.map((path) => (
          <span
            key={path}
            role="status"
            aria-label={gt`Loading image`}
            className="h-6 w-10 shrink-0 rounded-sm border border-border/40 bg-muted/60"
          />
        ))}
      </div>
    </div>
  );
}

function WorkEntryLogRow(props: WorkEntryRowProps) {
  const messages = useMessages();
  const gt = useGT();
  const { workEntry, workspaceRoot, displayLabel, groupAnchorKey, headless } = props;
  const serverIcon = useMcpServerIcon(workEntry.toolSource?.key);
  const ctx = use(TimelineRowCtx);
  const { threadRef, timestampFormat } = ctx;
  const { retryableWorkspacePreparationRunIds, onRetryWorkspacePreparation } = ctx;
  const threadTarget = useThreadReadTarget(
    workEntry,
    ctx.activeThreadEnvironmentId,
    ctx.threadRef !== null,
  );
  const openThread = ctx.onOpenThread;
  const createdThread =
    workEntry.projectedItem?.item.type === "thread_created"
      ? workEntry.projectedItem.item
      : undefined;
  const notifiedSubagentThreadId =
    workEntry.projectedItem?.item.type === "notification"
      ? notificationChildThreadId(workEntry.projectedItem.item.source)
      : undefined;
  const canOpenThreads = use(SideThreadsOpenContext) && ctx.onOpenThread !== null;
  const relatedThreads = canOpenThreads
    ? rowRelatedThreads(workEntry.projectedItem?.item, ctx.activeThreadEnvironmentId)
    : [];
  const groupView = use(WorkGroupViewCtx);
  const expandedEntries =
    groupView?.state.expandedEntries ?? ctx.workGroupViewState.expandedEntries;
  const [expanded, setExpanded] = useState(() => expandedEntries.has(workEntry.id));
  const syncLayout = useSyncLayout();
  const labelRef = useRef<HTMLSpanElement>(null);
  const [labelCutOff, setLabelCutOff] = useState(false);
  const toggleExpanded = () => {
    const next = !expanded;
    if (groupView) groupView.onToggleEntry(workEntry.id, !next);
    else if (groupAnchorKey !== undefined) ctx.onToggleWorkEntry(groupAnchorKey, !next);
    if (next) expandedEntries.add(workEntry.id);
    else expandedEntries.delete(workEntry.id);
    if (!next && workEntry.projectedItem?.item.type === "file_change") setLabelCutOff(false);
    setExpanded(next);
    syncLayout();
  };
  const isReasoning = workEntry.itemType === "reasoning";
  const questionHeading = workEntry.questionAnswer
    ? getQuestionTextPreview(workEntry.questionAnswer)
    : "";
  const display =
    displayLabel === undefined
      ? workEntryDisplay(workEntry, workspaceRoot, messages)
      : { text: displayLabel };
  const showsReasoningHeading = isReasoning && expanded;
  const item = workEntry.projectedItem?.item;
  const previewText = showsReasoningHeading
    ? workEntry.toolLifecycleStatus === "inProgress"
      ? gt`Thinking`
      : gt`Thought`
    : questionHeading || display.text;
  const { path: labelPath, tail: pathTail } =
    showsReasoningHeading || questionHeading ? {} : display;
  const pathStart = previewText.indexOf(labelPath ?? "");
  const thoughtPreview =
    isReasoning && !expanded ? sliceThoughtPreviewSource(workEntry.detail ?? previewText) : null;
  const labelOnly = item !== undefined && inspectorRepeatsLabel(item, previewText);
  const opensFileName = expanded && item?.type === "file_change";
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- only layout knows whether the label fits on one line
  useLayoutEffect(() => {
    const label = labelRef.current;
    const measures = labelOnly ? !expanded : opensFileName && !labelCutOff;
    if (!label || !measures || !previewText) return;
    const measure = () => setLabelCutOff(label.scrollWidth > label.clientWidth);
    measure();
    return observeResize(label, measure);
  }, [labelOnly, expanded, opensFileName, labelCutOff, previewText]);
  const labelUncut = expanded && (labelOnly || (opensFileName && labelCutOff));
  // Only a notice's summary names its threads; a question can repeat a thread's title by chance.
  const threadNames =
    item?.type === "notification"
      ? splitThreadNames(previewText, relatedThreads)
      : { parts: [previewText], unnamed: relatedThreads };
  // Every name in the label is a link, so none may be cut off.
  const wrapLabel = labelUncut || threadNames.parts.length > 1;
  const selectableLabel = labelUncut || opensFileName;
  const commandNotice =
    !wrapLabel && item?.type === "notification" && item.summary === previewText
      ? commandNotificationLabel(item)
      : undefined;
  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  if (pendingApproval) return <TimelinePendingApprovalRow approval={pendingApproval} />;
  const notice = workEntry.structuredPayload;
  // The sign-in that finishes a server an agent added for the user; other notices stay rows.
  if (
    notice?.type === "system_notice" &&
    notice.mcpSignIn?.requested === true &&
    notice.providerThreadId !== null
  ) {
    return (
      <McpSignInCard
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={notice.threadId}
        providerThreadId={notice.providerThreadId}
        server={notice.mcpSignIn.server}
        noticeAt={DateTime.toEpochMillis(notice.updatedAt)}
      />
    );
  }
  if (item?.type === "error" && item.status === "failed") {
    const warning = item.failure.class === "usage_limit";
    const resetAt = item.failure.resetAt;
    const verificationUrl = item.failure.verificationUrl;
    // The reset time is the viewer's local time; naming the zone keeps it
    // unambiguous. Both read the zone now, since the device's can change.
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const resetTime = resetAt
      ? `${formatUpcomingTimestamp(resetAt, timestampFormat, undefined, timeZone, messages)} (${timeZone})`
      : null;
    const label = warning
      ? resetTime
        ? gt`Usage limit reached. Retry after ${{ resetTime }}.`
        : gt`Usage limit reached.`
      : workEntry.label;
    const retryRunId =
      item.runId !== null &&
      retryableWorkspacePreparationRunIds.has(item.runId) &&
      item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE
        ? item.runId
        : null;
    return (
      <WorkLogRow
        data-v2-item-type="error"
        data-v2-item-visibility={workEntry.projectedItem?.visibility}
        wrapLabel
        icon={
          <CircleAlertIcon
            className={cn("size-4", warning ? "text-warning" : "text-destructive")}
          />
        }
        label={
          <span
            className={cn(
              "text-sm font-medium",
              warning ? "text-warning-foreground" : "text-destructive-foreground",
            )}
          >
            {label}
          </span>
        }
        trailing={
          <TimelineRowTimestamp
            createdAt={workEntry.createdAt}
            timestampFormat={timestampFormat}
            alwaysVisible
          />
        }
      >
        {!warning ? (
          <p className="ms-7.5 whitespace-pre-wrap break-words py-1 text-sm leading-relaxed text-foreground/80">
            {item.failure.message}
          </p>
        ) : null}
        {verificationUrl !== undefined ? (
          <div className="ms-7.5 pb-1">
            <Button
              size="xs"
              variant="outline"
              render={<a href={verificationUrl} target="_blank" rel="noopener noreferrer" />}
            >
              <T>Verify Google account</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
          </div>
        ) : null}
        {retryRunId !== null && onRetryWorkspacePreparation ? (
          <div className="ms-7.5 pb-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onRetryWorkspacePreparation(retryRunId)}
            >
              <RotateCcwIcon aria-hidden />
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
      </WorkLogRow>
    );
  }
  const toneIconClassName = workToneIcon(workEntry.tone).className;
  const showWarningIndicator = workEntry.sourceActivityKind === "runtime.warning";
  const showFailedIndicator =
    !showWarningIndicator && workEntryDisplayIndicatesToolFailure(workEntry);
  const showDestructiveRowStyle =
    !showWarningIndicator &&
    showFailedIndicator &&
    (workEntrySignalsSevereFailure(workEntry) || !workLogEntryIsToolLike(workEntry));
  const entryIconName =
    showWarningIndicator || showDestructiveRowStyle
      ? "circle-alert"
      : item?.type === "approval_request"
        ? "shield"
        : workEntryIconName(workEntry);
  const entryToolIcon =
    showWarningIndicator || showDestructiveRowStyle
      ? undefined
      : (workEntry.toolIcon ?? workEntry.toolSource?.icon ?? serverIcon);
  const answerPreview = workEntry.questionAnswer
    ? getQuestionAnswerHistory(
        workEntry.questionAnswer,
        userInputRequestQuestions(workEntry.structuredPayload),
        messages,
      ).preview
    : null;
  const viewedImagePath = workEntryViewedImagePath(workEntry);
  const payload = workEntry.structuredPayload;
  const mcpSignIn =
    payload?.type === "system_notice" &&
    payload.mcpSignIn !== undefined &&
    payload.providerThreadId !== null ? (
      <McpSignInAction
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={payload.threadId}
        providerThreadId={payload.providerThreadId}
        server={payload.mcpSignIn.server}
        noticeAt={DateTime.toEpochMillis(payload.updatedAt)}
      />
    ) : null;
  const skill =
    payload?.type === "dynamic_tool"
      ? claudeSkillInvocation(payload.toolName, payload.input)
      : undefined;
  const fileRead = toolGroupAction(workEntry) === "read";
  const plainOutput = fileRead
    ? workEntryReadOutput(workEntry, workspaceRoot)
    : skill
      ? (skill.args ?? null)
      : undefined;
  const viewedImage =
    viewedImagePath && threadRef
      ? resolveViewedImageAsset(viewedImagePath, {
          threadId: threadRef.threadId,
          workspaceRoot,
        })
      : null;
  const canExpand =
    previewText.trim().length > 0 ||
    (workEntry.itemType === "dynamic_tool" && workEntry.toolData !== undefined) ||
    Boolean(
      workEntryRawCommand(workEntry) ||
      workEntry.command?.trim() ||
      workEntry.detail?.trim() ||
      workEntry.changedFiles?.length ||
      viewedImage,
    );
  const showsPlainToolOutput =
    plainOutput !== undefined &&
    item !== undefined &&
    (turnItemNeedsDetailFetch(item) ||
      (fileRead && item.type === "dynamic_tool" && item.output != null));
  const canExpandProjectedItem = labelOnly
    ? expanded || labelCutOff
    : plainOutput !== undefined
      ? Boolean(plainOutput || viewedImage || workEntry.questionAnswer || showsPlainToolOutput)
      : item === undefined
        ? canExpand
        : isReasoning
          ? Boolean(
              workEntry.detail?.trim() || (item.type === "reasoning" && item.textOmitted === true),
            )
          : Boolean(viewedImage || workEntry.questionAnswer || inspectorHasDetail(item));
  const iconWrapperClass = cn(
    "flex size-4 items-center justify-center",
    showWarningIndicator
      ? "text-warning"
      : showDestructiveRowStyle
        ? "text-destructive"
        : showFailedIndicator
          ? failedToolIconClassName
          : workEntry.tone === "tool"
            ? "text-icon-muted"
            : toneIconClassName,
  );
  const headingClass = showWarningIndicator
    ? "font-medium text-warning-foreground"
    : showDestructiveRowStyle
      ? "font-medium text-destructive-foreground"
      : !canExpandProjectedItem && !workLogEntryIsToolLike(workEntry)
        ? "text-foreground/80"
        : undefined;
  const threadLabel = isReasoning
    ? null
    : threadReadLabel(previewText, workEntry, threadTarget, messages);
  const accessiblePreview = [threadLabel?.text ?? previewText, answerPreview]
    .filter(Boolean)
    .join(": ");
  const accessibleDisplayText = showFailedIndicator
    ? gt`${{ label: accessiblePreview }}, tool call failed`
    : accessiblePreview;
  const threadLink = (reference: OrchestrationV2ThreadReference) => (
    <ThreadNameLink
      key={`${reference.environmentId ?? ""}:${reference.threadId}`}
      environmentId={ctx.activeThreadEnvironmentId}
      reference={reference}
      onOpenThread={ctx.onOpenThread}
    />
  );
  const rowToggleProps = canExpandProjectedItem
    ? {
        role: "button" as const,
        tabIndex: 0 as const,
        "aria-label": accessibleDisplayText,
        "aria-expanded": expanded,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggleExpanded();
          }
        },
      }
    : undefined;
  const details = canExpandProjectedItem ? (
    <WorkEntryLogDetails
      workEntry={workEntry}
      workspaceRoot={workspaceRoot}
      previewText={previewText}
      plainOutput={plainOutput}
      fileRead={fileRead}
      showsPlainToolOutput={showsPlainToolOutput}
      viewedImage={viewedImage}
      viewedImagePath={viewedImagePath}
      labelOnly={labelOnly}
    />
  ) : null;

  const headerShowsWholeLine =
    threadNames.parts.length === 1 &&
    threadNames.unnamed.length === 0 &&
    (threadLabel === null || ctx.threadRef === null) &&
    mcpSignIn === null &&
    !workEntry.questionAnswer &&
    !(openThread && (createdThread || notifiedSubagentThreadId)) &&
    !showFailedIndicator &&
    !showWarningIndicator;

  if (headless && headerShowsWholeLine && !labelOnly && details) {
    return (
      <div
        className="min-w-0 px-0.5"
        data-work-entry-id={workEntry.id}
        data-v2-item-type={workEntry.projectedItem?.item.type}
        data-v2-item-visibility={workEntry.projectedItem?.visibility}
      >
        {details}
      </div>
    );
  }

  const row = (
    <WorkLogRow
      data-work-entry-id={workEntry.id}
      data-v2-item-type={workEntry.projectedItem?.item.type}
      data-v2-item-visibility={workEntry.projectedItem?.visibility}
      onClick={
        canExpandProjectedItem
          ? (event) => {
              const selection = selectableLabel
                ? event.currentTarget.ownerDocument.defaultView?.getSelection()
                : null;
              if (
                selection &&
                !selection.isCollapsed &&
                labelRef.current?.contains(selection.anchorNode) &&
                selection.containsNode(event.target as Node, true)
              ) {
                event.stopPropagation();
                return;
              }
              toggleExpanded();
            }
          : undefined
      }
      toggle={rowToggleProps}
      wrapLabel={wrapLabel}
      icon={
        <span
          className={iconWrapperClass}
          role={showFailedIndicator ? "img" : undefined}
          aria-label={showFailedIndicator ? gt`Tool call failed` : undefined}
        >
          <ToolActivityIconView
            icon={entryToolIcon}
            fallbackName={entryIconName}
            className="block size-4 shrink-0 stroke-2"
            muted
          />
        </span>
      }
      label={
        <div className="min-w-0 flex-1 overflow-hidden">
          <p className="flex min-w-0 w-full items-baseline gap-1.5 text-sm leading-relaxed">
            <span
              ref={commandNotice ? undefined : labelRef}
              className={cn(
                answerPreview || mcpSignIn ? "min-w-0" : "min-w-0 flex-1",
                wrapLabel
                  ? "whitespace-pre-wrap wrap-anywhere"
                  : commandNotice
                    ? "flex"
                    : "truncate",
                selectableLabel && "select-text!",
                headingClass,
              )}
              dir={thoughtPreview === null ? undefined : thoughtPreviewDirection(thoughtPreview)}
            >
              {thoughtPreview !== null ? (
                <ChatMarkdown
                  inline
                  text={thoughtPreview}
                  cwd={ctx.markdownCwd}
                  parseRawHtml={false}
                  extraRemarkPlugins={
                    workEntry.toolLifecycleStatus === "inProgress"
                      ? thoughtPreviewPlugins(gt`Thinking`)
                      : thoughtPreviewPlugins(gt`Thought`)
                  }
                />
              ) : commandNotice ? (
                <>
                  <span ref={labelRef} className="truncate">
                    {commandNotice.label}
                  </span>
                  <span className="shrink-0">{commandNotice.suffix}</span>
                </>
              ) : threadLabel ? (
                <ThreadReadLabel label={threadLabel} linked={ctx.threadRef !== null} />
              ) : labelPath !== undefined && pathTail !== undefined ? (
                <span className="flex min-w-0 items-baseline">
                  <span className="shrink-0 whitespace-pre!">
                    {previewText.slice(0, pathStart)}
                  </span>
                  <MiddleTruncate dir="ltr" value={labelPath} tail={pathTail} />
                  <span className="shrink-0 whitespace-pre!">
                    {previewText.slice(pathStart + labelPath.length)}
                  </span>
                </span>
              ) : (
                threadNames.parts.map((part) =>
                  typeof part === "string" ? part : threadLink(part),
                )
              )}
            </span>
            {answerPreview ? (
              <span
                dir="auto"
                className={cn(
                  "min-w-0 truncate",
                  expanded ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {answerPreview}
              </span>
            ) : null}
            {mcpSignIn}
          </p>
        </div>
      }
      beside={
        threadNames.unnamed.length === 0
          ? undefined
          : threadNames.unnamed.map((reference) => (
              <span
                key={`${reference.environmentId ?? ""}:${reference.threadId}`}
                className="flex max-w-full min-w-0"
              >
                {item?.type === "user_input_request" ? (
                  <span className="flex min-w-0 gap-1 text-muted-foreground">
                    <T context="the thread's name follows">
                      <span className="shrink-0">answered by</span>{" "}
                      <Var>{threadLink(reference)}</Var>
                    </T>
                  </span>
                ) : (
                  threadLink(reference)
                )}
              </span>
            ))
      }
      trailing={
        <>
          {/* Notices skip the timestamp so hovering never moves Sign in. */}
          {item?.type !== "system_notice" ? (
            <TimelineRowTimestamp
              createdAt={workEntry.createdAt}
              timestampFormat={timestampFormat}
              className="leading-6"
            />
          ) : null}
          {createdThread && openThread ? (
            <button
              type="button"
              className="shrink-0 rounded-sm text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={
                createdThread.title != null
                  ? gt`Open ${{ title: createdThread.title }}`
                  : gt`Open created thread`
              }
              onClick={(event) => {
                event.stopPropagation();
                openThread(createdThread.targetThreadId);
              }}
              onKeyDown={stopRowToggle}
            >
              <T>Open chat</T>
            </button>
          ) : null}
          {notifiedSubagentThreadId && openThread ? (
            <NotifiedSubagentOpenButton
              threadId={notifiedSubagentThreadId}
              onOpenThread={openThread}
              onKeyDown={stopRowToggle}
            />
          ) : null}
          {showFailedIndicator && !showDestructiveRowStyle && entryToolIcon !== undefined ? (
            <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
          ) : null}
          {canExpandProjectedItem ? (
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center text-icon-muted opacity-70",
                wrapLabel && "mt-1",
                !expanded &&
                  "opacity-0 transition-opacity group-hover/timeline-row:opacity-70 group-focus-within/timeline-row:opacity-70 pointer-coarse:opacity-70",
              )}
            >
              <DisclosureChevron open={expanded} />
            </span>
          ) : null}
        </>
      }
    >
      {details ? (
        <Collapsible open={expanded}>
          <CollapsiblePanel>{details}</CollapsiblePanel>
        </Collapsible>
      ) : null}
      {(expanded || ctx.findActive) && workEntry.questionAnswer ? (
        <QuestionAnswerHistory
          answer={workEntry.questionAnswer}
          questions={userInputRequestQuestions(workEntry.structuredPayload)}
          hidden={!expanded}
          revealRef={findRevealRef(() => {
            if (!expanded) toggleExpanded();
          })}
        />
      ) : null}
    </WorkLogRow>
  );
  return headless ? <WorkLogList>{row}</WorkLogList> : row;
}

const inspectorDetailsKind = (itemType: OrchestrationV2TurnItem["type"] | undefined) =>
  itemType === "file_change" ? "compact-panel" : itemType === "todo_list" ? "text" : "panel";

function WorkEntryLogDetails({
  workEntry,
  workspaceRoot,
  previewText,
  plainOutput,
  fileRead,
  showsPlainToolOutput,
  viewedImage,
  viewedImagePath,
  labelOnly,
}: {
  workEntry: TimelineWorkEntry;
  workspaceRoot: string | undefined;
  previewText: string;
  plainOutput: string | null | undefined;
  fileRead: boolean;
  showsPlainToolOutput: boolean;
  viewedImage: ViewedImageAsset | null;
  viewedImagePath: string | null;
  labelOnly: boolean;
}) {
  const m = useMessages();
  const ctx = use(TimelineRowCtx);
  const expandViewedImage = useViewedImageExpand(
    workEntry.runId,
    use(WorkGroupViewCtx)?.viewedImagePaths,
  );
  const isReasoning = workEntry.itemType === "reasoning";
  const expandedBody =
    isReasoning || (plainOutput === undefined && workEntry.projectedItem !== undefined)
      ? null
      : plainOutput !== undefined
        ? plainOutput
        : buildToolCallExpandedBody(
            workEntry,
            workspaceRoot,
            previewText,
            viewedImage ? viewedImagePath : null,
            m,
          );
  const plainBody = expandedBody ? (
    <pre aria-keyshortcuts="Space Shift+Space" className={toolCallExpandedBodyClassName}>
      {expandedBody}
    </pre>
  ) : null;
  return (
    // A formatting context keeps child margins inside the measured panel height.
    <div className="flow-root">
      {viewedImage && viewedImagePath && ctx.threadRef ? (
        <WorkLogDetails kind="media">
          <ChatMarkdownAssetImage
            environmentId={ctx.threadRef.environmentId}
            resource={viewedImage.resource}
            alt={viewedImage.alt}
            srcFragment={viewedImage.srcFragment}
            knownSize={workEntryViewedImageDimensions(workEntry)}
            workspaceRoot={workspaceRoot}
            maxHeightRem={16}
            onImageExpand={(preview) => expandViewedImage(viewedImagePath, preview)}
          />
        </WorkLogDetails>
      ) : null}
      {isReasoning ? <ReasoningTraceContent entries={[workEntry]} /> : null}
      {!isReasoning &&
      !labelOnly &&
      !workEntry.questionAnswer &&
      (expandedBody ||
        showsPlainToolOutput ||
        (workEntry.projectedItem && plainOutput === undefined)) ? (
        <WorkLogDetails kind={inspectorDetailsKind(workEntry.projectedItem?.item.type)}>
          {workEntry.projectedItem && plainOutput === undefined ? (
            <V2ItemInspector
              projectedItem={workEntry.projectedItem}
              environmentId={ctx.activeThreadEnvironmentId}
              source={ctx.turnItemSource}
              cwd={ctx.markdownCwd}
              workspaceRoot={workspaceRoot}
              onOpenToolDiff={ctx.onOpenToolDiff}
              onImageExpand={ctx.onImageExpand}
              rowLabel={previewText}
            />
          ) : showsPlainToolOutput && workEntry.projectedItem ? (
            <FetchedToolOutput
              projectedItem={workEntry.projectedItem}
              environmentId={ctx.activeThreadEnvironmentId}
              fileRead={fileRead}
              cwd={ctx.markdownCwd ?? workspaceRoot}
              workspaceRoot={workspaceRoot}
              fallbackBody={plainBody}
              onImageExpand={ctx.onImageExpand}
              source={ctx.turnItemSource}
              showsViewedImage={Boolean(viewedImage)}
            />
          ) : (
            plainBody
          )}
        </WorkLogDetails>
      ) : null}
    </div>
  );
}

function QuestionAnswerHistory({
  answer,
  questions,
  hidden,
  revealRef,
}: {
  answer: import("@supaterm/contracts/providerPolicy").UserInputAttachmentAnswerPayload;
  questions: ReturnType<typeof userInputRequestQuestions>;
  hidden: boolean;
  revealRef: ReturnType<typeof findRevealRef>;
}) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const { entries } = getQuestionAnswerHistory(answer, questions, useMessages());
  const attachments = Object.values(answer.attachmentsByQuestionId).flat();
  const resources = attachments.map((attachment) => ({
    _tag: "attachment" as const,
    attachmentId: attachment.id,
  }));
  const urls = useAssetUrls(activeThreadEnvironmentId, resources);
  return (
    // Mounted while find is open so a collapsed card's matches exist; `beforematch` does not bubble.
    <div
      ref={revealRef}
      hidden={hidden}
      className="ms-7.5 mt-2 space-y-2"
      onClick={stopRowToggle}
      data-thread-find-text="true"
    >
      {entries.map((entry) => {
        const question = answer.questionTextById?.[entry.id] ?? entry.question;
        return (
          <div key={entry.id} className="space-y-1">
            {question ? (
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">{question}</p>
            ) : null}
            {entry.text ? (
              <p className="ms-3 whitespace-pre-wrap text-sm text-muted-foreground">{entry.text}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {entry.attachments.map((attachment) => {
                const url = urls[attachments.indexOf(attachment)];
                return (
                  <a
                    key={attachment.id}
                    href={url ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="max-w-full text-sm underline"
                  >
                    {attachment.type === "image" && url ? (
                      <img
                        src={url}
                        alt={attachment.name}
                        className="h-20 max-w-32 rounded object-contain"
                      />
                    ) : (
                      attachment.name
                    )}
                  </a>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NotifiedSubagentOpenButton(props: {
  readonly threadId: ThreadId;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const handlers = trigger((intent) => props.onOpenThread(props.threadId, undefined, intent));
  return (
    <InlineButton
      aria-label={gt`Open subagent thread`}
      {...handlers}
      onClick={(event) => {
        event.stopPropagation();
        handlers.onClick?.(event);
      }}
      onKeyDown={(event) => {
        props.onKeyDown(event);
        handlers.onKeyDown?.(event);
      }}
    >
      <T>Open subagent</T>
    </InlineButton>
  );
}
