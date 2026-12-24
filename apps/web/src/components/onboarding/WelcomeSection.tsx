import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

// Each part of the page is one band: its label on the left, its rows on the right.
export function WelcomeSection({
  title,
  twoLineFirstRow = false,
  children,
}: {
  readonly title: string;
  readonly twoLineFirstRow?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid gap-x-10 border-b border-border/60 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
      <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start sm:justify-start">
        <h2
          className={cn(
            "text-sm leading-10 text-muted-foreground",
            twoLineFirstRow && "sm:pt-1 sm:leading-5",
          )}
        >
          {title}
        </h2>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

// Rows share one icon column, so names, checkboxes, and steps line up down the page.
export function RowIcon({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
      {children}
    </span>
  );
}
