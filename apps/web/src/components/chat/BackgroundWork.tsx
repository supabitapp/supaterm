import { T, useGT } from "gt-react";
import { selectEnvironmentQueryData } from "@supaterm/client-runtime/state/runtime";
import { commandDisplayText } from "@supaterm/client-runtime/work-log/command-label";
import type {
  EnvironmentId,
  OrchestrationV2RemoteTaskChild,
  PullRequestRef,
  ProjectId,
  ThreadPullRequestLink,
  ScopedThreadRef,
  ThreadId,
} from "@supaterm/contracts";
import type { AsyncResult } from "effect/reactivity";
import { EyeIcon, TerminalIcon } from "@supaterm/icons";
import { Fragment, useState, type ReactNode } from "react";
import { linkedPullRequestMenuTitle } from "@supaterm/client-runtime/thread-pull-requests";
import { observeResize } from "~/lib/observeResize";

import { cn } from "~/lib/utils";
import { usePullRequestChecksRefresh } from "~/hooks/usePullRequestChecksRefresh";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useEnvironmentQueryRefresh, useEnvironmentQuerySelector } from "~/state/query";

import { PullRequestChecksPopover } from "../pullRequest/PullRequestChecksPopover";
import { pullRequestChecksState } from "../pullRequest/pullRequestPresentation";
import { InlineButton } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Popover, type PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { CommandOutputPanel } from "./CommandOutputPanel";
import { ShellCommandBlock } from "./ShellCommandBlock";

const chipClassName =
  "inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-foreground/4 px-2.5 ring-1 ring-foreground/6 ring-inset";
const chipButtonClassName = cn(
  chipClassName,
  "relative cursor-pointer transition-colors duration-150 ease-out before:absolute before:inset-x-0 before:-inset-y-2 hover:bg-foreground/8 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:before:-inset-y-2.5",
);

const isSettledWithoutChecks = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  result._tag === "Success" && result.value === null;

function WatchedPullRequestChecks({
  threadRef,
  reference,
  children,
}: {
  threadRef: ScopedThreadRef;
  reference: PullRequestRef;
  children: ReactNode;
}) {
  const { environmentId } = threadRef;
  const checksAtom = pullRequestEnvironment.checks({ environmentId, input: reference });
  const checks = useEnvironmentQuerySelector(checksAtom, selectEnvironmentQueryData)?.checks;
  const settledWithoutChecks = useEnvironmentQuerySelector(checksAtom, isSettledWithoutChecks);
  const checksQuery = useEnvironmentQueryRefresh(checksAtom);
  usePullRequestChecksRefresh({
    refresh: () => {
      if (!checksQuery.isPending()) checksQuery.refresh();
    },
    enabled: !settledWithoutChecks,
    // The thread details PR row polls the same query under this key, so the two share a schedule.
    key: `workspace-pr-checks:${environmentId}:${reference.projectId}:${reference.host}:${reference.repository}:${reference.number}`,
    checks: checks ?? [],
  });
  const checksState = checks === undefined ? null : pullRequestChecksState(checks);
  if (checks === undefined || checksState === null) {
    return (
      <span className={chipClassName}>
        <EyeIcon aria-hidden />
        {children}
      </span>
    );
  }
  return (
    <PullRequestChecksPopover
      checksState={checksState}
      checks={checks}
      threadRef={threadRef}
      variant="button"
      render={<button type="button" className={chipButtonClassName} />}
    >
      {children}
    </PullRequestChecksPopover>
  );
}

export function BackgroundWorkChips({
  threadRef,
  projectId,
  watches,
  commands,
  outputHandle,
}: {
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  watches: ReadonlyMap<string, ThreadPullRequestLink>;
  commands: readonly BackgroundTaskOutputTarget[];
  outputHandle: BackgroundTaskOutputHandle;
}) {
  const gt = useGT();
  const links = [...watches.values()];
  const chips = [
    ...Array.from(watches, ([id, link]) => {
      const { host, repository, number } = link;
      const duplicates = links.filter((other) => other !== link && other.number === number);
      const label = (
        <>
          {watches.size === 1 ? <span className="truncate">{gt`Watching`}</span> : null}
          {duplicates.length > 0 ? (
            <MiddleTruncate
              className="max-w-36"
              value={
                duplicates.some((other) => other.repository === repository)
                  ? `${host}/${repository}`
                  : repository
              }
            />
          ) : null}
          <span className="shrink-0 font-medium text-foreground tabular-nums">
            {linkedPullRequestMenuTitle(link)}
          </span>
        </>
      );
      return {
        id,
        label,
        control: (
          <WatchedPullRequestChecks
            threadRef={threadRef}
            reference={{ projectId, host, repository, number }}
          >
            {label}
          </WatchedPullRequestChecks>
        ),
      };
    }),
    ...commands.map((command) => {
      const label = <span className="max-w-48 truncate font-mono">{command.label}</span>;
      return {
        id: command.taskId,
        label,
        control: (
          <PopoverTrigger
            handle={outputHandle}
            payload={command}
            render={<button type="button" className={chipButtonClassName} />}
          >
            <TerminalIcon aria-hidden />
            {label}
          </PopoverTrigger>
        ),
      };
    }),
  ];
  return (
    <>
      {watches.size > 1 ? (
        <span className="flex h-6 max-w-[30%] items-center">
          <span className="truncate">{gt`Watching`}</span>
        </span>
      ) : null}
      {chips.length === 1 ? chips[0]?.control : <CollapsibleWorkChips chips={chips} />}
    </>
  );
}

function CollapsibleWorkChips({
  chips,
}: {
  chips: readonly { id: string; label: ReactNode; control: ReactNode }[];
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [capacity, setCapacity] = useState(1);
  const hidden = Math.max(0, chips.length - capacity);
  const measure = (lane: HTMLSpanElement) => {
    const sizes = Array.from(lane.children);
    const more = sizes.pop();
    if (!more) return;
    const fit = () => {
      const gap = Number.parseFloat(getComputedStyle(lane).columnGap);
      const available = lane.clientWidth;
      const reserve = more.getBoundingClientRect().width + gap;
      let used = 0;
      let count = 0;
      for (const size of sizes) {
        used += size.getBoundingClientRect().width + (count ? gap : 0);
        if (used + (count === sizes.length - 1 ? 0 : reserve) > available) break;
        count++;
      }
      setCapacity(Math.max(1, count));
    };
    fit();
    return observeResize([lane, ...sizes, more], fit);
  };
  return (
    <span
      className={cn(
        "relative flex min-w-0 flex-1 items-center gap-x-1.5 gap-y-4 pointer-coarse:gap-y-5",
        expanded && "flex-wrap",
      )}
    >
      <span
        key={chips.map(({ id }) => id).join("\n")}
        aria-hidden
        className="invisible absolute inset-0 flex gap-1.5 overflow-clip"
        ref={measure}
      >
        {chips.map(({ id, label }) => (
          <span key={id} className={cn(chipClassName, "shrink-0")}>
            <EyeIcon />
            {label}
          </span>
        ))}
        <span className={cn(chipClassName, "shrink-0 tabular-nums")}>+{chips.length - 1}</span>
      </span>
      {chips.slice(0, expanded ? chips.length : capacity).map(({ id, control }) => (
        <Fragment key={id}>{control}</Fragment>
      ))}
      {hidden > 0 ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? gt`Show fewer` : gt`Show ${{ count: hidden }} more`}
          className={cn(chipButtonClassName, "shrink-0 tabular-nums")}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt`Show fewer` : `+${hidden}`}
        </button>
      ) : null}
    </span>
  );
}

export interface BackgroundTaskOutputTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly taskId: string;
  readonly label: string;
  readonly command: string | undefined;
  readonly awaited: boolean;
}

export type BackgroundTaskOutputHandle = ReturnType<
  typeof PopoverCreateHandle<BackgroundTaskOutputTarget>
>;

const titleTriggerClassName =
  "cursor-pointer rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

/**
 * The banner's one output popover. Its triggers sit in the banner's text and name the task;
 * the root stays outside that text, which measures itself for overflow.
 */
export function BackgroundTaskOutputPopover({ handle }: { handle: BackgroundTaskOutputHandle }) {
  const gt = useGT();
  return (
    <Popover handle={handle}>
      {({ payload }) =>
        payload === undefined ? null : (
          <PopoverPopup
            side="top"
            align="start"
            width="xl"
            aria-label={gt`Output: ${{ label: payload.label }}`}
          >
            <div className="mb-2 flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 font-medium break-words">
                {payload.command !== undefined &&
                commandDisplayText(payload.command) === payload.label
                  ? gt({ context: "a background shell command" })`Command`
                  : payload.label}
              </span>
              <span className="shrink-0 text-muted-foreground">
                {payload.awaited ? (
                  <T context="background task status">Waiting</T>
                ) : (
                  <T context="background task status">Running</T>
                )}
              </span>
            </div>
            {payload.command !== undefined ? (
              <div className="mb-2 max-h-32 overflow-y-auto rounded-md border border-border bg-muted/20 p-2 font-mono text-(length:--font-size-code,var(--text-2xs)) whitespace-pre-wrap break-words select-text">
                <ShellCommandBlock command={payload.command} />
              </div>
            ) : null}
            {/* Fixed, so the popover keeps its place while output streams in. */}
            <div className="h-80 font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text [&_*]:[scrollbar-width:none] [&_*::-webkit-scrollbar]:hidden">
              <CommandOutputPanel
                output={orchestrationEnvironment.v2.backgroundTaskOutput({
                  environmentId: payload.environmentId,
                  input: { threadId: payload.threadId, taskId: payload.taskId },
                })}
                waitingLabel={gt`No output yet.`}
              />
            </div>
          </PopoverPopup>
        )
      }
    </Popover>
  );
}

export type BackgroundWorkTitleAction =
  | {
      readonly kind: "output";
      readonly handle: BackgroundTaskOutputHandle;
      readonly target: BackgroundTaskOutputTarget;
    }
  | { readonly kind: "thread"; readonly open: () => void };

/** The banner's title. It opens the output of the one command it names, or the one subagent. */
export function BackgroundWorkTitle({
  title,
  action,
}: {
  title: string;
  action: BackgroundWorkTitleAction | null;
}) {
  if (action === null) return title;
  if (action.kind === "thread") {
    return (
      <span
        role="link"
        tabIndex={0}
        className={titleTriggerClassName}
        onClick={action.open}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          action.open();
        }}
      >
        {title}
      </span>
    );
  }
  return (
    <PopoverTrigger
      handle={action.handle}
      payload={action.target}
      nativeButton={false}
      render={<span role="button" tabIndex={0} className={titleTriggerClassName} />}
    >
      {title}
    </PopoverTrigger>
  );
}

/** Opens the one subagent the banner names when it runs on another linked environment. */
export function RemoteSubagentOpenButton(props: {
  readonly parentRef: ScopedThreadRef;
  readonly remoteChild: OrchestrationV2RemoteTaskChild;
  readonly title: string;
}) {
  const opener = useLinkedThreadOpener(props.parentRef, props.remoteChild, props.title);
  const trigger = useSideThreadTrigger();
  if (!opener) return null;
  return (
    <InlineButton tone="muted" {...trigger(opener.open, { panel: opener.mode === "linked" })}>
      <T context="verb, opens the subagent thread">Open</T>
    </InlineButton>
  );
}
