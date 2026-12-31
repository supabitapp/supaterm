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
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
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
import { ScrollArea } from "../ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import {
  formatDiagnosticsDuration,
  formatProcessName,
  formatShortProcessName,
} from "./DiagnosticsSettings.logic";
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

function EmptyRows({ label }: { label: string }) {
  return <div className="px-4 py-4 text-xs text-muted-foreground sm:px-5">{label}</div>;
}

function DiagnosticsTable({
  label,
  columns,
  children,
}: {
  label: string;
  columns: ReadonlyArray<ComponentProps<typeof TableHead> & { readonly title: string }>;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-[inherit]">
      <Table density="compact" aria-label={label} className="min-w-80 table-fixed">
        <TableHeader>
          <TableRow>
            {columns.map(({ title, ...column }) => (
              <TableHead key={title} {...column}>
                {title}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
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
  emptyLabel?: string;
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
      <ScrollArea
        radius="none"
        chainVerticalScroll
        hideScrollbars
        className="max-h-[min(64vh,44rem)] w-full max-w-full"
      >
        <Table
          density="compact"
          scroll={false}
          aria-label={gt`Live processes`}
          className="min-w-104 table-fixed"
        >
          <TableHeader sticky>
            <TableRow>
              <TableHead className="@3xl/table:w-[26%]">
                <T>Name</T>
              </TableHead>
              <TableHead numeric className="w-18">
                <T>CPU</T>
              </TableHead>
              <TableHead numeric className="w-22">
                <T>Memory</T>
              </TableHead>
              <TableHead showFrom="3xl">
                <T>Command</T>
              </TableHead>
              <TableHead numeric showFrom="xl" className="w-20">
                <T>PID</T>
              </TableHead>
              <TableHead showFrom="3xl" className="w-28">
                <T>Type</T>
              </TableHead>
              <TableHead numeric className="w-24">
                <T>Kill</T>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleProcesses.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} tone="muted" className="whitespace-normal">
                  {emptyLabel ?? gt`No live descendant processes found.`}
                </TableCell>
              </TableRow>
            ) : null}
            {visibleProcesses.map((process) => (
              <TableRow key={`${process.pid}:${process.startTimeMs}`}>
                <TableCell>
                  <ProcessNameCell
                    process={process}
                    isExpanded={!collapsedPids.has(process.pid)}
                    onToggle={toggleProcess}
                  />
                </TableCell>
                <TableCell numeric>{formatCpuPercent(process.cpuPercent)}%</TableCell>
                <TableCell numeric>{formatBytes(process.rssBytes)}</TableCell>
                <TableCell showFrom="3xl">
                  <CommandText command={process.command} />
                </TableCell>
                <TableCell numeric showFrom="xl" tone="muted">
                  {process.pid}
                </TableCell>
                <TableCell showFrom="3xl" tone="muted">
                  <span className="block truncate">{formatProcessType(process, m)}</span>
                </TableCell>
                <TableCell>
                  <ProcessSignalActions
                    pid={process.pid}
                    disabled={!canMaintainEnvironment || signalingPid === process.pid}
                    onSignal={(signal) => onSignal(process, signal)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ScrollArea>
    </div>
  );
}

function CommandText({ command }: { command: string }) {
  return (
    <SharedTooltipTrigger
      render={
        <span dir="ltr" className="block truncate text-muted-foreground">
          {command}
        </span>
      }
      label={command}
      variant="code"
    />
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
    <div className="border-t border-border/60">
      <ScrollArea
        chainVerticalScroll
        scrollFade
        hideScrollbars
        className="max-h-[min(64vh,44rem)] w-full max-w-full"
      >
        <Table
          density="compact"
          scroll={false}
          aria-label={gt`Process resource history`}
          className="min-w-80 table-fixed"
        >
          <TableHeader sticky>
            <TableRow>
              <TableHead className="@4xl/table:w-[26%]">
                <T>Process</T>
              </TableHead>
              <TableHead numeric showFrom="xl" className="w-20">
                <T>CPU time</T>
              </TableHead>
              <TableHead numeric showFrom="xl" className="w-18">
                <T>Current</T>
              </TableHead>
              <TableHead numeric showFrom="xl" className="w-18">
                <T>Average</T>
              </TableHead>
              <TableHead numeric className="w-18">
                <T>Peak</T>
              </TableHead>
              <TableHead numeric className="w-26">
                <T>Max memory</T>
              </TableHead>
              <TableHead showFrom="4xl">
                <T>Command</T>
              </TableHead>
              <TableHead numeric showFrom="4xl" className="w-20">
                <T>PID</T>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {processes.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} tone="muted" className="whitespace-normal">
                  {emptyLabel}
                </TableCell>
              </TableRow>
            ) : null}
            {processes.map((process) => (
              <TableRow key={process.processKey}>
                <TableCell>
                  <ResourceHistoryProcessNameCell
                    process={process}
                    visualDepth={
                      process.isServerRoot || shallowestChildDepth === null
                        ? 0
                        : Math.max(1, process.depth - shallowestChildDepth + 1)
                    }
                  />
                </TableCell>
                <TableCell numeric showFrom="xl">
                  {formatCpuTime(process.cpuSecondsApprox, m)}
                </TableCell>
                <TableCell numeric showFrom="xl">
                  {formatCpuPercent(process.currentCpuPercent)}%
                </TableCell>
                <TableCell numeric showFrom="xl">
                  {formatCpuPercent(process.avgCpuPercent)}%
                </TableCell>
                <TableCell numeric>{formatCpuPercent(process.maxCpuPercent)}%</TableCell>
                <TableCell numeric>{formatBytes(process.maxRssBytes)}</TableCell>
                <TableCell showFrom="4xl">
                  <CommandText command={process.command} />
                </TableCell>
                <TableCell numeric showFrom="4xl" tone="muted">
                  {process.pid}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ScrollArea>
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
        {data && data.latestFailures.length > 0 ? (
          <DiagnosticsTable
            label={gt`Latest failures`}
            columns={[
              { title: gt`Span`, className: "w-1/3" },
              { title: gt`Cause` },
              { title: gt`Duration`, numeric: true, showFrom: "xl", className: "w-20" },
              { title: gt`Ended`, numeric: true, className: "w-22" },
            ]}
          >
            {data.latestFailures.map((failure) => (
              <TableRow key={`${failure.traceId}:${failure.spanId}`}>
                <TableCell tone="strong" className="align-top whitespace-normal wrap-anywhere">
                  {failure.name}
                </TableCell>
                <TableCell tone="muted" className="align-top whitespace-normal">
                  <ExpandableText text={failure.cause} />
                </TableCell>
                <TableCell numeric showFrom="xl" className="align-top">
                  {formatDiagnosticsDuration(failure.durationMs)}
                </TableCell>
                <TableCell numeric className="align-top">
                  <RelativeTimeNoWrap value={failure.endedAt} />
                </TableCell>
              </TableRow>
            ))}
          </DiagnosticsTable>
        ) : (
          <EmptyRows
            label={isInitialLoading ? gt`Loading failures...` : gt`No failed spans found.`}
          />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Most common failures`}>
        {data && data.commonFailures.length > 0 ? (
          <DiagnosticsTable
            label={gt`Most common failures`}
            columns={[
              { title: gt`Span`, className: "w-1/3" },
              { title: gt`Cause` },
              { title: gt`Count`, numeric: true, className: "w-16" },
              { title: gt`Last seen`, numeric: true, showFrom: "xl", className: "w-22" },
            ]}
          >
            {data.commonFailures.map((failure) => (
              <TableRow key={`${failure.name}:${failure.cause}`}>
                <TableCell tone="strong" className="align-top whitespace-normal wrap-anywhere">
                  {failure.name}
                </TableCell>
                <TableCell tone="muted" className="align-top whitespace-normal">
                  <ExpandableText text={failure.cause} />
                </TableCell>
                <TableCell numeric className="align-top">
                  {countFormat.format(failure.count)}
                </TableCell>
                <TableCell numeric showFrom="xl" className="align-top">
                  <RelativeTimeNoWrap value={failure.lastSeenAt} />
                </TableCell>
              </TableRow>
            ))}
          </DiagnosticsTable>
        ) : (
          <EmptyRows
            label={
              isInitialLoading ? gt`Loading failure groups...` : gt`No repeated failures found.`
            }
          />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Slowest spans`}>
        {data && data.slowestSpans.length > 0 ? (
          <DiagnosticsTable
            label={gt`Slowest spans`}
            columns={[
              { title: gt`Span` },
              { title: gt`Trace`, showFrom: "xl", className: "w-48" },
              { title: gt`Duration`, numeric: true, className: "w-20" },
              { title: gt`Ended`, numeric: true, className: "w-22" },
            ]}
          >
            {data.slowestSpans.map((span) => (
              <TableRow key={`${span.traceId}:${span.spanId}`}>
                <TableCell tone="strong" className="whitespace-normal wrap-anywhere">
                  {span.name}
                </TableCell>
                <TableCell showFrom="xl" tone="muted">
                  <TraceIdCell traceId={span.traceId} />
                </TableCell>
                <TableCell numeric>{formatDiagnosticsDuration(span.durationMs)}</TableCell>
                <TableCell numeric>
                  <RelativeTimeNoWrap value={span.endedAt} />
                </TableCell>
              </TableRow>
            ))}
          </DiagnosticsTable>
        ) : (
          <EmptyRows label={isInitialLoading ? gt`Loading slow spans...` : gt`No spans found.`} />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Span logs`}>
        {data && data.latestWarningAndErrorLogs.length > 0 ? (
          <DiagnosticsTable
            label={gt`Span logs`}
            columns={[
              { title: gt`Span` },
              { title: gt`Level`, className: "w-18" },
              { title: gt`Trace`, showFrom: "xl", className: "w-48" },
              { title: gt`Time`, numeric: true, className: "w-22" },
            ]}
          >
            {data.latestWarningAndErrorLogs.map((event) => (
              <TableRow
                key={`${event.traceId}:${event.spanId}:${DateTime.formatIso(event.seenAt)}:${event.message}`}
              >
                <TableCell className="align-top whitespace-normal">
                  <span className="block font-medium wrap-anywhere">{event.spanName}</span>
                  <ExpandableText
                    className="text-muted-foreground"
                    collapsedClassName="line-clamp-2"
                    expandLabel={gt`Show full message`}
                    text={event.message}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <Badge variant={/warn/i.test(event.level) ? "warning" : "error"}>
                    {event.level}
                  </Badge>
                </TableCell>
                <TableCell showFrom="xl" tone="muted" className="align-top">
                  <TraceIdCell traceId={event.traceId} />
                </TableCell>
                <TableCell numeric className="align-top">
                  <RelativeTimeNoWrap value={event.seenAt} />
                </TableCell>
              </TableRow>
            ))}
          </DiagnosticsTable>
        ) : (
          <EmptyRows
            label={isInitialLoading ? gt`Loading recent logs...` : gt`No warnings or errors found.`}
          />
        )}
      </SettingsSection>

      <SettingsSection title={gt`Top span names`}>
        {data && data.topSpansByCount.length > 0 ? (
          <DiagnosticsTable
            label={gt`Top span names`}
            columns={[
              { title: gt`Span` },
              { title: gt`Count`, numeric: true, className: "w-20" },
              { title: gt`Failures`, numeric: true, className: "w-20" },
              { title: gt`Average`, numeric: true, showFrom: "xl", className: "w-20" },
              { title: gt`Max`, numeric: true, showFrom: "xl", className: "w-20" },
            ]}
          >
            {data.topSpansByCount.map((span) => (
              <TableRow key={span.name}>
                <TableCell tone="strong" className="whitespace-normal wrap-anywhere">
                  {span.name}
                </TableCell>
                <TableCell numeric>{countFormat.format(span.count)}</TableCell>
                <TableCell numeric>{countFormat.format(span.failureCount)}</TableCell>
                <TableCell numeric showFrom="xl">
                  {formatDiagnosticsDuration(span.averageDurationMs)}
                </TableCell>
                <TableCell numeric showFrom="xl">
                  {formatDiagnosticsDuration(span.maxDurationMs)}
                </TableCell>
              </TableRow>
            ))}
          </DiagnosticsTable>
        ) : (
          <EmptyRows label={isInitialLoading ? gt`Loading span names...` : gt`No spans found.`} />
        )}
      </SettingsSection>
      {exportFormEnvironmentId === environmentId && <TelemetryExportSettings />}
    </SettingsPageContainer>
  );
}
