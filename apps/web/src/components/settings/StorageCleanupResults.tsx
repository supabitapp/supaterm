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
      machine: reports.length > 1 ? label : null,
    })),
  );
  const showsSize = rows.some(
    ({ entry }) =>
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
      {rows.length > 0 && (
        <div className="px-1 sm:px-2">
          <Table aria-label={gt`Last run results`} className="table-fixed">
            <TableHeader className={showsSize ? undefined : "sr-only"}>
              <TableRow>
                <TableHead>
                  <T context="table column, the folder or files cleanup looked at">Item</T>
                </TableHead>
                {showsSize ? (
                  <TableHead className="w-24 text-right">
                    <T context="table column, disk space">Size</T>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ key, entry, machine }) => {
                const name =
                  entry.threadTitle ??
                  (entry.kind === "worktree" && entry.path
                    ? fileDisplayName(entry.path)
                    : messages(CLEANUP_KIND_LABELS[entry.kind]));
                const project = entry.projectPath ? fileDisplayName(entry.projectPath) : null;
                return (
                  <TableRow key={key}>
                    <TableCell className="align-top whitespace-normal">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <SharedTooltipTrigger
                            render={
                              <span
                                className="min-w-0 truncate text-sm font-medium text-foreground select-text"
                                dir={textDirection(name)}
                              />
                            }
                            label={name}
                          >
                            {name}
                          </SharedTooltipTrigger>
                          {project || machine ? (
                            <span className="max-w-[50%] shrink-0 truncate text-muted-foreground select-text">
                              {project ? <bdi>{project}</bdi> : null}
                              {project && machine ? " · " : null}
                              {machine ? <bdi>{machine}</bdi> : null}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={cn(
                            "block wrap-anywhere select-text",
                            entry.outcome === "failed"
                              ? "text-destructive"
                              : "text-muted-foreground",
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
                      <TableCell className="text-right align-top">
                        {entry.outcome !== "failed" && (
                          <span className="tabular-nums text-muted-foreground">
                            {entry.bytes !== null && (
                              <span className="block">{formatBytes(entry.bytes)}</span>
                            )}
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
