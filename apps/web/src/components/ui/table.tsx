import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from "@supaterm/icons";
import * as React from "react";

import { cn } from "~/lib/utils";

/** Columns that hide while the table is narrower than this, instead of making it scroll sideways. */
const SHOW_FROM = {
  md: "hidden @md/table:table-cell",
  xl: "hidden @xl/table:table-cell",
  "3xl": "hidden @3xl/table:table-cell",
  "4xl": "hidden @4xl/table:table-cell",
  "5xl": "hidden @5xl/table:table-cell",
} as const;

interface TableColumnProps {
  readonly numeric?: boolean | undefined;
  readonly showFrom?: keyof typeof SHOW_FROM | undefined;
}

function Table({
  className,
  density = "default",
  stickyHeader = false,
  ...props
}: React.ComponentProps<"table"> & {
  /** `compact` is for monitoring tables, whose rows are read together. */
  density?: "default" | "compact";
  /** For a table inside a scroller of its own, which then also scrolls it sideways. */
  stickyHeader?: boolean;
}) {
  return (
    <div
      data-slot="table-container"
      className={cn("@container/table relative w-full", !stickyHeader && "overflow-x-auto")}
    >
      <table
        data-slot="table"
        data-density={density}
        data-sticky-header={stickyHeader || undefined}
        className={cn(
          "group/table w-full caption-bottom",
          density === "compact" ? "text-xs" : "text-[0.8125rem]/5",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-0 [&_tr]:hover:bg-transparent",
        // Rows scroll under a sticky header, so it paints the card's surface below its own tint.
        "group-data-sticky-header/table:sticky group-data-sticky-header/table:top-0 group-data-sticky-header/table:z-10 group-data-sticky-header/table:bg-background group-data-sticky-header/table:bg-linear-to-b group-data-sticky-header/table:from-(--settings-surface,transparent) group-data-sticky-header/table:to-(--settings-surface,transparent)",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-foreground/8 transition-colors hover:bg-foreground/4 has-aria-expanded:bg-foreground/4 data-[state=selected]:bg-foreground/8",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  numeric = false,
  showFrom,
  ...props
}: React.ComponentProps<"th"> & TableColumnProps) {
  return (
    <th
      data-slot="table-head"
      scope="col"
      className={cn(
        "h-8 bg-foreground/4 px-2 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground first:ps-3.5 last:pe-3.5 [&:has([role=checkbox])]:pr-0",
        numeric && "text-right",
        showFrom && SHOW_FROM[showFrom],
        className,
      )}
      {...props}
    />
  );
}

type SortDirection = "ascending" | "descending";

/** Without `onSort` the label stays in place as plain text, for rows in an order of their own. */
function SortableTableHead({
  direction,
  onSort,
  numeric = false,
  children,
  ...props
}: Omit<React.ComponentProps<typeof TableHead>, "aria-sort"> & {
  direction: SortDirection | null;
  onSort: (() => void) | null;
}) {
  const Icon =
    direction === null
      ? ChevronsUpDownIcon
      : direction === "ascending"
        ? ArrowUpIcon
        : ArrowDownIcon;
  return (
    <TableHead aria-sort={onSort && direction ? direction : undefined} numeric={numeric} {...props}>
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "group/sort inline-flex h-7 cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            numeric && "flex-row-reverse",
            direction !== null && "text-foreground",
          )}
        >
          {children}
          <Icon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-muted-foreground",
              direction === null &&
                "opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100",
            )}
          />
        </button>
      ) : (
        children
      )}
    </TableHead>
  );
}

function TableCell({
  className,
  numeric = false,
  showFrom,
  tone = "default",
  ...props
}: React.ComponentProps<"td"> &
  TableColumnProps & {
    /** `strong` names the row; `muted` recedes behind the figures being compared. */
    tone?: "default" | "strong" | "muted" | undefined;
  }) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-10 px-2 py-1.5 align-middle whitespace-nowrap group-data-[density=compact]/table:h-8 group-data-[density=compact]/table:py-1 first:ps-3.5 last:pe-3.5 [&:has([role=checkbox])]:pr-0",
        numeric && "text-right tabular-nums",
        tone === "strong" && "font-medium",
        tone === "muted" && "text-muted-foreground",
        showFrom && SHOW_FROM[showFrom],
        className,
      )}
      {...props}
    />
  );
}

export {
  type SortDirection,
  type TableColumnProps,
  SortableTableHead,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
};
