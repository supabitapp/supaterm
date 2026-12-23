import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/**
 * A sidebar row's icon and the lines beside it. A null icon keeps its column, so titles line up
 * under a project heading; an undefined one gives the lines the whole row.
 */
export function SidebarRowContent({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-8 min-w-0 grid-cols-[auto_minmax(0,1fr)] content-center gap-x-2 px-2.5 py-1">
      {icon === undefined ? null : (
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">{icon}</span>
      )}
      <div className={cn("min-w-0", icon === undefined && "col-span-full")}>{children}</div>
    </div>
  );
}

export function SidebarRowLine({
  title = false,
  children,
}: {
  /** The line with the row's title. The others are smaller. */
  title?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs text-secondary-label",
        title ? "min-h-5" : "min-h-4.5",
      )}
    >
      {children}
    </div>
  );
}
