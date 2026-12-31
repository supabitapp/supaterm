import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ScrollArea } from "../ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  type TableColumnProps,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";

export interface DiagnosticsColumn<Row> extends TableColumnProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly tone?: "strong" | "muted" | undefined;
  readonly wrap?: boolean;
  readonly className?: string | undefined;
  readonly renderCell: (row: Row) => ReactNode;
}

export function DiagnosticsTable<Row>({
  label,
  columns,
  rows,
  rowKey,
  empty,
  align = "middle",
}: {
  readonly label: string;
  readonly columns: ReadonlyArray<DiagnosticsColumn<Row>>;
  readonly rows: ReadonlyArray<Row>;
  readonly rowKey: (row: Row) => string;
  readonly empty: ReactNode;
  readonly align?: "middle" | "top";
}) {
  if (rows.length === 0) {
    return <p className="px-3.5 py-3 text-xs text-muted-foreground">{empty}</p>;
  }
  return (
    <ScrollArea chainVerticalScroll className="max-h-[min(64vh,44rem)] w-full max-w-full">
      <Table density="compact" stickyHeader aria-label={label} className="table-fixed">
        <TableHeader>
          <TableRow>
            {columns.map(({ title, subtitle, numeric, showFrom, className }) => (
              <TableHead key={title} numeric={numeric} showFrom={showFrom} className={className}>
                {title}
                {subtitle ? <span className="block">{subtitle}</span> : null}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map(({ title, numeric, showFrom, tone, wrap, renderCell }) => (
                <TableCell
                  key={title}
                  numeric={numeric}
                  showFrom={showFrom}
                  tone={tone}
                  className={cn(
                    align === "top" && "align-top",
                    wrap && "whitespace-normal wrap-anywhere",
                  )}
                >
                  {renderCell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollArea>
  );
}

export function TruncatedText({
  text,
  tooltip,
}: {
  readonly text: string;
  readonly tooltip?: string;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <span dir="ltr" className="block truncate">
          {text}
        </span>
      }
      label={tooltip ?? text}
      variant="code"
    />
  );
}
