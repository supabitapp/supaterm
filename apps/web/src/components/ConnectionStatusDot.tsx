import type { EnvironmentConnectionPhase } from "@supaterm/client-runtime/connection";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

export function connectionPhaseDotClassName(phase: EnvironmentConnectionPhase): string {
  switch (phase) {
    case "connected":
      return "bg-success";
    case "connecting":
    case "reconnecting":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    default:
      return "bg-muted-foreground/40";
  }
}

type ConnectionStatusDotProps = {
  tooltipText?: string | null;
  tooltipContent?: ReactNode;
  dotClassName: string;
};

export function ConnectionStatusDot({
  tooltipText,
  tooltipContent,
  dotClassName,
}: ConnectionStatusDotProps) {
  const dotContent = (
    <span className={cn("relative inline-flex size-2 rounded-full", dotClassName)} />
  );

  if (!tooltipText) {
    return (
      <span className="relative flex size-3 shrink-0 items-center justify-center">
        {dotContent}
      </span>
    );
  }

  const dot = (
    <button
      type="button"
      aria-label={tooltipText}
      className="relative flex size-3 shrink-0 cursor-help items-center justify-center rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {dotContent}
    </button>
  );

  return (
    <SharedTooltipTrigger
      render={dot}
      label={tooltipContent ?? tooltipText}
      className="whitespace-pre-wrap"
    />
  );
}
