import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { isStaleProcessSignalMessage } from "@supaterm/client-runtime/process-signal";
import { ProcessSignalActions } from "./ProcessSignalActions";
import { resolveUsageAccess } from "@supaterm/client-runtime/state/usage-access";
import { environmentSession } from "../../state/session";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  AuthOrchestrationOperateScope,
  AuthEnvironmentMaintainScope,
} from "@supaterm/contracts/auth";
import type {
  ServerProcessDiagnosticsEntry,
  ServerProcessResourceHistorySummary,
  ServerProcessSignal,
} from "@supaterm/contracts/server";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  CheckIcon,
  CopyIcon,
  FolderOpenIcon,
  TriangleAlertIcon,
  ChevronDownIcon,
  ChevronRightIcon,
} from "@supaterm/icons";

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { useRef, useState, type ReactNode } from "react";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { cn } from "../../lib/utils";
import { useOpenInPreferredEditor } from "../../editorPreferences";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import {
  formatDiagnosticsDuration,
  formatProcessName,
  formatShortProcessName,
} from "./DiagnosticsSettings.logic";
import { DiagnosticsTable, TruncatedText } from "./DiagnosticsTable";
import { ExpandableText } from "./ExpandableText";
import { StatBlock } from "./StatBlock";
import { ResourceTelemetryDiagnostics } from "./ResourceTelemetryDiagnostics";
import {
  formatCpuPercent,
  formatCpuTime,
  formatHistoryWindowLabel,
} from "./ResourceTelemetryDiagnostics.logic";
import { SettingsLoadingNotice, SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSettingsScope } from "./SettingsScopeContext";
import { formatBytes } from "../../lib/formatBytes";
import { TelemetryExportSettings } from "./TelemetryExportSettings";
import { T, useGT, msg, useMessages, Var } from "gt-react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import type { MessageResolver } from "~/i18n/messages";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function RelativeTimeNoWrap(props: { value: DateTime.Utc }) {
  const relative = useRelativeTimeState(DateTime.formatIso(props.value));
  if (relative.status !== "relative") return null;
  return relative.suffix ? `${relative.value}\u00a0${relative.suffix}` : relative.value;
}

function StatsGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 @min-[36rem]/diagnostics:grid-cols-4">{children}</div>;
}

function TraceIdCell({ traceId }: { traceId: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    target: {
      target: "trace ID",
      unavailableMessage: msg("Clipboard API is unavailable while copying trace ID."),
      failureMessage: msg("Failed to copy trace ID to the clipboard."),
    },
    timeout: 1_200,
  });

  return (
    <div className="-my-1 flex min-w-0 items-center gap-2 font-mono text-2xs">
      <SharedTooltipTrigger
        render={<MiddleTruncate className="flex-1" value={traceId} showTitle={false} />}
        label={traceId}
        variant="code"
      />
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={copied ? gt`Copied trace ID` : gt`Copy trace ID`}
            onClick={() => copyToClipboard(traceId)}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        }
        label={copied ? gt`Copied` : gt`Copy full trace ID`}
      />
    </div>
  );
}

function formatProcessType(
  process: ServerProcessDiagnosticsEntry,
  resolve: MessageResolver,
): string {
  if (process.depth > 0) return resolve(msg("Subprocess"));
  if (/\b(codex|claude|opencode|cursor)\b/i.test(process.command))
    return resolve(msg({ context: "process type" })`Agent`);
  return resolve(msg({ context: "process type" })`Process`);
}

function ProcessNameCell({
  process,
  isExpanded,
  onToggle,
}: {
  process: ServerProcessDiagnosticsEntry;
  isExpanded: boolean;
  onToggle: (pid: number) => void;
}) {
  const gt = useGT();
  const name = formatProcessName(process);
  const hasChildren = process.childPids.length > 0;

  const Icon = isExpanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div
      className="grid min-w-0 grid-cols-[1.25rem_0.375rem_minmax(0,1fr)] items-center gap-2"
      style={{ paddingLeft: `${Math.min(process.depth, 6) * 10}px` }}
    >
      {hasChildren ? (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={isExpanded ? gt`Collapse ${{ name }}` : gt`Expand ${{ name }}`}
          onClick={() => onToggle(process.pid)}
        >
          <Icon className="size-3.5" />
        </Button>
      ) : (
        <span className="size-5 shrink-0" aria-hidden="true" />
      )}
      <span className="size-1.5 shrink-0 rounded-full bg-success/80" />
      <SharedTooltipTrigger
        render={
          <span dir="ltr" className="min-w-0 truncate font-medium text-foreground">
            {name}
          </span>
        }
        label={process.command}
        variant="code"
      />
    </div>
  );
}

function visibleProcessTree(
  processes: ReadonlyArray<ServerProcessDiagnosticsEntry>,
  collapsedPids: ReadonlySet<number>,
) {
  const visible: ServerProcessDiagnosticsEntry[] = [];
  let hiddenChildDepth: number | null = null;

  for (const process of processes) {
    if (hiddenChildDepth !== null) {
      if (process.depth > hiddenChildDepth) continue;
      hiddenChildDepth = null;
    }

    visible.push(process);
    if (collapsedPids.has(process.pid)) {
      hiddenChildDepth = process.depth;
    }
  }

  return visible;
}

function ProcessDiagnosticsTable({
  processes,
  canMaintainEnvironment,
  signalingPid,
  onSignal,
  emptyLabel,
}: {
  processes: ReadonlyArray<ServerProcessDiagnosticsEntry>;
  canMaintainEnvironment: boolean;
  signalingPid: number | null;
  onSignal: (process: ServerProcessDiagnosticsEntry, signal: ServerProcessSignal) => void;
  emptyLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const [collapsedPids, setCollapsedPids] = useState<ReadonlySet<number>>(() => new Set());
  const visibleProcesses = visibleProcessTree(processes, collapsedPids);

  const toggleProcess = (pid: number) => {
    setCollapsedPids((previous) => {
      const next = new Set(previous);
      if (next.has(pid)) {
        next.delete(pid);
      } else {
        next.add(pid);
      }
      return next;
    });
  };

  return (
    <div className="overflow-hidden rounded-b-xl border-t border-border/60">
      <DiagnosticsTable
        label={gt`Live processes`}
        rows={visibleProcesses}
        rowKey={(process) => `${process.pid}:${process.startTimeMs}`}
        empty={emptyLabel}
        columns={[
          {
            title: gt`Name`,
            className: "@3xl/table:w-[26%]",
            renderCell: (process) => (
              <ProcessNameCell
                process={process}
                isExpanded={!collapsedPids.has(process.pid)}
                onToggle={toggleProcess}
              />
            ),
          },
          {
            title: gt`CPU`,
            numeric: true,
            className: "w-18",
            renderCell: (process) => `${formatCpuPercent(process.cpuPercent)}%`,
          },
          {
            title: gt`Memory`,
            numeric: true,
            showFrom: "md",
            className: "w-22",
            renderCell: (process) => formatBytes(process.rssBytes),
          },
          {
            title: gt`Command`,
            showFrom: "3xl",
            tone: "muted",
            renderCell: (process) => <TruncatedText text={process.command} />,
          },
          {
            title: gt`PID`,
            numeric: true,
            showFrom: "xl",
            tone: "muted",
            className: "w-20",
            renderCell: (process) => process.pid,
          },
          {
            title: gt`Type`,
            showFrom: "3xl",
            tone: "muted",
            className: "w-28",
            renderCell: (process) => formatProcessType(process, m),
          },
          {
            title: gt`Kill`,
            className: "w-24 text-right",
            renderCell: (process) => (
              <ProcessSignalActions
                pid={process.pid}
                disabled={!canMaintainEnvironment || signalingPid === process.pid}
                onSignal={(signal) => onSignal(process, signal)}
              />
            ),
          },
        ]}
      />
    </div>
  );
}

const RESOURCE_HISTORY_WINDOWS = [
  { windowMs: 5 * 60_000, bucketMs: 30_000 },
  { windowMs: 15 * 60_000, bucketMs: 60_000 },
  { windowMs: 30 * 60_000, bucketMs: 2 * 60_000 },
  { windowMs: 60 * 60_000, bucketMs: 5 * 60_000 },
] as const;

function ResourceHistoryProcessNameCell({
  process,
  visualDepth,
}: {
  process: ServerProcessResourceHistorySummary;
  visualDepth: number;
}) {
  const gt = useGT();
  const name = formatShortProcessName(process);

  return (
    <div
      className="grid min-w-0 grid-cols-[1.25rem_0.375rem_minmax(0,1fr)] items-center gap-2"
      style={{ paddingLeft: `${Math.min(visualDepth, 6) * 10}px` }}
      aria-label={
        process.isServerRoot ? gt`Root process ${{ name }}` : gt`Child process ${{ name }}`
      }
    >
      <span className="size-5 shrink-0" aria-hidden="true" />
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          process.isServerRoot ? "bg-warning/90" : "bg-success/80",
        )}
      />
      <SharedTooltipTrigger
        render={
          <span dir="ltr" className="min-w-0 truncate font-medium text-foreground">
            {name}
          </span>
        }
        label={process.command}
        variant="code"
      />
    </div>
  );
}

function ProcessResourceHistoryChart({
  buckets,
}: {
  buckets: ReadonlyArray<{
    readonly startedAt: DateTime.Utc;
    readonly avgCpuPercent: number;
    readonly maxCpuPercent: number;
  }>;
}) {
  const gt = useGT();
  const maxCpuPercent = Math.max(1, ...buckets.map((bucket) => bucket.maxCpuPercent));

  return (
    <div className="border-t border-border/60 px-4 py-3 sm:px-5">
      <div className="flex h-28 items-end gap-1 overflow-hidden rounded-sm bg-muted/10 p-2">
        {buckets.map((bucket) => {
          const peakHeight = Math.max(2, (bucket.maxCpuPercent / maxCpuPercent) * 100);
          const averageHeight = Math.max(2, (bucket.avgCpuPercent / maxCpuPercent) * 100);
          return (
            <SharedTooltipTrigger
              key={DateTime.formatIso(bucket.startedAt)}
              render={
                <div className="flex h-full min-w-1 flex-1 items-end">
                  <div className="relative h-full w-full">
                    <span className="sr-only">
                      {gt`Average CPU ${{ average: formatCpuPercent(bucket.avgCpuPercent) }}%, peak CPU ${{ peak: formatCpuPercent(bucket.maxCpuPercent) }}%`}
                    </span>
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-t-sm bg-foreground/15 transition-colors"
                      style={{ height: `${peakHeight}%` }}
                    />
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-t-sm bg-foreground/60 transition-colors"
                      style={{ height: `${averageHeight}%` }}
                    />
                  </div>
                </div>
              }
              label={gt`Avg ${{ average: formatCpuPercent(bucket.avgCpuPercent) }}%, peak ${{ peak: formatCpuPercent(bucket.maxCpuPercent) }}%`}
            />
          );
        })}
      </div>
    </div>
  );
}

function ResourceHistoryWindowSelector({
  selectedWindowMs,
  onSelect,
}: {
  selectedWindowMs: number;
  onSelect: (windowMs: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <ToggleGroup
      aria-label={gt`Process history period`}
      variant="segmented"
      value={[String(selectedWindowMs)]}
      onValueChange={(next) => {
        const selected = RESOURCE_HISTORY_WINDOWS.find(
          (option) => String(option.windowMs) === next[0],
        );
        if (selected) onSelect(selected.windowMs);
      }}
    >
      {RESOURCE_HISTORY_WINDOWS.map((option) => (
        <Toggle key={option.windowMs} value={String(option.windowMs)}>
          {formatHistoryWindowLabel(option.windowMs, messages)}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function ProcessResourceHistoryTable({
  processes,
  emptyLabel,
}: {
  processes: ReadonlyArray<ServerProcessResourceHistorySummary>;
  emptyLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const shallowestChildDepth = processes.reduce<number | null>((minDepth, process) => {
    if (process.isServerRoot) return minDepth;
    return minDepth === null ? process.depth : Math.min(minDepth, process.depth);
  }, null);

  return (
    <div className="overflow-hidden rounded-b-xl border-t border-border/60">
      <DiagnosticsTable
        label={gt`Process resource history`}
        rows={processes}
        rowKey={(process) => process.processKey}
        empty={emptyLabel}
        columns={[
          {
            title: gt`Process`,
            className: "@4xl/table:w-[26%]",
            renderCell: (process) => (
              <ResourceHistoryProcessNameCell
                process={process}
                visualDepth={
                  process.isServerRoot || shallowestChildDepth === null
                    ? 0
                    : Math.max(1, process.depth - shallowestChildDepth + 1)
                }
              />
            ),
          },
          {
            title: gt`Command`,
            showFrom: "4xl",
            tone: "muted",
            renderCell: (process) => <TruncatedText text={process.command} />,
          },
          {
            title: gt`PID`,
            numeric: true,
            showFrom: "4xl",
            tone: "muted",
            className: "w-20",
            renderCell: (process) => process.pid,
          },
          {
            title: gt`CPU time`,
            numeric: true,
            showFrom: "xl",
            className: "w-20",
            renderCell: (process) => formatCpuTime(process.cpuSecondsApprox, m),
          },
          {
            title: gt`Current`,
            numeric: true,
            showFrom: "xl",
            className: "w-18",
            renderCell: (process) => `${formatCpuPercent(process.currentCpuPercent)}%`,
          },
          {
            title: gt`Average`,
            numeric: true,
            showFrom: "xl",
            className: "w-18",
            renderCell: (process) => `${formatCpuPercent(process.avgCpuPercent)}%`,
          },
          {
            title: gt`Peak`,
            numeric: true,
            className: "w-18",
            renderCell: (process) => `${formatCpuPercent(process.maxCpuPercent)}%`,
          },
          {
            title: gt`Max memory`,
            numeric: true,
            className: "w-26",
            renderCell: (process) => formatBytes(process.maxRssBytes),
          },
        ]}
      />
    </div>
  );
}

function DiagnosticsLastChecked({ checkedAt }: { checkedAt: DateTime.Utc | null }) {
  const gt = useGT();
  const relative = useRelativeTimeState(checkedAt ? DateTime.formatIso(checkedAt) : null);

  if (relative.status === "missing") {
    return (
      <span className="text-xs text-muted-foreground">
        <T>Checking</T>
      </span>
    );
  }

  if (relative.status === "invalid") {
    return (
      <span className="text-xs text-muted-foreground">
        <T>Checked unavailable</T>
      </span>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">
      {relative.suffix ? (
        <T context="the time is an elapsed time such as 5m">
          Checked{" "}
          <span className="font-mono tabular-nums">
            <Var>{relative.value}</Var>
          </span>{" "}
          ago
        </T>
      ) : (
        gt`Checked ${{ time: relative.value }}`
      )}
    </span>
  );
}

function DiagnosticsRefreshButton({
  isPending,
  label,
  onClick,
}: {
  isPending: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          disabled={isPending}
          onClick={onClick}
          aria-label={label}
        >
          <RefreshIcon refreshing={isPending} />
        </Button>
      }
      label={label}
    />
  );
}

export function DiagnosticsSettingsPanel() {
  const { environment } = useSettingsScope();
  // Signals and pending UI state belong to one environment, so a scope switch starts fresh.
  return <DiagnosticsSettingsBody key={environment?.environmentId ?? ""} />;
}

function DiagnosticsSettingsBody() {
  const m = useMessages();
  const gt = useGT();
  const countFormat = new Intl.NumberFormat(useFormattingLocale());
  const { environment, configPending } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const canMaintainEnvironment = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const observability = environment?.serverConfig?.observability;
  const availableEditors = environment?.serverConfig?.availableEditors;
  const canOpenHostEditor = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const session = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
    m,
  );
  const diagnosticsAccess = resolveUsageAccess(
    {
      connectionPhase: environment?.connection.phase ?? "available",
      session: session.data,
      hasSessionError: session.error !== null,
    },
    m,
  );
  const canReadDiagnostics = diagnosticsAccess.canReadDiagnostics;
  const signalServerProcess = useAtomCommand(serverEnvironment.signalProcess, {
    reportFailure: false,
  });
  const openInEditor = useOpenInPreferredEditor(environmentId, availableEditors ?? []);
  const [resourceWindowMs, setResourceWindowMs] = useState(15 * 60_000);
  const selectedResourceWindow =
    RESOURCE_HISTORY_WINDOWS.find((option) => option.windowMs === resourceWindowMs) ??
    RESOURCE_HISTORY_WINDOWS[1];
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    environmentId === null || !canReadDiagnostics
      ? null
      : serverEnvironment.traceDiagnostics({ environmentId, input: {} }),
    m,
  );
  const {
    data: processData,
    error: processError,
    isPending: isProcessPending,
    refresh: refreshProcesses,
  } = useEnvironmentQuery(
    environmentId === null || !canReadDiagnostics
      ? null
      : serverEnvironment.processDiagnostics({ environmentId, input: {} }),
    m,
  );
  const {
    data: resourceData,
    error: resourceError,
    isPending: isResourcePending,
    refresh: refreshResources,
  } = useEnvironmentQuery(
    environmentId === null || !canReadDiagnostics
      ? null
      : serverEnvironment.processResourceHistory({
          environmentId,
          input: {
            windowMs: selectedResourceWindow.windowMs,
            bucketMs: selectedResourceWindow.bucketMs,
          },
        }),
    m,
  );
  const [isOpeningLogsDirectory, setIsOpeningLogsDirectory] = useState(false);
  const [openLogsDirectoryError, setOpenLogsDirectoryError] = useState<string | null>(null);
  const [signalingPid, setSignalingPid] = useState<number | null>(null);
  const signalingPidRef = useRef<number | null>(null);

  const openLogsDirectory = () => {
    const logsDirectoryPath = observability?.logsDirectoryPath ?? null;
    if (!logsDirectoryPath) return;

    if (
      environmentId === null ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    setIsOpeningLogsDirectory(true);
    setOpenLogsDirectoryError(null);
    void (async () => {
      const result = await openInEditor(logsDirectoryPath);
      setIsOpeningLogsDirectory(false);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setOpenLogsDirectoryError(
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`Unable to open logs folder.`,
        );
      }
    })();
  };

  const isInitialLoading = isPending && data === null;
  const isProcessInitialLoading = isProcessPending && processData === null;
  const isResourceInitialLoading = isResourcePending && resourceData === null;
  // Wait for initial tables to stabilize search targets; later loads must preserve export drafts.
  const [exportFormEnvironmentId, setExportFormEnvironmentId] =
    useState<typeof environmentId>(null);
  if (
    exportFormEnvironmentId !== environmentId &&
    canReadDiagnostics &&
    !isInitialLoading &&
    !isProcessInitialLoading &&
    !isResourceInitialLoading
  ) {
    setExportFormEnvironmentId(environmentId);
  }
  const signalProcess = (process: ServerProcessDiagnosticsEntry, signal: ServerProcessSignal) => {
    if (
      environmentId === null ||
      signalingPidRef.current !== null ||
      !readEnvironmentScope(environmentId, AuthEnvironmentMaintainScope)
    )
      return;
    signalingPidRef.current = process.pid;
    setSignalingPid(process.pid);
    void signalServerProcess({
      environmentId,
      input: { pid: process.pid, startTimeMs: process.startTimeMs, signal },
    })
      .then((result) => {
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            toastManager.add({
              type: "error",
              title: gt`Could not send ${{ signal }}`,
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, m) ?? error.message)
                  : gt`Failed to send ${{ signal }}.`,
            });
          }
          return;
        }
        if (!result.value.signaled) {
          const message = Option.getOrUndefined(result.value.message);
          refreshProcesses();
          if (isStaleProcessSignalMessage(message)) {
            toastManager.add({
              type: "info",
              title: gt`Process already exited`,
              description: gt`The process is not a child of the Supaterm Server. It might already have exited.`,
            });
            return;
          }

          toastManager.add({
            type: "error",
            title: gt`Could not send ${{ signal }}`,
            description: message ?? gt`Failed to send ${{ signal }}.`,
          });
          return;
        }
        refreshProcesses();
      })
      .finally(() => {
        signalingPidRef.current = null;
        setSignalingPid(null);
      });
  };

  const processDiagnosticsError = processData ? Option.getOrNull(processData.error) : null;
  const processResourceError = resourceData ? Option.getOrNull(resourceData.error) : null;
  const traceDiagnosticsError = data ? Option.getOrNull(data.error) : null;
  const traceDiagnosticsPartialFailure = data
    ? Option.getOrElse(data.partialFailure, () => false)
    : false;

  if (environmentId === null && configPending) {
    return (
      <SettingsPageContainer>
        <SettingsLoadingNotice />
      </SettingsPageContainer>
    );
  }

  if (!canReadDiagnostics) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          {environmentId === null
            ? gt`Connect an environment to see diagnostics.`
            : diagnosticsAccess.isPending
              ? gt`Checking diagnostics access…`
              : diagnosticsAccess.error}
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer width="expanded" className="@container/diagnostics">
      <ResourceTelemetryDiagnostics environmentId={environmentId} />

      <SettingsSection
        title={gt`Live processes`}
        headerAction={
          <div className="flex items-center gap-1.5">
            <DiagnosticsLastChecked checkedAt={processData?.readAt ?? null} />
            <DiagnosticsRefreshButton
              isPending={isProcessPending}
              label={gt`Refresh process diagnostics`}
              onClick={refreshProcesses}
            />
          </div>
        }
      >
        <StatsGrid>
          <StatBlock
            label={gt`Child processes`}
            value={processData ? countFormat.format(processData.processCount) : "..."}
          />
          <StatBlock
            label={gt`CPU`}
            value={processData ? `${formatCpuPercent(processData.totalCpuPercent)}%` : "..."}
            tooltip={gt`Total CPU across live child processes of the current server process. The desktop shell and other parent processes are not included.`}
          />
          <StatBlock
            label={gt`Memory`}
            value={processData ? formatBytes(processData.totalRssBytes) : "..."}
            tooltip={gt`Total resident memory across live child processes of the current server process. The desktop shell and other parent processes are not included.`}
          />
          <StatBlock
            label={gt`Server PID`}
            value={processData ? String(processData.serverPid) : "..."}
          />
        </StatsGrid>
        {processDiagnosticsError || processError ? (
          <div className="space-y-2 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground sm:px-5">
            {processDiagnosticsError ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{processDiagnosticsError.message}</span>
              </div>
            ) : null}
            {processError ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{processError}</span>
              </div>
            ) : null}
          </div>
        ) : null}
        <ProcessDiagnosticsTable
          processes={processData?.processes ?? []}
          canMaintainEnvironment={canMaintainEnvironment}
          signalingPid={signalingPid}
          onSignal={signalProcess}
          emptyLabel={
            isProcessInitialLoading
              ? gt`Loading live processes...`
              : gt`No live descendant processes found.`
          }
        />
      </SettingsSection>

      <SettingsSection
        title={gt`Resource history`}
        headerAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <ResourceHistoryWindowSelector
              selectedWindowMs={resourceWindowMs}
              onSelect={setResourceWindowMs}
            />
            <div className="flex items-center gap-1.5">
              <DiagnosticsLastChecked checkedAt={resourceData?.readAt ?? null} />
              <DiagnosticsRefreshButton
                isPending={isResourcePending}
                label={gt`Refresh resource history`}
                onClick={refreshResources}
              />
            </div>
          </div>
        }
      >
        <StatsGrid>
          <StatBlock
            label={gt`CPU time`}
            value={resourceData ? formatCpuTime(resourceData.totalCpuSecondsApprox, m) : "..."}
            tooltip={gt`Approximate active CPU time for the Supaterm server root process and its descendants during the selected window. It grows only while sampled processes use CPU and older samples leave as the window moves.`}
          />
          <StatBlock
            label={gt`Samples`}
            value={resourceData ? countFormat.format(resourceData.retainedSampleCount) : "..."}
            tooltip={gt`In-memory process samples retained by the server. The server samples only while diagnostics is open, and this resets when the server restarts.`}
          />
          <StatBlock
            label={gt`Interval`}
            value={
              resourceData
                ? resourceData.sampleIntervalMs === 0
                  ? gt`On demand`
                  : formatDiagnosticsDuration(resourceData.sampleIntervalMs)
                : "..."
            }
          />
          <StatBlock
            label={gt`Processes`}
            value={resourceData ? countFormat.format(resourceData.topProcesses.length) : "..."}
          />
        </StatsGrid>
        {processResourceError || resourceError ? (
          <div className="space-y-2 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground sm:px-5">
            {processResourceError ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{processResourceError.message}</span>
              </div>
            ) : null}
            {resourceError ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{resourceError}</span>
              </div>
            ) : null}
          </div>
        ) : null}
        <ProcessResourceHistoryChart buckets={resourceData?.buckets ?? []} />
        <ProcessResourceHistoryTable
          processes={resourceData?.topProcesses ?? []}
          emptyLabel={
            isResourceInitialLoading
              ? gt`Collecting process resource samples...`
              : gt`No process resource samples found for this window.`
          }
        />
      </SettingsSection>

      <SettingsSection
        title={gt`Trace diagnostics`}
        headerAction={
          <div className="flex items-center gap-1.5">
            <DiagnosticsLastChecked checkedAt={data?.readAt ?? null} />
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  disabled={
                    !canOpenHostEditor ||
                    !observability?.logsDirectoryPath ||
                    isOpeningLogsDirectory
                  }
                  onClick={openLogsDirectory}
                  aria-label={gt`Open logs folder`}
                >
                  <FolderOpenIcon />
                </Button>
              }
              label={
                <>
                  <T>Open logs folder</T>
                </>
              }
            />
            <DiagnosticsRefreshButton
              isPending={isPending}
              label={gt`Refresh trace diagnostics`}
              onClick={refresh}
            />
          </div>
        }
      >
        <StatsGrid>
          <StatBlock
            label={gt`Spans`}
            value={data ? countFormat.format(data.recordCount) : "..."}
          />
          <StatBlock
            label={gt`Failures`}
            value={data ? countFormat.format(data.failureCount) : "..."}
            tone={data && data.failureCount > 0 ? "danger" : "default"}
          />
          <StatBlock
            label={gt`Slow spans`}
            value={data ? countFormat.format(data.slowSpanCount) : "..."}
            tooltip={
              data
                ? gt`Spans with a duration of ${{ duration: formatDiagnosticsDuration(data.slowSpanThresholdMs) }} or longer.`
                : gt`Spans at or above the configured slow-span threshold.`
            }
            tone={data && data.slowSpanCount > 0 ? "warning" : "default"}
          />
          <StatBlock
            label={gt`Parse errors`}
            value={data ? countFormat.format(data.parseErrorCount) : "..."}
            tone={data && data.parseErrorCount > 0 ? "warning" : "default"}
          />
        </StatsGrid>
        {openLogsDirectoryError || traceDiagnosticsError || error ? (
          <div className="space-y-2 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground sm:px-5">
            {openLogsDirectoryError ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{openLogsDirectoryError}</span>
              </div>
            ) : null}
            {traceDiagnosticsError ? (
              <div
                className={cn(
                  "flex items-start gap-2",
                  traceDiagnosticsPartialFailure ? "text-warning-foreground" : "text-destructive",
                )}
              >
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>
                  {traceDiagnosticsPartialFailure
                    ? gt`Some trace files could not be read, so diagnostics may be incomplete. ${{ message: traceDiagnosticsError.message }}`
                    : traceDiagnosticsError.message}
                </span>
              </div>
            ) : null}
            {error ? (
              <div className="flex items-start gap-2 text-destructive">
                <TriangleAlertIcon className="size-3.5 h-lh shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection title={gt`Latest failures`}>
        <DiagnosticsTable
          label={gt`Latest failures`}
          align="top"
          rows={data?.latestFailures ?? []}
          rowKey={(row) => `${row.traceId}:${row.spanId}`}
          empty={isInitialLoading ? gt`Loading failures...` : gt`No failed spans found.`}
          columns={[
            {
              title: gt`Span`,
              tone: "strong",
              className: "w-1/3",
              wrap: true,
              renderCell: (row) => row.name,
            },
            {
              title: gt`Cause`,
              tone: "muted",
              wrap: true,
              renderCell: (row) => <ExpandableText text={row.cause} />,
            },
            {
              title: gt`Duration`,
              numeric: true,
              showFrom: "xl",
              className: "w-20",
              renderCell: (row) => formatDiagnosticsDuration(row.durationMs),
            },
            {
              title: gt`Ended`,
              numeric: true,
              className: "w-22",
              renderCell: (row) => <RelativeTimeNoWrap value={row.endedAt} />,
            },
          ]}
        />
      </SettingsSection>

      <SettingsSection title={gt`Most common failures`}>
        <DiagnosticsTable
          label={gt`Most common failures`}
          align="top"
          rows={data?.commonFailures ?? []}
          rowKey={(row) => `${row.name}:${row.cause}`}
          empty={isInitialLoading ? gt`Loading failure groups...` : gt`No repeated failures found.`}
          columns={[
            {
              title: gt`Span`,
              tone: "strong",
              className: "w-1/3",
              wrap: true,
              renderCell: (row) => row.name,
            },
            {
              title: gt`Cause`,
              tone: "muted",
              wrap: true,
              renderCell: (row) => <ExpandableText text={row.cause} />,
            },
            {
              title: gt`Count`,
              numeric: true,
              className: "w-16",
              renderCell: (row) => countFormat.format(row.count),
            },
            {
              title: gt`Last seen`,
              numeric: true,
              showFrom: "xl",
              className: "w-22",
              renderCell: (row) => <RelativeTimeNoWrap value={row.lastSeenAt} />,
            },
          ]}
        />
      </SettingsSection>

      <SettingsSection title={gt`Slowest spans`}>
        <DiagnosticsTable
          label={gt`Slowest spans`}
          align="top"
          rows={data?.slowestSpans ?? []}
          rowKey={(row) => `${row.traceId}:${row.spanId}`}
          empty={isInitialLoading ? gt`Loading slow spans...` : gt`No spans found.`}
          columns={[
            {
              title: gt`Span`,
              tone: "strong",
              wrap: true,
              renderCell: (row) => row.name,
            },
            {
              title: gt`Trace`,
              showFrom: "xl",
              tone: "muted",
              className: "w-48",
              renderCell: (row) => <TraceIdCell traceId={row.traceId} />,
            },
            {
              title: gt`Duration`,
              numeric: true,
              className: "w-20",
              renderCell: (row) => formatDiagnosticsDuration(row.durationMs),
            },
            {
              title: gt`Ended`,
              numeric: true,
              className: "w-22",
              renderCell: (row) => <RelativeTimeNoWrap value={row.endedAt} />,
            },
          ]}
        />
      </SettingsSection>

      <SettingsSection title={gt`Span logs`}>
        <DiagnosticsTable
          label={gt`Span logs`}
          align="top"
          rows={data?.latestWarningAndErrorLogs ?? []}
          rowKey={(row) =>
            `${row.traceId}:${row.spanId}:${DateTime.formatIso(row.seenAt)}:${row.message}`
          }
          empty={isInitialLoading ? gt`Loading recent logs...` : gt`No warnings or errors found.`}
          columns={[
            {
              title: gt`Span`,
              wrap: true,
              renderCell: (row) => (
                <>
                  <span className="block font-medium wrap-anywhere">{row.spanName}</span>
                  <ExpandableText
                    className="text-muted-foreground"
                    collapsedClassName="line-clamp-2"
                    expandLabel={gt`Show full message`}
                    text={row.message}
                  />
                </>
              ),
            },
            {
              title: gt`Level`,
              className: "w-18",
              renderCell: (row) => (
                <Badge variant={/warn/i.test(row.level) ? "warning" : "error"}>{row.level}</Badge>
              ),
            },
            {
              title: gt`Trace`,
              showFrom: "xl",
              tone: "muted",
              className: "w-48",
              renderCell: (row) => <TraceIdCell traceId={row.traceId} />,
            },
            {
              title: gt`Time`,
              numeric: true,
              className: "w-22",
              renderCell: (row) => <RelativeTimeNoWrap value={row.seenAt} />,
            },
          ]}
        />
      </SettingsSection>

      <SettingsSection title={gt`Top span names`}>
        <DiagnosticsTable
          label={gt`Top span names`}
          align="top"
          rows={data?.topSpansByCount ?? []}
          rowKey={(row) => row.name}
          empty={isInitialLoading ? gt`Loading span names...` : gt`No spans found.`}
          columns={[
            {
              title: gt`Span`,
              tone: "strong",
              wrap: true,
              renderCell: (row) => row.name,
            },
            {
              title: gt`Count`,
              numeric: true,
              className: "w-20",
              renderCell: (row) => countFormat.format(row.count),
            },
            {
              title: gt`Failures`,
              numeric: true,
              className: "w-20",
              renderCell: (row) => countFormat.format(row.failureCount),
            },
            {
              title: gt`Average`,
              numeric: true,
              showFrom: "xl",
              className: "w-20",
              renderCell: (row) => formatDiagnosticsDuration(row.averageDurationMs),
            },
            {
              title: gt`Max`,
              numeric: true,
              showFrom: "xl",
              className: "w-20",
              renderCell: (row) => formatDiagnosticsDuration(row.maxDurationMs),
            },
          ]}
        />
      </SettingsSection>
      {exportFormEnvironmentId === environmentId && <TelemetryExportSettings />}
    </SettingsPageContainer>
  );
}
