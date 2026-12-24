import { ChevronDownIcon } from "@supaterm/icons";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { CollapsibleTrigger } from "../ui/collapsible";

export function SettingsStatusRow({
  label,
  icon,
  dotClassName,
  children,
  summary,
  toggleLabel,
}: {
  label: string;
  icon: ReactNode;
  dotClassName: string;
  children: ReactNode;
  summary: ReactNode;
  toggleLabel: string | null;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-start gap-2 px-3 py-2.5 sm:px-4">
      {icon ? (
        <span
          className="relative inline-flex size-5 shrink-0 items-center justify-center"
          aria-hidden
        >
          {icon}
          <span className="pointer-events-none absolute -left-1 -top-1 flex size-3 items-center justify-center rounded-full bg-background before:absolute before:inset-0 before:rounded-full before:bg-card/40 in-data-settings-page-scroll:before:bg-foreground/[0.035] dark:in-data-settings-page-scroll:before:bg-foreground/5">
            <span className={cn("relative size-2 rounded-full", dotClassName)} />
          </span>
        </span>
      ) : (
        <span className={cn("size-2 shrink-0 rounded-full", dotClassName)} aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-base font-medium text-foreground sm:text-sm">{label}</span>
          {children}
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm leading-normal text-muted-foreground wrap-anywhere sm:text-xs">
          {summary}
        </p>
      </div>
      {toggleLabel ? (
        <CollapsibleTrigger
          render={
            <Button
              className="group self-center"
              size="icon-xl"
              variant="ghost-muted"
              aria-label={toggleLabel}
            />
          }
        >
          <ChevronDownIcon className="size-4 transition-transform group-data-panel-open:rotate-180 motion-reduce:transition-none" />
        </CollapsibleTrigger>
      ) : (
        <span aria-hidden className="size-11 shrink-0 self-center sm:size-10" />
      )}
    </div>
  );
}
