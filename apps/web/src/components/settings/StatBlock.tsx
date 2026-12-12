import { InfoIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function StatBlock({
  label,
  value,
  tooltip,
  detail,
  tone = "default",
}: {
  label: string;
  value: string;
  tooltip?: ReactNode;
  detail?: string | undefined;
  tone?: "default" | "warning" | "danger";
}) {
  const gt = useGT();
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <span className="min-w-0 wrap-anywhere">{label}</span>
        {tooltip ? (
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                className="cursor-pointer inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground/60 hover:text-foreground"
                aria-label={gt`${{ label }} details`}
              >
                <InfoIcon className="size-3" />
              </button>
            }
            label={tooltip}
          />
        ) : null}
      </div>
      <div
        className={cn(
          "mt-1 font-mono text-base font-semibold tabular-nums text-foreground wrap-anywhere sm:text-lg",
          tone === "warning" && "text-warning-foreground",
          tone === "danger" && "text-destructive",
        )}
      >
        {value}
      </div>
      {detail ? (
        <div className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">{detail}</div>
      ) : null}
    </div>
  );
}
