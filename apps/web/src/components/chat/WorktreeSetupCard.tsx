import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { worktreeSetupStageLabel } from "@supaterm/client-runtime/contract-labels";
import {
  worktreeSetupSkip,
  worktreeSetupSlowAt,
  worktreeSetupStageDetail,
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
  ChevronDownIcon,
  ChevronRightIcon,
} from "@supaterm/icons";

import { use, useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { MiddleTruncate } from "../ui/middle-truncate";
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
import {
  disclosureToggleProps,
  TimelineDisclosureContext,
  useTimelineDisclosure,
} from "./timelineDisclosure";
import { T, useGT, useMessages, msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

interface WorktreeSetupCardProps {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
  projectRoot?: string | undefined;
  onCancel: (() => void) | null;
  onSkipWorktree: (() => void) | null;
  onSkipScript: (() => void) | null;
  onOpenTerminal: (() => void) | null;
  threadRef: ScopedThreadRef | null;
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

function StageRow({
  environmentId,
  stage,
  setupRunning,
  setupEndedAt,
  scriptName,
  disclosure,
}: {
  environmentId: EnvironmentId;
  stage: WorktreeSetupStage;
  setupRunning: boolean;
  setupEndedAt: string | null;
  scriptName: string | null;
  /** Set on a finished card's step, which opens like a tool call; null if it has nothing to open. */
  disclosure?:
    | {
        open: boolean;
        onToggle: (target: EventTarget | null) => void;
        details: ReactNode;
      }
    | null
    | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const label =
    stage.id === "setup-script" && scriptName ? scriptName : worktreeSetupStageLabel(stage.id, m);
  const running = stage.status === "running";
  const trailing =
    stage.status === "pending"
      ? null
      : stage.status === "skipped"
        ? (stage.detail ?? gt({ context: "worktree setup stage status" })`skipped`)
        : stage.id === "checkout" && running && stage.percent !== null
          ? `${stage.percent}%`
          : disclosure && stage.status === "done"
            ? null
            : stage.detail;
  return (
    <WorkLogRow
      data-worktree-setup-stage={stage.id}
      data-worktree-setup-status={stage.status}
      onClick={disclosure ? (event) => disclosure.onToggle(event.target) : undefined}
      toggle={
        disclosure
          ? disclosureToggleProps(label, disclosure.open, (event) =>
              disclosure.onToggle(event.target),
            )
          : undefined
      }
      icon={
        <span className={cn("text-icon-muted", stage.status === "pending" && "opacity-40")}>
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
          {trailing && stage.status !== "failed" ? (
            <span
              dir="ltr"
              className="max-w-1/2 min-w-0 truncate text-xs text-muted-foreground tabular-nums"
            >
              {trailing}
            </span>
          ) : null}
          {stage.status !== "skipped" && stage.status !== "pending" ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums empty:hidden">
              <Elapsed
                environmentId={environmentId}
                startedAt={stage.startedAt}
                // A stage interrupted by the setup ending stops with it.
                endedAt={stage.endedAt ?? setupEndedAt}
                live={setupRunning}
              />
            </span>
          ) : null}
          {disclosure === undefined ? null : (
            <WorkLogDisclosureChevron open={disclosure?.open ?? null} />
          )}
        </>
      }
    >
      {disclosure ? (
        <Collapsible open={disclosure.open}>
          <CollapsiblePanel>{disclosure.details}</CollapsiblePanel>
        </Collapsible>
      ) : null}
    </WorkLogRow>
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
    branch: gt`Branch`,
    base: gt({ context: "git base branch" })`Base`,
    path: gt`Path`,
  };
  const { command, facts, message, output } = detail;
  return (
    <WorkLogDetails kind="panel">
      <div className={cn("space-y-1.5", workLogMonoClassName)}>
        {facts.length > 0 ? (
          <div className="text-foreground/85">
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
          <div className={failed ? "text-destructive-foreground" : "text-muted-foreground"}>
            {message}
          </div>
        ) : null}
      </div>
    </WorkLogDetails>
  );
}

const OUTPUT_TAIL_LINES = 4;
const OUTPUT_TAIL_SLOTS = Array.from({ length: OUTPUT_TAIL_LINES }, (_, slot) => slot);

function OutputTail({ lines, failed }: { lines: ReadonlyArray<string>; failed: boolean }) {
  const rows = OUTPUT_TAIL_SLOTS.map((slot) => ({
    slot,
    line: lines[lines.length - OUTPUT_TAIL_LINES + slot] ?? "",
  }));
  return (
    <pre
      className={cn(
        "mb-1 ml-8 overflow-hidden rounded-md border px-2.5 py-1.5 font-mono text-2xs leading-relaxed select-text",
        failed
          ? "border-destructive/20 bg-error-surface text-destructive-foreground"
          : "border-border bg-code text-muted-foreground",
      )}
    >
      {rows.map(({ slot, line }) => (
        <div key={slot} className="truncate whitespace-pre">
          {line.length === 0 ? "\u00a0" : line}
        </div>
      ))}
    </pre>
  );
}

function SetupDetails({
  snapshot,
  projectRoot,
}: Pick<WorktreeSetupCardProps, "snapshot" | "projectRoot">) {
  return (
    <dl className="ml-8 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 pt-1 pb-1.5 text-xs text-muted-foreground">
      {projectRoot ? (
        <>
          <dt className="text-foreground/80">
            <T>Project</T>
          </dt>
          <dd className="min-w-0 font-mono">
            <MiddleTruncate dir="ltr" value={projectRoot} className="flex" />
          </dd>
        </>
      ) : null}
      {snapshot.branch ? (
        <>
          <dt className="text-foreground/80">
            <T>Branch</T>
          </dt>
          <dd className="min-w-0 font-mono">
            <MiddleTruncate dir="ltr" value={snapshot.branch} className="flex" />
          </dd>
        </>
      ) : null}
      {snapshot.baseRef ? (
        <>
          <dt className="text-foreground/80">
            <T context="git base branch">Base</T>
          </dt>
          <dd className="min-w-0 font-mono">
            <MiddleTruncate dir="ltr" value={snapshot.baseRef} className="flex" />
          </dd>
        </>
      ) : null}
      {snapshot.worktreePath ? (
        <>
          <dt className="text-foreground/80">
            <T>Path</T>
          </dt>
          <dd className="min-w-0 font-mono">
            <MiddleTruncate dir="ltr" value={snapshot.worktreePath} className="flex" />
          </dd>
        </>
      ) : null}
      {snapshot.setupScript ? (
        <>
          <dt className="text-foreground/80">
            <T context="setup script">Setup</T>
          </dt>
          <dd className="truncate font-mono">{snapshot.setupScript.command}</dd>
        </>
      ) : null}
    </dl>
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
  onToggle: ReturnType<typeof useTimelineDisclosure>[1];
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
        <span className="text-icon-muted">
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
  const [detailsOpen, toggleDetails] = useTimelineDisclosure();
  const setupStage = snapshot.stages.find((stage) => stage.id === "setup-script");
  const showTerminal =
    onOpenTerminal && (setupStage?.status === "running" || setupStage?.status === "failed");
  const skip = worktreeSetupSkip(snapshot);
  const onSkip = skip && (skip === "script" ? onSkipScript : onSkipWorktree);
  const collapsed = embedded;
  const showHeader = !embedded && !running && snapshot.phase !== "done";
  const setupFailed = setupStage?.status === "failed";
  const setupTerminal = useWorktreeSetupTerminal(onOpenTerminal ? threadRef : null, snapshot);
  const terminalView =
    setupTerminal && (setupFailed || running) ? (
      <WorktreeSetupTerminal terminal={setupTerminal} />
    ) : null;
  const setupOutput = terminalView ? (
    <div className="ml-8">{terminalView}</div>
  ) : setupStage && setupStage.tail.length > 0 ? (
    <OutputTail lines={setupStage.tail} failed={setupFailed} />
  ) : null;

  const reportToggle = use(TimelineDisclosureContext);
  const [stepsOpen, setStepsOpen] = useState<Partial<Record<WorktreeSetupStage["id"], boolean>>>(
    {},
  );
  const stageDisclosure = (stage: WorktreeSetupStage) => {
    const detail = worktreeSetupStageDetail(snapshot, stage);
    if (!detail) return null;
    const open = stepsOpen[stage.id] ?? worktreeSetupStageStartsOpen(stage);
    return {
      open,
      onToggle: (target: EventTarget | null) => {
        reportToggle(target, open);
        setStepsOpen((current) => ({ ...current, [stage.id]: !open }));
      },
      details: (
        <StageDetails
          detail={detail}
          failed={stage.status === "failed"}
          terminal={stage.id === "setup-script" ? terminalView : null}
        />
      ),
    };
  };
  const stageRow = (stage: WorktreeSetupStage, disclosure?: ReturnType<typeof stageDisclosure>) => (
    <StageRow
      key={stage.id}
      environmentId={environmentId}
      stage={stage}
      setupRunning={running}
      setupEndedAt={snapshot.endedAt}
      scriptName={snapshot.setupScript?.name ?? null}
      disclosure={disclosure}
    />
  );
  const liveStages = () => (
    <div className={showHeader ? "pt-1.5" : undefined}>
      {snapshot.stages.map((stage) => (
        <div key={stage.id}>
          {stageRow(stage)}
          {stage.status === "failed" && stage.detail ? (
            <p className="mb-1 ml-8 wrap-anywhere text-xs text-destructive-foreground">
              {stage.detail}
            </p>
          ) : null}
          {stage.id === "setup-script" ? (
            <Collapsible open={setupOutput !== null && (stage.status === "running" || setupFailed)}>
              <CollapsiblePanel>{setupOutput}</CollapsiblePanel>
            </Collapsible>
          ) : null}
        </div>
      ))}
    </div>
  );
  const Icon = detailsOpen ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section aria-label={gt`Worktree setup`} data-worktree-setup-phase={snapshot.phase}>
      {showHeader ? <SetupHeaderRow environmentId={environmentId} snapshot={snapshot} /> : null}
      {collapsed ? (
        <CollapsedSummaryRow
          environmentId={environmentId}
          snapshot={snapshot}
          open={detailsOpen}
          onToggle={toggleDetails}
        />
      ) : (
        liveStages()
      )}

      {snapshot.phase === "failed" && snapshot.error ? (
        <p className="mt-1 ml-8 text-xs text-muted-foreground">{snapshot.error}</p>
      ) : null}

      <Collapsible open={detailsOpen}>
        <CollapsiblePanel>
          {collapsed ? (
            <WorkLogList>
              {snapshot.stages.map((stage) => stageRow(stage, stageDisclosure(stage)))}
            </WorkLogList>
          ) : (
            <SetupDetails
              snapshot={snapshot}
              projectRoot={checkingProject ? projectRoot : undefined}
            />
          )}
        </CollapsiblePanel>
      </Collapsible>

      <div className="mt-0.5 ml-[calc(--spacing(6)+2px-(--spacing(2)-1px))] flex flex-wrap items-center gap-0.5 empty:hidden">
        {!collapsed ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-expanded={detailsOpen}
            onClick={toggleDetails}
          >
            <Icon aria-hidden />
            <T>Details</T>
          </Button>
        ) : null}
        {showTerminal && (!collapsed || detailsOpen) ? (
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
