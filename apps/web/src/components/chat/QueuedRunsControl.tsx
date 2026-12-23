import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { errorDisplayMessage, thrownErrorMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  isQueuedMessageAlreadyNext,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  deriveThreadQueueWorkflowState,
  QUEUED_MESSAGE_ALREADY_NEXT,
  queuedRunMoves,
} from "@supaterm/client-runtime/state/thread-workflows";
import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
} from "@supaterm/shared/assistantCitations";
import { isSlashCommand } from "@supaterm/shared/composerTrigger";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@supaterm/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@supaterm/shared/composerMentionTokens";
import {
  parseGoalCommand,
  type ChatAttachment as ContractChatAttachment,
  type EnvironmentId,
  type KeybindingShortcut,
  type MessageId,
  type RunId,
  type ThreadId,
} from "@supaterm/contracts";
import { resolveUserMessagePresentation } from "@supaterm/client-runtime/user-message";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  MessagesSquareIcon,
  PencilIcon,
  XIcon,
} from "@supaterm/icons";
import * as DateTime from "effect/DateTime";
import { useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { AnimatedHeight } from "../AnimatedHeight";
import { threadEnvironment } from "../../state/threads";
import { useQuietThreadProjection, useQuietThreadShellSelector } from "../../state/entities";
import { useEnvironmentLabel } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { isImageAttachment, type ChatImageAttachment } from "../../types";
import { cn } from "~/lib/utils";
import { markdownProseDirection } from "~/textDirection";
import { InlineConfirmButton } from "../InlineConfirm";
import { trimMessageText } from "@supaterm/shared/messageText";
import { formatShortcutKeyParts, formatShortcutLabel } from "../../keybindings";
import { Button, InlineButton } from "../ui/button";
import { Kbd, KbdGroup } from "../ui/kbd";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipShortcutLabel } from "../ui/tooltip";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import { AssistantCitationChip } from "./AssistantCitationChip";
import { GuestMessageName } from "./guestMessageStyle";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import { FoldedMessageHeader, useScheduledTaskTitle } from "./TimelineUserMessageRow";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { useDiscardExits } from "./useDiscardExits";
import { T, useGT, msg, useMessages, plural, part } from "gt-react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";

export interface EditQueuedRunRequest {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ContractChatAttachment>;
}

// A longer queue shows its first messages and a button that shows the rest.
const QUEUE_VISIBLE_ROWS = 3;
const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title.trim();

export interface QueuedRunsControlHandle {
  steerNext: (repeat: boolean) => boolean;
  editLatest: (repeat: boolean) => boolean;
}

type ThreadQueueProjection = Parameters<typeof deriveThreadQueueWorkflowState>[0];

function queuedImageResources(projection: ThreadQueueProjection | undefined) {
  if (!projection) return [];
  return deriveThreadQueueWorkflowState(projection).queuedRuns.flatMap(({ attachments }) =>
    attachments.flatMap((attachment) =>
      isImageAttachment(attachment)
        ? [{ _tag: "attachment" as const, attachmentId: attachment.id }]
        : [],
    ),
  );
}

export function QueuedRunsControl({
  ref,
  ...props
}: {
  readonly ref?: Ref<QueuedRunsControlHandle>;
  readonly canOperateThread: boolean;
  readonly steerShortcut?: KeybindingShortcut | null;
  readonly editShortcutLabel?: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The server advertises `deferredSteering`, so a queued message can steer a turn in setup. */
  readonly deferredSteering: boolean;
  readonly editingRunId: RunId | null;
  readonly isSavingEdit?: boolean;
  readonly workspaceMissing?: boolean;
  /** Set while something else holds the composer, such as an open question. */
  readonly editBlockedReason: string | null;
  readonly onEditQueuedRun: (request: EditQueuedRunRequest) => void;
  readonly onCancelEdit: () => void;
  readonly onDiscard: (exit: Promise<boolean>) => void;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const steerShortcutLabel = props.steerShortcut ? formatShortcutLabel(props.steerShortcut) : null;
  const steerShortcutKeyParts = props.steerShortcut
    ? formatShortcutKeyParts(props.steerShortcut)
    : null;
  const projection = useQuietThreadProjection(
    scopeThreadRef(props.environmentId, props.threadId),
  )?.projection;
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun);
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue);
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun);
  const [showAll, setShowAll] = useState(false);
  const queueListId = useId();
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const steerInFlightRef = useRef(false);
  const queuedImageAttachmentResources = queuedImageResources(projection);
  const queuedImageAttachmentUrls = useAssetUrls(
    props.environmentId,
    queuedImageAttachmentResources,
  );
  const workflow = projection
    ? deriveThreadQueueWorkflowState(
        projection,
        { deferredSteering: props.deferredSteering },
        messages,
      )
    : null;
  const queued = workflow?.queuedRuns ?? [];
  const activeRun = workflow?.activeRun ?? null;
  const canSendRun = (startsOwnTurn: boolean, stopBlocksPromotion = false) =>
    !props.workspaceMissing &&
    (workflow?.canSendNow === true ||
      (workflow?.canPromoteToSteer === true &&
        !stopBlocksPromotion &&
        (!startsOwnTurn || workflow.promoteSkipsCompaction === true)));
  const queuedImageUrlById = new Map(
    queuedImageAttachmentUrls.flatMap((url, index) => {
      const resource = queuedImageAttachmentResources[index];
      return url && resource ? [[resource.attachmentId, url] as const] : [];
    }),
  );
  const items = queued.map(
    (
      { run, text, attachments, context, message, startsOwnTurn, stopBlocksPromotion },
      serverIndex,
    ) => ({
      serverIndex,
      message,
      runId: run.id,
      messageId: run.userMessageId,
      startsOwnTurn,
      stopBlocksPromotion,
      text,
      // A guest's message keeps the guest's words; the owner can cancel it, not rewrite it.
      editable: context?.guest === undefined,
      attachments,
      thumbnails: attachments.filter(isImageAttachment).map<ChatImageAttachment>((attachment) => {
        const previewUrl = queuedImageUrlById.get(attachment.id);
        return {
          ...attachment,
          type: "image",
          ...(previewUrl ? { previewUrl } : {}),
        };
      }),
    }),
  );

  const sendQueuedMessage = async (queuedRunId: RunId) => {
    const startsOwnTurn = queued.some(
      (entry) => entry.run.id === queuedRunId && entry.startsOwnTurn,
    );
    if (!canSendRun(startsOwnTurn) || steerInFlightRef.current) return;
    steerInFlightRef.current = true;
    setBusyRunId(queuedRunId);
    const result = workflow?.canSendNow
      ? await resume({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, runId: queuedRunId },
        })
      : activeRun !== null
        ? await promote({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, queuedRunId, targetRunId: activeRun.id },
          })
        : null;
    steerInFlightRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      if (isQueuedMessageAlreadyNext(error)) {
        toastManager.add({
          id: `queued-message-next:${queuedRunId}`,
          type: "info",
          title: messages(QUEUED_MESSAGE_ALREADY_NEXT.title),
          description: messages(QUEUED_MESSAGE_ALREADY_NEXT.description),
        });
        return;
      }
      toastManager.add({
        type: "error",
        title: messages(msg("Could not send queued message")),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : messages(msg("An error occurred.")),
      });
    }
  };

  const collapsible = items.length > QUEUE_VISIBLE_ROWS;
  const visibleItems = collapsible && !showAll ? items.slice(0, QUEUE_VISIBLE_ROWS - 1) : items;
  const { listRef: queueListRef, ...exits } = useDiscardExits(
    items,
    visibleItems,
    (item) => item.runId,
  );
  const { actionable } = exits;

  useImperativeHandle(ref, () => ({
    steerNext(repeat) {
      const next = actionable[0];
      if (!next) return false;
      // Keep the chord whenever a queued head exists, even if blocked or being edited,
      // so it cannot fall through to submit the composer draft or insert a line break.
      if (
        next.runId === props.editingRunId ||
        !canSendRun(next.startsOwnTurn, next.stopBlocksPromotion)
      ) {
        return true;
      }
      if (!repeat && busyRunId === null) void sendQueuedMessage(next.runId);
      return true;
    },
    editLatest(repeat) {
      const latest = actionable.at(-1);
      if (!latest || !latest.editable || props.editBlockedReason !== null) return false;
      if (!repeat && busyRunId === null && props.isSavingEdit !== true) {
        setShowAll(true);
        props.onEditQueuedRun({
          runId: latest.runId,
          messageId: latest.messageId,
          text: latest.text,
          attachments: latest.attachments,
        });
      }
      return true;
    },
  }));

  if (exits.items.length === 0) return null;

  const move = async (runId: RunId, beforeRunId: RunId | null, expand: boolean) => {
    if (expand) setShowAll(true);
    setBusyRunId(runId);
    const result = await reorder({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId, beforeRunId },
    });
    setBusyRunId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          messages(msg("An error occurred.")),
      });
    }
  };

  const cancelRun = async (runId: RunId) => {
    setBusyRunId(runId);
    const result = await cancel({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId },
    });
    setBusyRunId(null);
    return result._tag !== "Failure";
  };

  return (
    <section
      aria-label={gt`${plural(
        { count: actionable.length },
        {
          one: part`${{ count: actionable.length }} queued message`,
          other: part`${{ count: actionable.length }} queued messages`,
        },
      )}`}
      data-thread-queue="true"
      data-ending-style={actionable.length === 0 ? "" : undefined}
      inert={actionable.length === 0 || undefined}
      // Anchors the sr-only live region; unanchored, it escapes the timeline scroller and makes the chat column scroll.
      className="relative mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 pb-4 transition-[padding-bottom] duration-200 ease-drawer motion-reduce:transition-none data-ending-style:pb-0"
    >
      <span className="sr-only" aria-live="polite">
        {gt`${plural(
          { count: actionable.length },
          {
            one: part`${{ count: actionable.length }} queued`,
            other: part`${{ count: actionable.length }} queued`,
          },
        )}`}
      </span>
      <AnimatedHeight animateKey={showAll}>
        <ol ref={queueListRef} className="flex flex-col items-end gap-3" id={queueListId}>
          {exits.items.map((item) => {
            const position = actionable.indexOf(item);
            const lastCollapsedRow = visibleItems !== items && item === visibleItems.at(-1);
            const previewText = isAttachmentOnlyBootstrapPrompt(item.text)
              ? ""
              : trimMessageText(
                  composerFileLinksToPlainText(
                    replaceComposerContextReferences(item.text, (reference) => reference.label),
                  ),
                );
            const isEditing = item.runId === props.editingRunId;
            // The server decides on the agent's text, and a goal command can stop the turn.
            const sentText = {
              text: item.message?.text ?? item.text,
              attachments: item.attachments,
            };
            const movesCommandFirst =
              isSlashCommand(sentText) && parseGoalCommand(sentText) === null;
            return (
              <li
                key={item.runId}
                aria-label={gt`Queued message ${{ position: position + 1 }} of ${{ total: actionable.length }}, not sent`}
                aria-posinset={position + 1}
                aria-setsize={actionable.length}
                aria-current={isEditing ? "true" : undefined}
                {...exits.presence(item.runId)}
                className="group/queued grid w-full origin-top-right grid-cols-1 grid-rows-[1fr] transition-[grid-template-rows,margin-bottom,opacity,scale,translate] duration-200 ease-drawer motion-reduce:transition-none starting:translate-y-1 starting:opacity-0 data-ending-style:pointer-events-none data-ending-style:-mb-3 data-ending-style:grid-rows-[0fr] data-ending-style:overflow-clip data-ending-style:scale-[0.97] data-ending-style:opacity-0"
              >
                <QueuedMessage
                  environmentId={props.environmentId}
                  message={item.message}
                  previewText={previewText}
                  thumbnails={item.thumbnails}
                  isEditing={isEditing}
                  timestampFormat={props.timestampFormat}
                  onOpenThread={props.onOpenThread}
                  onImageExpand={props.onImageExpand}
                >
                  {props.canOperateThread && queued.length > 1 && !isEditing ? (
                    <span className="flex opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/queued:opacity-100">
                      {queuedRunMoves(queued, item.serverIndex, messages).map(
                        ({ id, title, beforeRunId }) => (
                          <SharedTooltipTrigger
                            key={id}
                            render={
                              <Button
                                size="icon-xs"
                                variant="ghost-muted"
                                aria-label={title}
                                disabled={busyRunId !== null || beforeRunId === undefined}
                                onClick={() => {
                                  if (beforeRunId === undefined) return;
                                  void move(
                                    item.runId,
                                    beforeRunId,
                                    id === "moveDown" && lastCollapsedRow,
                                  );
                                }}
                              />
                            }
                            label={title}
                          >
                            {id === "moveUp" ? <ChevronUpIcon /> : <ChevronDownIcon />}
                          </SharedTooltipTrigger>
                        ),
                      )}
                    </span>
                  ) : null}
                  {canSendRun(item.startsOwnTurn, item.stopBlocksPromotion) && !isEditing ? (
                    <>
                      <SharedTooltipTrigger
                        render={<span className="flex shrink-0" />}
                        label={
                          <TooltipShortcutLabel
                            shortcut={position === 0 ? steerShortcutLabel : null}
                          >
                            {workflow?.canSendNow
                              ? gt`Start a turn with this message`
                              : workflow?.promoteSkipsCompaction
                                ? gt`Skip compaction and send this message`
                                : movesCommandFirst
                                  ? gt`Move this command to the front of the queue`
                                  : gt`Send into the current turn`}
                          </TooltipShortcutLabel>
                        }
                      >
                        <Button
                          size="xs"
                          variant="ghost-muted"
                          disabled={busyRunId !== null}
                          onClick={() => void sendQueuedMessage(item.runId)}
                        >
                          <ArrowUpIcon />
                          <T>Send now</T>
                          {position === 0 && steerShortcutKeyParts ? (
                            <span aria-hidden className="inline-flex pointer-coarse:hidden">
                              <KbdGroup>
                                {steerShortcutKeyParts.map((part, index) => (
                                  <Kbd
                                    key={index === steerShortcutKeyParts.length - 1 ? "key" : part}
                                  >
                                    {part === "Enter" ? "\u21b5" : part}
                                  </Kbd>
                                ))}
                              </KbdGroup>
                            </span>
                          ) : null}
                        </Button>
                      </SharedTooltipTrigger>
                    </>
                  ) : null}
                  {isEditing ? (
                    <>
                      <span className="px-1 text-foreground">
                        <T>Editing in the composer</T>
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={gt`Cancel editing queued message`}
                        disabled={props.isSavingEdit === true}
                        onClick={props.onCancelEdit}
                      >
                        <T>Cancel</T>
                      </Button>
                    </>
                  ) : (
                    <>
                      {/* The span keeps the tooltip, and its reason, on a disabled button. */}
                      <SharedTooltipTrigger
                        render={<span className="flex shrink-0" />}
                        label={
                          <TooltipShortcutLabel
                            shortcut={
                              props.editBlockedReason === null && item === actionable.at(-1)
                                ? (props.editShortcutLabel ?? null)
                                : null
                            }
                          >
                            {props.editBlockedReason ?? gt`Edit in the composer`}
                          </TooltipShortcutLabel>
                        }
                      >
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Edit queued message`}
                          disabled={
                            !item.editable ||
                            busyRunId !== null ||
                            props.isSavingEdit === true ||
                            props.editBlockedReason !== null
                          }
                          onClick={() =>
                            props.onEditQueuedRun({
                              runId: item.runId,
                              messageId: item.messageId,
                              text: item.text,
                              attachments: item.attachments,
                            })
                          }
                        >
                          <PencilIcon />
                        </Button>
                      </SharedTooltipTrigger>
                      <InlineConfirmButton
                        size="icon-xs"
                        variant="ghost-muted"
                        disabled={busyRunId !== null}
                        icon={<XIcon className="size-3.5" />}
                        label={gt`Remove queued message`}
                        confirmLabel={gt`Confirm remove`}
                        tooltip={gt`Remove from queue`}
                        confirmTooltip={gt`Click again to remove from the queue and discard the message`}
                        onConfirm={() =>
                          props.onDiscard(exits.discard(item, () => cancelRun(item.runId)))
                        }
                      />
                    </>
                  )}
                </QueuedMessage>
              </li>
            );
          })}
        </ol>
      </AnimatedHeight>
      {collapsible ? (
        <div className="self-end pe-1 text-xs pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5">
          <InlineButton
            tone="muted"
            aria-expanded={showAll}
            aria-controls={queueListId}
            // Keep the composer focused; keyboard activation still works.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll
              ? gt`Show fewer`
              : gt`${plural(
                  { count: items.length },
                  {
                    one: part`Show all ${{ count: items.length }} queued`,
                    other: part`Show all ${{ count: items.length }} queued`,
                  },
                )}`}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                showAll && "rotate-180",
              )}
            />
          </InlineButton>
        </div>
      ) : null}
    </section>
  );
}

type QueuedRunMessage = NonNullable<ThreadQueueProjection["messages"][number]>;

function QueuedMessageText({ text }: { readonly text: string }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { citation, start, end } of collectAssistantCitations(text)) {
    parts.push(
      text.slice(cursor, start),
      <AssistantCitationChip key={start} citation={citation} />,
    );
    cursor = end;
  }
  parts.push(text.slice(cursor));
  const prose = parts.filter((part) => typeof part === "string").join(" ");
  return (
    <p className="whitespace-pre-wrap wrap-anywhere" dir={markdownProseDirection(prose)}>
      {parts}
    </p>
  );
}

/** A queued turn wears its sent form's attribution; only the dashed edge and controls differ. */
function QueuedMessage(props: {
  readonly environmentId: EnvironmentId;
  readonly message: QueuedRunMessage | undefined;
  readonly previewText: string;
  readonly thumbnails: ReadonlyArray<ChatImageAttachment>;
  readonly isEditing: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly children: ReactNode;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const presentation = props.message ? resolveUserMessagePresentation(props.message) : null;
  const attribution = presentation?.attribution ?? null;
  const scheduledTaskId = presentation?.scheduledTaskId;
  const senderThreadId = props.message?.senderThreadId;
  // A linked environment's agent sent it from a thread there.
  const senderRef =
    props.message?.linkedSender ??
    (senderThreadId === undefined ? null : scopeThreadRef(props.environmentId, senderThreadId));
  const [expanded, setExpanded] = useState(false);
  const taskTitle = useScheduledTaskTitle(props.environmentId, scheduledTaskId);
  const senderShellTitle = useQuietThreadShellSelector(
    attribution === "agent" ? senderRef : null,
    selectShellTitle,
  );
  const hasLinkedSenderEnvironment =
    useEnvironmentLabel(props.message?.linkedSender?.environmentId ?? null) !== null;
  const senderTitle = senderShellTitle || props.message?.linkedSender?.title.trim();
  const summaryText =
    attribution === "automation" || attribution === "agent"
      ? assistantCitationsToPlainText(props.previewText).trim()
      : "";
  const fold =
    attribution === "automation"
      ? {
          icon: CalendarClockIcon,
          label: gt`Automation`,
          fitLabel: true,
          summary: taskTitle ?? summaryText.split(/\r?\n/, 1)[0] ?? "",
        }
      : attribution === "agent"
        ? {
            icon: MessagesSquareIcon,
            label:
              senderTitle ||
              gt({ context: "fallback name of the agent that sent a message" })`Agent`,
            fitLabel: !senderTitle,
            summary: summaryText.split(/\r?\n/).find((line) => line.trim()) ?? "",
          }
        : null;
  const bodyVisible = fold === null || expanded;

  return (
    <div className="flex min-h-0 flex-col items-end gap-1">
      {attribution === "supaterm" ? (
        <p className="me-1 text-2xs text-muted-foreground/70">
          <T>Sent by Supaterm</T>
        </p>
      ) : null}
      {attribution === "guest" ? <GuestMessageName id={undefined} /> : null}
      {/* Dashed and unfilled: a turn that has not been sent yet. */}
      <div
        className={cn(
          "flex min-w-0 max-w-[80%] flex-col rounded-2xl border border-dashed text-sm transition-colors duration-150 ease-out motion-reduce:transition-none",
          props.isEditing
            ? "border-primary/60 text-foreground"
            : attribution === "guest"
              ? "border-guest/50 text-muted-foreground"
              : "border-muted-foreground/40 text-muted-foreground",
          fold === null && "px-3 py-2",
          fold !== null && expanded && "w-full",
        )}
      >
        {fold ? (
          <FoldedMessageHeader
            icon={fold.icon}
            label={fold.label}
            fitLabel={fold.fitLabel}
            summary={fold.summary}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
          />
        ) : null}
        {bodyVisible ? (
          <div
            className={cn(
              "flex flex-col gap-2",
              fold !== null && "max-h-96 overflow-auto px-3 pb-2",
            )}
          >
            {props.thumbnails.length > 0 ? (
              <span className="flex flex-wrap items-center gap-1">
                {props.thumbnails.map((thumbnail) => (
                  <button
                    key={thumbnail.id}
                    type="button"
                    aria-label={gt`Preview ${{ name: thumbnail.name }}`}
                    disabled={!thumbnail.previewUrl}
                    className="size-8 overflow-hidden rounded-md border border-border/70 bg-background enabled:cursor-zoom-in"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const preview = buildExpandedImagePreview(props.thumbnails, thumbnail.id);
                      if (preview) props.onImageExpand(preview);
                    }}
                  >
                    {thumbnail.previewUrl ? (
                      <img
                        src={thumbnail.previewUrl}
                        alt={thumbnail.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <span aria-label={thumbnail.name} className="block size-full bg-muted/60" />
                    )}
                  </button>
                ))}
              </span>
            ) : null}
            {/* In full, like a sent turn: a queued message is read before it is sent. */}
            {props.previewText ? <QueuedMessageText text={props.previewText} /> : null}
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-0.5 pe-1 text-xs text-muted-foreground">
        {props.message ? (
          <span className="me-1 flex items-center gap-2 px-1 opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/queued:opacity-100">
            {attribution === "agent" &&
            senderRef &&
            // Only an environment this client is connected to can open the sender's thread there.
            (props.message?.linkedSender === undefined || hasLinkedSenderEnvironment) ? (
              <InlineButton
                tone="muted"
                onClick={() => props.onOpenThread(senderRef.threadId, senderRef.environmentId)}
              >
                <T>Open thread</T>
              </InlineButton>
            ) : null}
            {scheduledTaskId ? (
              <InlineButton
                tone="muted"
                render={
                  <Link
                    to="/automations"
                    search={{ environmentId: props.environmentId, taskId: scheduledTaskId }}
                  />
                }
              >
                <T>Open automation</T>
              </InlineButton>
            ) : null}
            <TimelineRowTimestamp
              createdAt={DateTime.formatIso(props.message.createdAt)}
              timestampFormat={props.timestampFormat}
              alwaysVisible
            />
          </span>
        ) : null}
        {props.children}
      </div>
    </div>
  );
}
