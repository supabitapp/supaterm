import type { ComponentProps, ComponentType, ReactNode } from "react";

import { cn } from "../../lib/utils";

export const HOME_WIDGET_ROW_CLASS =
  "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function Root({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "flex size-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5",
        className,
      )}
      {...props}
    />
  );
}

function Header({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      className={cn("flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 px-3", className)}
      {...props}
    />
  );
}

function Title({
  icon: Icon,
  className,
  ...props
}: ComponentProps<"h2"> & { readonly icon: ComponentType<{ className?: string }> }) {
  return (
    <>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <h2 className={cn("min-w-0 truncate text-sm font-medium", className)} {...props} />
    </>
  );
}

function Body({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("@container/home-widget min-h-0 flex-1 overflow-y-auto px-1 pb-1", className)}
      {...props}
    />
  );
}

export const HomeWidgetCard = { Root, Header, Title, Body };

export function HomeWidgetList({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("flex flex-col", className)} {...props} />;
}

export function HomeWidgetEmpty({
  title,
  hint,
}: {
  readonly title: ReactNode;
  readonly hint: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-0.5 px-4 pb-2 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-balance text-muted-foreground">{hint}</p>
    </div>
  );
}

export function HomeWidgetCount({
  value,
  tone = "default",
}: {
  readonly value: number;
  readonly tone?: "default" | "attention";
}) {
  if (value === 0) return null;
  return (
    <span
      className={cn(
        "shrink-0 rounded-sm px-1 text-xs tabular-nums",
        tone === "attention"
          ? "bg-warning/16 font-medium text-warning-foreground"
          : "text-muted-foreground",
      )}
    >
      {value}
    </span>
  );
}
