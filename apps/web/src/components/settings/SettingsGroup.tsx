import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

export function SettingsGroup({
  variant = "grouped",
  divided = true,
  className,
  ...props
}: ComponentProps<"div"> & {
  variant?: "grouped" | "plain";
  divided?: boolean;
}) {
  return (
    <div
      data-slot="settings-group"
      {...props}
      className={cn(
        "relative overflow-visible text-foreground",
        variant === "grouped"
          ? "rounded-xl border border-border/60 bg-card/40 shadow-xs/5 in-data-settings-page-scroll:border-transparent in-data-settings-page-scroll:bg-foreground/[0.035] in-data-settings-page-scroll:shadow-none dark:in-data-settings-page-scroll:bg-foreground/5"
          : "space-y-1",
        variant === "grouped" &&
          divided &&
          "*:not-first:border-t *:not-first:border-border/50 dark:*:not-first:border-white/8 [&>[data-slot=settings-row]]:rounded-none",
        className,
      )}
    />
  );
}
