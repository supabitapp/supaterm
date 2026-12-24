import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { EmptyMedia } from "./ui/empty";

export function PageEmptyState({
  icon,
  title,
  description,
  children,
  className,
}: {
  icon: ReactNode;
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-150 flex-col items-center gap-7 text-center [&_[data-slot=empty-media]]:mb-0",
        className,
      )}
    >
      <EmptyMedia variant="icon">{icon}</EmptyMedia>
      <div className="flex max-w-120 flex-col gap-1.5">
        <h2 className="text-base font-semibold text-balance text-foreground">{title}</h2>
        <p className="text-balance text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

export function PageEmptyTiles({
  title,
  wide = false,
  children,
}: {
  title?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("@container flex w-full flex-col gap-2 text-start", !wide && "max-w-105")}>
      {title ? (
        <h3 className="flex min-h-7 items-center text-sm text-muted-foreground">{title}</h3>
      ) : null}
      <div
        className={cn(
          "grid gap-3",
          wide ? "@2xl:auto-cols-fr @2xl:grid-flow-col" : "@sm:auto-cols-fr @sm:grid-flow-col",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function PageEmptyTile({
  icon,
  title,
  description,
  aside,
  plain = false,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  description: ReactNode;
  aside?: ReactNode;
  plain?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1",
        !plain && "rounded-xl border border-border/60 bg-card/40 p-3 shadow-xs/5",
      )}
    >
      {aside ? (
        <span className="mb-1 flex flex-wrap items-center justify-between gap-2 text-muted-foreground [&>svg]:size-3.5 [&>svg]:shrink-0">
          {icon}
          {aside}
        </span>
      ) : null}
      <span className="flex items-center gap-2 text-sm text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
        {aside ? null : icon}
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{description}</span>
      {children ? <div className="mt-auto -ms-2 flex pt-2">{children}</div> : null}
    </div>
  );
}
