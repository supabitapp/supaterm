import type { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ProviderGoal,
  OrchestrationV2ProviderSession,
} from "@supaterm/contracts/orchestrationV2";
import type { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ThreadPullRequestLink } from "@supaterm/contracts/threadPullRequest";
import type { EnvironmentThreadShell, ThreadStructure } from "@supaterm/client-runtime/state/shell";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@supaterm/client-runtime/side-thread";
import {
  compactBackgroundWorkLabels,
  type PendingBackgroundWorkItem,
  presentTimelineBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
  type RunStopPresentation,
} from "@supaterm/client-runtime/state/thread-execution";
import { childThreadInputsTitle } from "@supaterm/client-runtime/state/threads";
import * as DateTime from "effect/DateTime";
import {
  CircleDashedIcon,
  CircleStopIcon,
  GitBranchIcon,
  MessageCircleIcon,
  PuzzleIcon,
  ShieldAlertIcon,
  TargetIcon,
  TerminalIcon,
  TriangleAlertIcon,
  UserIcon,
} from "@supaterm/icons";
import { Fragment } from "react";
import { tickLiveDuration } from "~/lib/tickTextContent";
import { isMacPlatform } from "~/lib/utils";
import { InlineConfirmButton } from "../InlineConfirm";
import { InlineButton } from "../ui/button";
import { PopoverTrigger } from "../ui/popover";
import {
  type BackgroundTaskOutputHandle,
  BackgroundTaskOutputPopover,
  type BackgroundTaskOutputTarget,
  BackgroundWorkChips,
  BackgroundWorkTitle,
  type BackgroundWorkTitleAction,
  RemoteSubagentOpenButton,
} from "./BackgroundWork";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import type { ThreadNowItem } from "./ThreadNow";
import { msg, T, Var, mSource } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function extensionStatusBannerItem(
  statuses: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>,
): ComposerBannerStackItem | null {
  if (statuses.length === 0) return null;
  return {
    id: "pi-extension-status",
    variant: "default",
    icon: <PuzzleIcon />,
    title: <output>{`Pi · ${statuses.map((status) => status.text).join(" · ")}`}</output>,
  };
}

/** Subagents and side chats waiting on the user, unless the parent is itself waiting on them. */
export function childInputNowItem(
  input: {
    readonly childThreadInputs: ReadonlyArray<EnvironmentThreadShell>;
    readonly parentAwaitingUser: boolean;
    // A task delegated to a linked environment lives there, not where the parent runs.
    readonly onOpenThread: (
      threadId: ThreadId,
      environmentId: EnvironmentId,
      intent?: SideThreadOpenIntent,
    ) => void;
  },
  resolve: MessageResolver = mSource,
): (ThreadNowItem & { readonly waitingLabel: string }) | null {
  const { childThreadInputs, onOpenThread } = input;
  const first = childThreadInputs[0];
  if (!first || input.parentAwaitingUser) return null;
  return {
    id: `child-input:${first.id}`,
    // The only line at the end of the timeline that needs you gets the info color.
    icon: first.hasPendingApprovals ? (
      <ShieldAlertIcon className="text-info-foreground" />
    ) : (
      <MessageCircleIcon className="text-info-foreground" />
    ),
    title: childThreadInputsTitle(childThreadInputs, resolve),
    waitingLabel: childThreadInputs.every((child) => child.lineage.sideChat === true)
      ? resolve(msg("Side chat waiting"))
      : resolve(msg("Subagent waiting")),
    description: childThreadInputs.map((child, index) => (
      <Fragment key={child.id}>
        {index > 0 ? " " : null}
        <span className="whitespace-nowrap">
          <InlineButton
            tone="muted"
            onClick={(event) =>
              onOpenThread(
                child.id,
                child.environmentId,
                sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
              )
            }
          >
            {child.title}
          </InlineButton>
          {index < childThreadInputs.length - 1 ? "," : null}
        </span>
      </Fragment>
    )),
    actions: (
      <InlineButton
        onClick={(event) =>
          onOpenThread(
            first.id,
            first.environmentId,
            sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
          )
        }
      >
        {first.hasPendingApprovals ? <T>Open approval</T> : <T>Open question</T>}
      </InlineButton>
    ),
  };
}

/** The thread's goal, for the end of the timeline. */
export function goalNowItem(
  input: {
    readonly threadId: ThreadId;
    readonly goal: OrchestrationV2ProviderGoal;
    /** The driver of the thread's provider; it decides which controls the server accepts. */
    readonly driver: ProviderDriverKind | null;
    readonly isWorking: boolean;
    readonly onSendCommand: (text: string, failureMessage: string) => Promise<void>;
    readonly locale: string | undefined;
  },
  resolve: MessageResolver = mSource,
): ThreadNowItem {
  const { isWorking, onSendCommand } = input;
  const presentation = presentProviderGoal(input.goal, isWorking, resolve, input.locale);
  const controls = providerGoalControls({
    goal: input.goal,
    driver: input.driver,
    busy: isWorking,
  });
  return {
    id: `goal:${input.threadId}`,
    icon: <TargetIcon />,
    title:
      presentation.usage === null
        ? presentation.title
        : `${presentation.title} · ${presentation.usage}`,
    description: presentation.objective,
    actions: controls.canClear ? (
      <>
        {controls.canResume ? (
          <>
            <InlineButton
              onClick={() =>
                void onSendCommand("/goal resume", resolve(msg("Failed to resume goal.")))
              }
            >
              <T context="verb, resumes the goal">Resume</T>
            </InlineButton>
            <span aria-hidden>·</span>
          </>
        ) : null}
        <InlineButton
          tone="muted"
          onClick={() => void onSendCommand("/goal clear", resolve(msg("Failed to clear goal.")))}
        >
          <T context="verb, clears the goal">Clear</T>
        </InlineButton>
      </>
    ) : undefined,
  };
}

/** A Stop the provider has not finished; Force stop once it stops answering. */
export function runStopNowItem(input: {
  readonly resolve: MessageResolver;
  readonly locale: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly stop: RunStopPresentation;
  readonly canForceStop: boolean;
  readonly forceStopping: boolean;
  readonly onForceStop: () => void;
}): ThreadNowItem {
  const unresponsive = input.stop.state === "unresponsive";
  const requestedAtMs = Date.parse(input.stop.requestedAt);
  return {
    id: `run-stop:${input.threadId}`,
    icon: unresponsive ? (
      <TriangleAlertIcon className="text-warning-foreground" />
    ) : (
      <CircleStopIcon />
    ),
    title: unresponsive ? (
      <T>Agent not responding to Stop</T>
    ) : (
      <T context="run status">Stopping</T>
    ),
    description: unresponsive ? (
      <T>It may be short on memory. Force stop kills its processes.</T>
    ) : undefined,
    actions: (
      <>
        <span
          ref={tickLiveDuration(input.environmentId, requestedAtMs, input.resolve, input.locale)}
          className="tabular-nums"
        />
        {unresponsive && input.canForceStop ? (
          <InlineButton disabled={input.forceStopping} onClick={input.onForceStop}>
            {input.forceStopping ? <T>Force stopping...</T> : <T>Force stop</T>}
          </InlineButton>
        ) : null}
      </>
    ),
  };
}

/**
 * Background commands and subagents, for the end of the timeline. Work only the user can finish
 * gets its own line, so it never hides among dev servers and watchers.
 */
export function backgroundWorkNowItems(
  input: BackgroundWorkNowInput,
  resolve: MessageResolver = mSource,
): { readonly userAction: ThreadNowItem | null; readonly background: ThreadNowItem | null } {
  const forUser = input.tasks.filter((task) => task.needsUserAction === true);
  const background = input.tasks.filter((task) => task.needsUserAction !== true);
  return {
    // One Stop interrupts the whole run, so it goes on one line only.
    userAction: backgroundWorkNowItem(
      { ...input, tasks: forUser, stop: background.length === 0 ? input.stop : null },
      true,
      resolve,
    ),
    background: backgroundWorkNowItem({ ...input, tasks: background }, false, resolve),
  };
}

interface BackgroundWorkNowInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly outputHandle: BackgroundTaskOutputHandle;
  readonly locale: string | undefined;
  readonly stop: {
    readonly status: "ready" | "unavailable" | "stopping";
    readonly onStop: () => Promise<void>;
  } | null;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}

function backgroundWorkNowItem(
  input: BackgroundWorkNowInput,
  forUser: boolean,
  resolve: MessageResolver,
): ThreadNowItem | null {
  const { onOpenThread, stop } = input;
  if (!input.tasks.length) return null;
  const { watches, commands, line } = presentTimelineBackgroundWork(
    input.tasks,
    input.pullRequests,
    resolve,
  );
  const outputTarget = (item: PendingBackgroundWorkItem): BackgroundTaskOutputTarget => {
    const task = input.tasks.find((candidate) => candidate.taskId === item.taskId);
    return {
      environmentId: input.environmentId,
      threadId: input.threadId,
      taskId: item.taskId,
      label: item.label,
      command: task?.command,
      awaited: task?.awaited === true,
    };
  };
  const id = `${forUser ? "user-action" : "background-work"}:${input.threadId}`;
  const popover = <BackgroundTaskOutputPopover handle={input.outputHandle} />;
  const stopAction =
    stop === null ? null : (
      <InlineButton disabled={stop.status !== "ready"} onClick={() => void stop.onStop()}>
        {stop.status === "stopping" ? (
          <T>Stopping...</T>
        ) : (
          <T context="verb, stops background work">Stop</T>
        )}
      </InlineButton>
    );
  const chips =
    watches.length > 0 ? (
      <BackgroundWorkChips
        threadRef={{ environmentId: input.environmentId, threadId: input.threadId }}
        projectId={input.projectId}
        watches={watches}
        commands={commands.map(outputTarget)}
        outputHandle={input.outputHandle}
      />
    ) : null;
  if (line === null) return chips ? { id, chips, popover, actions: stopAction } : null;
  const rows = line.items.map((task) => {
    const itemKey =
      input.tasks.find((pending) => pending.taskId === task.taskId)?.nativeItemId ?? task.taskId;
    // Same key derivePendingBackgroundWork gives turn-item tasks; subagent items carry progress.
    const item = input.turnItems.findLast(
      (candidate) => (candidate.nativeItemRef?.nativeId || candidate.id) === itemKey,
    );
    const subagent = item?.type === "subagent" ? item : undefined;
    return {
      task,
      remoteChild: subagent?.remoteChild,
      activity: subagent?.progress?.replace(/\s+/gu, " ").trim() || null,
      startedAtMs: item?.startedAt ? DateTime.toEpochMillis(item.startedAt) : null,
      updatedAtMs: subagent ? DateTime.toEpochMillis(subagent.updatedAt) : 0,
    };
  });
  const [only] = rows.length === 1 ? rows : [];
  const newest = rows
    .filter((row) => row.activity)
    .toSorted((left, right) => right.updatedAtMs - left.updatedAtMs)[0];
  const described = compactBackgroundWorkLabels(
    rows.map((row) => ({ taskId: row.task.taskId, kind: row.task.kind, label: row })),
    resolve,
  );
  const onlyChildThreadId = only?.task.childThreadId;
  const startedAtMs = only?.startedAtMs ?? null;
  const titleAction: BackgroundWorkTitleAction | null = only?.task.hasOutput
    ? { kind: "output", handle: input.outputHandle, target: outputTarget(only.task) }
    : null;
  return {
    id,
    chips,
    popover,
    icon: forUser ? (
      <UserIcon className="text-info-foreground" />
    ) : rows.some(({ task }) => task.kind === "subagent") ? (
      <CircleDashedIcon />
    ) : (
      <TerminalIcon />
    ),
    title: forUser ? (
      <T>Waiting on you</T>
    ) : (
      <BackgroundWorkTitle title={line.title} label={only?.task.label} action={titleAction} />
    ),
    description:
      only && !forUser
        ? only.activity
        : described.map(({ taskId, label: row }, index) => {
            const separator = index < described.length - 1 ? "," : null;
            if (typeof row === "string") {
              return (
                <Fragment key={taskId}>
                  {index > 0 ? " " : null}
                  {row}
                  {separator}
                </Fragment>
              );
            }
            const item = row.task;
            const childThreadId = item.childThreadId;
            const activity = row === newest ? row.activity : null;
            const labelEnd = activity === null ? separator : ":";
            const link =
              childThreadId !== undefined ? (
                <InlineButton
                  tone="muted"
                  aria-label={resolve(msg`Open subagent ${{ label: item.label }}`)}
                  onClick={(event) =>
                    onOpenThread(
                      childThreadId,
                      undefined,
                      sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
                    )
                  }
                >
                  {item.label}
                </InlineButton>
              ) : item.hasOutput ? (
                <PopoverTrigger
                  handle={input.outputHandle}
                  payload={outputTarget(item)}
                  render={<InlineButton tone="muted" />}
                >
                  {item.label}
                </PopoverTrigger>
              ) : null;
            return (
              <Fragment key={item.taskId}>
                {index > 0 ? " " : null}
                {link === null ? (
                  <>
                    {item.label}
                    {labelEnd}
                  </>
                ) : (
                  <span className="whitespace-nowrap">
                    {link}
                    {labelEnd}
                  </span>
                )}
                {activity === null ? null : (
                  <>
                    {" "}
                    {activity}
                    {separator}
                  </>
                )}
              </Fragment>
            );
          }),
    actions: (
      <>
        {startedAtMs === null ? null : (
          <span
            ref={tickLiveDuration(input.environmentId, startedAtMs, resolve, input.locale)}
            className="tabular-nums"
          />
        )}
        {onlyChildThreadId !== undefined ? (
          <InlineButton
            tone="muted"
            onClick={(event) =>
              onOpenThread(
                onlyChildThreadId,
                undefined,
                sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
              )
            }
          >
            <T context="verb, opens the subagent thread">Open</T>
          </InlineButton>
        ) : only?.remoteChild !== undefined ? (
          <RemoteSubagentOpenButton
            parentRef={{ environmentId: input.environmentId, threadId: input.threadId }}
            remoteChild={only.remoteChild}
            title={only.task.label}
          />
        ) : null}
        {stopAction}
      </>
    ),
  };
}

/** The local checkout moved off the branch this thread last ran on. */
export function branchMismatchBannerItem(
  input: {
    readonly mismatchKey: string;
    readonly mismatch: { readonly threadBranch: string; readonly currentBranch: string };
    readonly restoreDisabled: boolean;
    readonly restoring: boolean;
    /** Uncommitted changes make restoring a two-click confirm. */
    readonly hasWorkingTreeChanges: boolean;
    readonly onRestore: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const { mismatch } = input;
  const branchTooltip = (
    <SharedTooltipTrigger
      render={
        <code className="min-w-0 truncate font-medium text-foreground">
          {mismatch.threadBranch}
        </code>
      }
      label={
        <>
          <T>
            This thread last ran on <Var>{mismatch.threadBranch}</Var>. Sending will continue on{" "}
            <Var>{mismatch.currentBranch}</Var>.
          </T>
        </>
      }
    />
  );
  return {
    id: `branch-mismatch:${input.mismatchKey}`,
    variant: "info",
    icon: <GitBranchIcon />,
    title: (
      <span className="flex min-w-0 items-baseline gap-1.5">
        <T>
          <span className="shrink-0 font-normal text-muted-foreground">Branch changed from</span>
          <Var>{branchTooltip}</Var>
        </T>
      </span>
    ),
    actions: (
      <InlineConfirmButton
        size="xs"
        variant="ghost"
        disabled={input.restoreDisabled}
        required={input.hasWorkingTreeChanges}
        label={input.restoring ? resolve(msg("Restoring...")) : resolve(msg("Restore branch"))}
        confirmLabel={resolve(msg("Confirm restore"))}
        tooltip={
          input.hasWorkingTreeChanges ? (
            <T>
              Switch back to <Var>{mismatch.threadBranch}</Var>. You have uncommitted changes.
            </T>
          ) : (
            <T>
              Switch back to <Var>{mismatch.threadBranch}</Var>
            </T>
          )
        }
        confirmTooltip={
          <T>
            Click again to switch to <Var>{mismatch.threadBranch}</Var>. Your uncommitted changes
            will carry over, or block the switch if they conflict.
          </T>
        }
        onConfirm={input.onRestore}
      />
    ),
    dismissLabel: resolve(msg("Dismiss branch change notice")),
    onDismiss: input.onDismiss,
  };
}
