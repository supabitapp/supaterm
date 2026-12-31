import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from "@supaterm/icons";
import * as React from "react";

import { cn } from "~/lib/utils";

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div data-slot="table-container" className="relative w-full overflow-x-auto">
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-xs", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn("[&_tr]:border-b", className)} {...props} />;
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
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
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
  align = "start",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"th">, "align" | "aria-sort"> & {
  direction: SortDirection | null;
  onSort: (() => void) | null;
  align?: "start" | "end";
}) {
  const Icon =
    direction === null
      ? ChevronsUpDownIcon
      : direction === "ascending"
        ? ArrowUpIcon
        : ArrowDownIcon;
  return (
    <TableHead
      aria-sort={onSort && direction ? direction : undefined}
      className={cn(align === "end" && "text-right", className)}
      {...props}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={cn(
            "group/sort inline-flex h-8 cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            align === "end" && "flex-row-reverse",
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

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  );
}

export {
  type SortDirection,
  SortableTableHead,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
};
