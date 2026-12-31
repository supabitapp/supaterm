import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { visibleLinkedThreads } from "@supaterm/client-runtime/state/threads";
import { useAnyEnvironmentHiding, useEnvironmentThreadRefs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { useThreadTitle } from "../../state/threadTitles";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { StorageCleanupReport, StorageCleanupReportEntry } from "@supaterm/contracts/settings";
import { fileDisplayName } from "@supaterm/shared/path";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import { textDirection } from "../../textDirection";
import { cn } from "../../lib/utils";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

const CLEANUP_KIND_LABELS = {
  worktree: msg("Worktrees"),
  logs: msg("Rotated logs"),
  "browser-artifacts": msg("Browser artifacts"),
} as const satisfies Record<StorageCleanupReportEntry["kind"], unknown>;

function CleanupThread({
  environmentId,
  threadId,
  title,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  title: string;
}) {
  const ref = scopeThreadRef(environmentId, threadId);
  // Null for a thread deleted since, which has no page to open.
  const known = useThreadTitle(ref, environmentId);
  if (known === null) return title;
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(ref)}
      className="underline underline-offset-2 hover:text-foreground"
    >
      {title}
    </Link>
  );
}

function CleanupRows({
  environmentId,
  entries,
  machine,
  showsSize,
}: {
  environmentId: EnvironmentId;
  entries: StorageCleanupReport["entries"];
  machine: string | null;
  showsSize: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const archived = useEnvironmentQuery(
    orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }),
  ).data?.threads;
  const loadedThreadRefs = useEnvironmentThreadRefs(environmentId);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAnyEnvironmentHiding();
  const loadedIds = new Set(loadedThreadRefs.map((ref) => ref.threadId));
  const archivedIds = archived && new Set(archived.map((thread) => thread.id));
  const threads = entries.flatMap(({ threadId }) =>
    threadId && (loadedIds.has(threadId) || archivedIds?.has(threadId) === false)
      ? [{ id: threadId }]
      : [],
  );
  const visibleIds = new Set(
    visibleLinkedThreads(threads, environmentId, loadedThreadRefs, hiddenKeys, hidingAnywhere).map(
      ({ id }) => id,
    ),
  );
  return entries.map((entry, index) => {
    const name =
      entry.threadTitle ??
      (entry.kind === "worktree" && entry.path
        ? fileDisplayName(entry.path)
        : messages(CLEANUP_KIND_LABELS[entry.kind]));
    const project = entry.projectPath ? fileDisplayName(entry.projectPath) : null;
    return (
      <TableRow key={`${entry.path ?? entry.kind}:${entry.threadId ?? index}`}>
        <TableCell className="align-top whitespace-normal">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-baseline gap-2">
              <SharedTooltipTrigger
                render={
                  <span
                    className="min-w-0 truncate font-medium text-foreground select-text"
                    dir={textDirection(name)}
                  />
                }
                label={name}
              >
                {entry.threadId && visibleIds.has(entry.threadId) ? (
                  <CleanupThread
                    environmentId={environmentId}
                    threadId={entry.threadId}
                    title={name}
                  />
                ) : (
                  name
                )}
              </SharedTooltipTrigger>
              {project || machine ? (
                <span className="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground select-text">
                  {project ? <bdi>{project}</bdi> : null}
                  {project && machine ? " · " : null}
                  {machine ? <bdi>{machine}</bdi> : null}
                </span>
              ) : null}
            </span>
            <span
              className={cn(
                "block text-xs wrap-anywhere select-text",
                entry.outcome === "failed" ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {entry.reason}
            </span>
            {entry.path ? (
              <SharedTooltipTrigger
                render={
                  <span className="flex min-w-0 font-mono text-xs text-muted-foreground select-text" />
                }
                label={entry.path}
                variant="path"
              >
                <MiddleTruncate dir="ltr" value={entry.path} showTitle={false} />
              </SharedTooltipTrigger>
            ) : null}
          </div>
        </TableCell>
        {showsSize ? (
          <TableCell numeric className="align-top">
            {entry.outcome !== "failed" && (
              <span className="text-xs text-muted-foreground">
                {entry.bytes !== null && <span className="block">{formatBytes(entry.bytes)}</span>}
                {entry.bytesFreed !== undefined && (
                  <span className="block">{gt`${{ size: formatBytes(entry.bytesFreed) }} freed`}</span>
                )}
                {entry.files !== null && (
                  <span className="block">
                    {gt`${plural(
                      { count: entry.files },
                      {
                        one: part`${{ formatted: entry.files.toLocaleString(locale) }} file`,
                        other: part`${{ formatted: entry.files.toLocaleString(locale) }} files`,
                      },
                    )}`}
                  </span>
                )}
              </span>
            )}
          </TableCell>
        ) : null}
      </TableRow>
    );
  });
}

export function CleanupResults({
  reports,
}: {
  reports: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly report: StorageCleanupReport;
  }[];
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const entries = reports.flatMap(({ report }) => report.entries);
  const showsSize = entries.some(
    (entry) =>
      entry.outcome !== "failed" &&
      (entry.bytes !== null || entry.files !== null || entry.bytesFreed !== undefined),
  );
  const notes = reports.flatMap(({ label, report }) =>
    report.omittedCount > 0
      ? [
          gt`${plural(
            { omitted: report.omittedCount },
            {
              one: part`${{ environment: label }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more result.`,
              other: part`${{ environment: label }}: ${{ count: report.omittedCount.toLocaleString(locale) }} more results.`,
            },
          )}`,
        ]
      : report.entries.length === 0
        ? [gt`${{ environment: label }}: Nothing needed cleanup.`]
        : [],
  );
  return (
    <>
      {entries.length > 0 && (
        <div className="overflow-hidden rounded-[inherit]">
          <Table aria-label={gt`Last run results`} className="table-fixed">
            <TableHeader className={showsSize ? undefined : "sr-only"}>
              <TableRow>
                <TableHead>
                  <T context="table column, the folder or files cleanup looked at">Item</T>
                </TableHead>
                {showsSize ? (
                  <TableHead numeric className="w-24">
                    <T context="table column, disk space">Size</T>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map(({ environmentId, label, report }) =>
                report.entries.length > 0 ? (
                  <CleanupRows
                    key={environmentId}
                    environmentId={environmentId}
                    machine={reports.length > 1 ? label : null}
                    entries={report.entries}
                    showsSize={showsSize}
                  />
                ) : null,
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {notes.map((note) => (
        <p key={note} className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
          {note}
        </p>
      ))}
    </>
  );
}
