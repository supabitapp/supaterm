import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { worktreeSetupStageLabel } from "@supaterm/client-runtime/contract-labels";
import {
  worktreeSetupRowKey,
  worktreeSetupSkip,
  worktreeSetupSlowAt,
  worktreeSetupStageAccessibleLabel,
  worktreeSetupStageDetail,
  worktreeSetupStageNote,
  worktreeSetupStageStartsOpen,
  worktreeSetupSummaryStatus,
  type WorktreeSetupStageDetail,
} from "@supaterm/client-runtime/worktree-setup";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { WorktreeSetupSnapshot, WorktreeSetupStage } from "@supaterm/contracts/worktreeSetup";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleIcon,
  FolderIcon,
  MinusIcon,
  SkipForwardIcon,
  TerminalIcon,
  XIcon,
} from "@supaterm/icons";

import { use, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { cn } from "~/lib/utils";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { tickLiveDuration } from "~/lib/tickTextContent";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { ShellCommandBlock } from "./ShellCommandBlock";
import {
  WorkLogButton,
  WorkLogDetails,
  WorkLogDisclosureChevron,
  WorkLogList,
  WorkLogRow,
  workLogMonoClassName,
} from "./WorkLog";
import { useWorktreeSetupTerminal, WorktreeSetupTerminal } from "./WorktreeSetupTerminal";
import { disclosureToggleProps, TimelineDisclosureContext } from "./timelineDisclosure";
import { mutedTimelineIconClassName } from "./TimelineToolActivityIcon";
import { T, useGT, useMessages, msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

interface WorktreeSetupCardProps {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
  projectRoot: string | null;
  openRows: Map<string, boolean>;
  onCancel: (() => void) | null;
  onSkipWorktree: (() => void) | null;
  onSkipScript: (() => void) | null;
  onOpenTerminal: (() => void) | null;
  threadRef: ScopedThreadRef | null;
}

/** A row without a choice follows `startsOpen`, so a script's output closes when it finishes. */
function useSetupRowOpen(openRows: Map<string, boolean>, rowKey: string, startsOpen: boolean) {
  const reportToggle = use(TimelineDisclosureContext);
  const [toggled, setToggled] = useState<{ rowKey: string; open: boolean } | null>(null);
  const choice = toggled?.rowKey === rowKey ? toggled.open : openRows.get(rowKey);
  const open = choice ?? startsOpen;
  const toggle = (event: { readonly target: EventTarget | null }) => {
    reportToggle(event.target, open);
    openRows.set(rowKey, !open);
    setToggled({ rowKey, open: !open });
  };
  return { open, chosen: choice !== undefined, toggle };
}

/** A finished duration, or a ticking one while setup is still running. */
function Elapsed({
  environmentId,
  startedAt,
  endedAt,
  live,
}: {
  environmentId: EnvironmentId;
  startedAt: string | null;
  endedAt: string | null;
  live: boolean;
}) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const start = Date.parse(startedAt ?? "");
  if (!Number.isFinite(start)) return null;
  if (endedAt) {
    const elapsed = Date.parse(endedAt) - start;
    return Number.isFinite(elapsed) ? formatDuration(Math.max(0, elapsed), m) : null;
  }
  return live ? <span ref={tickLiveDuration(environmentId, start, m, locale)} /> : null;
}

function stageIconClassName(status: WorktreeSetupStage["status"]): string {
  return cn(
    "flex text-icon-muted",
    status === "pending" ? "opacity-40" : mutedTimelineIconClassName,
  );
}

function StageIcon({ status }: { status: WorktreeSetupStage["status"] }) {
  const className = "size-4 shrink-0 stroke-2";
  switch (status) {
    case "done":
      return <CheckIcon aria-hidden className={className} />;
    case "running":
      return <Spinner size="md" className="shrink-0" />;
    case "failed":
      return <XIcon aria-hidden className={className} />;
    case "warning":
      return <CircleAlertIcon aria-hidden className={className} />;
    case "skipped":
      return <MinusIcon aria-hidden className={className} />;
    case "pending":
      return <CircleIcon aria-hidden className={className} />;
  }
}

function stageRowClassName(status: WorktreeSetupStage["status"]): string {
  switch (status) {
    case "failed":
      return "text-destructive-foreground";
    case "warning":
      return "text-warning-foreground";
    case "pending":
      return "text-secondary-label opacity-40";
    case "running":
    case "skipped":
    case "done":
      return "text-secondary-label";
  }
}

function ShimmerOverlay({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
    >
      <span className="live-activity-focus-counter block">
        <span className="live-activity-focus-aligned block text-foreground">{children}</span>
      </span>
    </span>
  );
}

function headerLabel(snapshot: WorktreeSetupSnapshot, resolve: MessageResolver): string {
  switch (snapshot.phase) {
    case "running":
      return resolve(msg("Setting up worktree…"));
    case "done":
      return worktreeSetupSummaryStatus(snapshot) === "failed"
        ? resolve(msg("Worktree ready, setup script failed"))
        : resolve(msg("Worktree ready"));
    case "failed":
      return resolve(msg("Worktree setup failed"));
    case "cancelled":
      return resolve(msg("Worktree setup cancelled"));
  }
}

function SetupHeaderRow({
  environmentId,
  snapshot,
}: {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
}) {
  const messages = useMessages();
  const running = snapshot.phase === "running";
  const failed = snapshot.phase === "failed";
  const finishedWithFailedStage =
    snapshot.phase === "done" && snapshot.stages.some((stage) => stage.status === "failed");
  const text = headerLabel(snapshot, messages);
  const tone = failed
    ? "text-destructive-foreground"
    : finishedWithFailedStage
      ? "text-warning-foreground"
      : "text-muted-foreground";
  return (
    <div className="border-b border-border/60 pb-2 pt-1">
      <div
        className={cn(
          "flex h-6 min-w-0 items-baseline gap-2 px-1 text-sm leading-relaxed tabular-nums",
          tone,
        )}
      >
        <span
          ref={running ? observeVisibleAnimation : undefined}
          className="relative min-w-0 shrink overflow-hidden whitespace-nowrap"
        >
          <span className="block truncate">{text}</span>
          {running ? <ShimmerOverlay>{text}</ShimmerOverlay> : null}
        </span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground empty:hidden">
          <Elapsed
            environmentId={environmentId}
            startedAt={snapshot.startedAt}
            endedAt={snapshot.endedAt}
            live={running}
          />
        </span>
      </div>
    </div>
  );
}

interface SetupStepsProps {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
  projectRoot: string | null;
  openRows: Map<string, boolean>;
  terminal: ReactNode;
}

function SetupSteps(props: SetupStepsProps) {
  return props.snapshot.stages.map((stage) => (
    <SetupStep key={stage.id} {...props} stage={stage} />
  ));
}

function SetupStep({
  environmentId,
  snapshot,
  stage,
  projectRoot,
  openRows,
  terminal,
}: SetupStepsProps & { stage: WorktreeSetupStage }) {
  const gt = useGT();
  const m = useMessages();
  const { open, chosen, toggle } = useSetupRowOpen(
    openRows,
    worktreeSetupRowKey(snapshot, stage.id),
    worktreeSetupStageStartsOpen(stage),
  );
  const detail = worktreeSetupStageDetail(snapshot, stage, projectRoot);
  const label =
    (stage.id === "setup-script" ? snapshot.setupScript?.name : null) ??
    worktreeSetupStageLabel(stage.id, m);
  const note = worktreeSetupStageNote(stage, m);
  const running = stage.status === "running";
  const failed = stage.status === "failed";
  // The terminal ends with the script. It stays only while the step closes by itself.
  const showsTerminal = stage.id === "setup-script" && (running || failed || !chosen);
  return (
    <div className="min-h-7">
      <WorkLogRow
        data-worktree-setup-stage={stage.id}
        data-worktree-setup-status={stage.status}
        onClick={detail ? toggle : undefined}
        toggle={
          detail
            ? disclosureToggleProps(
                worktreeSetupStageAccessibleLabel(
                  { stage, label, setupEndedAt: snapshot.endedAt },
                  m,
                ),
                open,
                toggle,
              )
            : undefined
        }
        icon={
          <span
            className={stageIconClassName(stage.status)}
            role={failed ? "img" : undefined}
            aria-label={failed ? gt({ context: "worktree setup stage status" })`failed` : undefined}
          >
            <StageIcon status={stage.status} />
          </span>
        }
        label={
          <span
            ref={running ? observeVisibleAnimation : undefined}
            className={cn("relative block truncate", stageRowClassName(stage.status))}
          >
            {label}
            {running ? <ShimmerOverlay>{label}</ShimmerOverlay> : null}
          </span>
        }
        trailing={
          <>
            {note ? (
              <span
                dir="ltr"
                className="max-w-1/2 min-w-0 truncate text-xs text-muted-foreground tabular-nums"
              >
                {note}
              </span>
            ) : null}
            {stage.status !== "skipped" && stage.status !== "pending" ? (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums empty:hidden">
                <Elapsed
                  environmentId={environmentId}
                  startedAt={stage.startedAt}
                  // A stage interrupted by the setup ending stops with it.
                  endedAt={stage.endedAt ?? snapshot.endedAt}
                  live={snapshot.phase === "running"}
                />
              </span>
            ) : null}
            <WorkLogDisclosureChevron open={detail ? open : null} />
          </>
        }
      >
        {detail ? (
          <Collapsible open={open}>
            <CollapsiblePanel>
              <StageDetails
                detail={detail}
                failed={failed}
                terminal={showsTerminal ? terminal : null}
              />
            </CollapsiblePanel>
          </Collapsible>
        ) : null}
      </WorkLogRow>
    </div>
  );
}

function StageDetails({
  detail,
  failed,
  terminal,
}: {
  detail: WorktreeSetupStageDetail;
  failed: boolean;
  terminal: ReactNode;
}) {
  const gt = useGT();
  const factLabels = {
    project: gt`Project`,
    branch: gt`Branch`,
    base: gt({ context: "git base branch" })`Base`,
    path: gt`Path`,
  };
  const { command, facts, message, output } = detail;
  return (
    // A formatting context keeps child margins inside the measured panel height.
    <div className="flow-root">
      <WorkLogDetails kind="panel">
        <div className={cn("space-y-1.5 text-xs", command !== null && "pt-1")}>
          {facts.length > 0 ? (
            <div className={cn("text-foreground/85", workLogMonoClassName)}>
              {facts.map(({ kind, value }) => (
                <div key={kind}>
                  <span className="text-muted-foreground">{factLabels[kind]} </span>
                  {value}
                </div>
              ))}
            </div>
          ) : null}
          {command !== null || output.length > 0 ? (
            <ShellCommandBlock command={command ?? undefined}>
              {terminal ? null : output.join("\n")}
            </ShellCommandBlock>
          ) : null}
          {terminal}
          {message ? (
            <div
              className={cn(
                failed ? "text-destructive-foreground" : "text-muted-foreground",
                workLogMonoClassName,
              )}
            >
              {message}
            </div>
          ) : null}
        </div>
      </WorkLogDetails>
    </div>
  );
}

function CollapsedSummaryRow({
  environmentId,
  snapshot,
  open,
  onToggle,
}: {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
  open: boolean;
  onToggle: ReturnType<typeof useSetupRowOpen>["toggle"];
}) {
  const messages = useMessages();
  const status = snapshot.phase === "running" ? "running" : worktreeSetupSummaryStatus(snapshot);
  const label = headerLabel(snapshot, messages);

  return (
    <WorkLogButton
      aria-expanded={open}
      onClick={onToggle}
      data-worktree-setup-stage="summary"
      data-worktree-setup-status={status}
      icon={
        <span className={stageIconClassName(status)}>
          <StageIcon status={status} />
        </span>
      }
      label={<span className={cn("block truncate", stageRowClassName(status))}>{label}</span>}
      trailing={
        <>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums empty:hidden">
            <Elapsed
              environmentId={environmentId}
              startedAt={snapshot.startedAt}
              endedAt={snapshot.endedAt}
              live={snapshot.phase === "running"}
            />
          </span>
          <WorkLogDisclosureChevron open={open} />
        </>
      }
    />
  );
}

export function WorktreeSetupCard({
  environmentId,
  snapshot,
  projectRoot,
  openRows,
  onCancel,
  onSkipWorktree,
  onSkipScript,
  onOpenTerminal,
  threadRef,
  embedded = false,
}: WorktreeSetupCardProps & {
  embedded?: boolean;
}) {
  const gt = useGT();
  const running = snapshot.phase === "running";
  const checkingProject = snapshot.stages.some(
    (stage) => stage.id === "check-project" && stage.status === "running",
  );
  const slow = useDeadlinePassed(
    checkingProject ? null : worktreeSetupSlowAt(environmentId, snapshot),
  );
  const summary = useSetupRowOpen(openRows, worktreeSetupRowKey(snapshot, "summary"), false);
  const setupStage = snapshot.stages.find((stage) => stage.id === "setup-script");
  const showTerminal =
    onOpenTerminal && (setupStage?.status === "running" || setupStage?.status === "failed");
  const skip = worktreeSetupSkip(snapshot);
  const onSkip = skip && (skip === "script" ? onSkipScript : onSkipWorktree);
  const showHeader = !embedded && !running && snapshot.phase !== "done";
  const setupTerminal = useWorktreeSetupTerminal(onOpenTerminal ? threadRef : null, snapshot);
  const steps = (
    <SetupSteps
      environmentId={environmentId}
      snapshot={snapshot}
      projectRoot={projectRoot}
      openRows={openRows}
      terminal={setupTerminal && <WorktreeSetupTerminal terminal={setupTerminal} />}
    />
  );
  return (
    <section aria-label={gt`Worktree setup`} data-worktree-setup-phase={snapshot.phase}>
      {showHeader ? <SetupHeaderRow environmentId={environmentId} snapshot={snapshot} /> : null}
      {embedded ? (
        <CollapsedSummaryRow
          environmentId={environmentId}
          snapshot={snapshot}
          open={summary.open}
          onToggle={summary.toggle}
        />
      ) : (
        <div className={showHeader ? "pt-1.5" : undefined}>{steps}</div>
      )}

      {snapshot.phase === "failed" && snapshot.error ? (
        <p className="mt-1 ml-8 text-xs text-muted-foreground">{snapshot.error}</p>
      ) : null}

      {embedded ? (
        <Collapsible open={summary.open}>
          <CollapsiblePanel>
            <WorkLogList>{steps}</WorkLogList>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}

      <div className="mt-0.5 ml-[calc(--spacing(6)+2px-(--spacing(2)-1px))] flex flex-wrap items-center gap-0.5 empty:hidden">
        {showTerminal && (!embedded || summary.open) ? (
          <Button type="button" size="xs" variant="ghost-muted" onClick={onOpenTerminal}>
            <TerminalIcon aria-hidden />
            <T>Open terminal</T>
          </Button>
        ) : null}
        {slow && (onSkip || onCancel) ? (
          <div className="flex items-center gap-0.5 transition-opacity duration-150 ease-drawer starting:opacity-0 motion-reduce:transition-none">
            {onSkip ? (
              <Button type="button" size="xs" variant="ghost-muted" onClick={onSkip}>
                {skip === "script" ? <SkipForwardIcon aria-hidden /> : <FolderIcon aria-hidden />}
                {skip === "script" ? <T>Skip script</T> : <T>Skip worktree</T>}
              </Button>
            ) : null}
            {onCancel ? (
              <Button type="button" size="xs" variant="ghost-muted" onClick={onCancel}>
                <XIcon aria-hidden />
                <T>Cancel</T>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
