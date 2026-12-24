import type { StorageCleanupReport, StorageCleanupReportEntry } from "@supaterm/contracts/settings";
import { fileDisplayName } from "@supaterm/shared/path";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatBytes } from "../../lib/formatBytes";
import { textDirection } from "../../textDirection";
import { StartTruncatedPath } from "../StartTruncatedPath";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

const CLEANUP_KIND_LABELS = {
  worktree: msg("Worktrees"),
  logs: msg("Rotated logs"),
  "browser-artifacts": msg("Browser artifacts"),
} as const satisfies Record<StorageCleanupReportEntry["kind"], unknown>;

const CLEANUP_CONTEXT_COLUMNS = [
  {
    key: "project",
    header: <T context="table column">Project</T>,
    text: fileDisplayName,
    cell: (path: string) => (
      <StartTruncatedPath path={path} className="block text-muted-foreground select-text" />
    ),
  },
  {
    key: "thread",
    header: <T context="table column">Thread</T>,
    text: (title: string) => title,
    cell: (title: string) => (
      <SharedTooltipTrigger
        render={
          <span
            className="block truncate text-muted-foreground select-text"
            dir={textDirection(title)}
          />
        }
        label={title}
      >
        {title}
      </SharedTooltipTrigger>
    ),
  },
  {
    key: "machine",
    header: <T context="table column">Machine</T>,
    text: (label: string) => label,
    cell: (label: string) => (
      <span className="block whitespace-normal text-muted-foreground wrap-anywhere select-text">
        {label}
      </span>
    ),
  },
] as const;

export function CleanupResults({
  reports,
}: {
  reports: readonly { readonly label: string; readonly report: StorageCleanupReport }[];
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const rows = reports.flatMap(({ label, report }) =>
    report.entries.map((entry, index) => ({
      key: `${label}:${entry.path ?? entry.kind}:${entry.threadId ?? index}`,
      entry,
      context: {
        project: entry.projectPath,
        thread: entry.threadTitle,
        machine: reports.length > 1 ? label : null,
      },
    })),
  );
  const visibleColumns = CLEANUP_CONTEXT_COLUMNS.filter(({ key }) =>
    rows.some(({ context }) => context[key]),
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
      {rows.length > 0 && (
        <div className="@container/cleanup-results px-1 sm:px-2">
          <Table aria-label={gt`Last run results`} className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead>
                  <T context="table column, the folder or files cleanup looked at">Item</T>
                </TableHead>
                {visibleColumns.map(({ key, header }) => (
                  <TableHead key={key} className="hidden w-36 @3xl/cleanup-results:table-cell">
                    {header}
                  </TableHead>
                ))}
                <TableHead className="w-24 text-right">
                  <T context="table column, disk space">Size</T>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ key, entry, context }) => {
                const contextLine = visibleColumns
                  .flatMap((column) => {
                    const value = context[column.key];
                    return value ? [column.text(value)] : [];
                  })
                  .join(" · ");
                return (
                  <TableRow key={key}>
                    <TableCell className="align-top whitespace-normal">
                      {entry.path ? (
                        <StartTruncatedPath
                          path={entry.path}
                          className="block text-sm text-foreground select-text"
                        />
                      ) : (
                        <span className="block truncate text-sm text-foreground">
                          {messages(CLEANUP_KIND_LABELS[entry.kind])}
                        </span>
                      )}
                      <span
                        className={`block wrap-anywhere select-text ${entry.outcome === "failed" ? "text-destructive" : "text-muted-foreground"}`}
                      >
                        {entry.reason}
                      </span>
                      {contextLine && (
                        <span className="block text-muted-foreground wrap-anywhere @3xl/cleanup-results:hidden">
                          {contextLine}
                        </span>
                      )}
                    </TableCell>
                    {visibleColumns.map((column) => {
                      const value = context[column.key];
                      return (
                        <TableCell
                          key={column.key}
                          className="hidden align-top @3xl/cleanup-results:table-cell"
                        >
                          {value && column.cell(value)}
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-right align-top">
                      {entry.outcome !== "failed" && (
                        <span className="tabular-nums text-muted-foreground">
                          {entry.bytes !== null && (
                            <span className="block">{formatBytes(entry.bytes)}</span>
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
                  </TableRow>
                );
              })}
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
