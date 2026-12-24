import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

const CARD_SURFACE_CLASS =
  "bg-background bg-linear-to-b from-(--settings-surface) to-(--settings-surface)";

export const DIAGNOSTICS_WIDE_ONLY_CELL_CLASS = "hidden @4xl/diagnostics:table-cell";

// The hairline shows only while the table overflows its scroller, when cells pass under the column.
export const DIAGNOSTICS_STICKY_CELL_CLASS = cn(
  "sticky end-0 before:absolute before:inset-y-0 before:start-0 before:hidden before:w-px before:bg-border/60 in-data-has-overflow-x:before:block",
  CARD_SURFACE_CLASS,
);

export function diagnosticsZeroClass(value: number): string {
  return value > 0 ? "text-foreground" : "text-muted-foreground";
}

export function DiagnosticsTableHead({
  sticky = false,
  children,
}: {
  sticky?: boolean;
  children: ReactNode;
}) {
  return (
    <thead
      className={cn(
        "border-b border-border/60 text-xs text-muted-foreground [&_th]:py-2 [&_th]:font-medium [&_th]:whitespace-nowrap",
        sticky && cn("sticky top-0 z-10", CARD_SURFACE_CLASS),
      )}
    >
      {children}
    </thead>
  );
}
