import { ChevronDownIcon } from "@supaterm/icons";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";

export function SourceControlStatusRow({
  label,
  icon,
  dotClassName,
  children,
  summary,
  toggle,
}: {
  label: string;
  icon: ReactNode;
  dotClassName: string;
  children: ReactNode;
  summary: ReactNode;
  toggle: { label: string; expanded: boolean; onClick: () => void } | null;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-start gap-2 px-3 py-2.5 sm:px-4">
      {icon ? (
        <span
          className="relative inline-flex size-5 shrink-0 items-center justify-center"
          aria-hidden
        >
          {icon}
          <span
            className={cn(
              "pointer-events-none absolute -left-0.5 -top-0.5 size-2 rounded-full ring-2 ring-background",
              dotClassName,
            )}
          />
        </span>
      ) : (
        <span className={cn("size-2 shrink-0 rounded-full", dotClassName)} aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="truncate text-sm font-medium text-foreground">{label}</span>
          {children}
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs leading-normal text-muted-foreground wrap-anywhere">
          {summary}
        </p>
      </div>
      {toggle ? (
        <Button
          className="self-center"
          size="icon-xl"
          variant="ghost-muted"
          onClick={toggle.onClick}
          aria-expanded={toggle.expanded}
          aria-label={toggle.label}
        >
          <ChevronDownIcon
            className={cn(
              "size-4 transition-transform motion-reduce:transition-none",
              toggle.expanded && "rotate-180",
            )}
          />
        </Button>
      ) : null}
    </div>
  );
}
