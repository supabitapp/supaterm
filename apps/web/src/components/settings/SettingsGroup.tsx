import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

export const SETTINGS_ROW_DIVIDERS =
  "*:not-first:border-t *:not-first:border-border/50 [&>[data-slot=settings-row]]:rounded-none";

export function SettingsGroup({
  variant = "grouped",
  divided = true,
  className,
  ...props
}: ComponentProps<"div"> & {
  variant?: "grouped" | "plain" | "bleed";
  divided?: boolean;
}) {
  return (
    <div
      data-slot="settings-group"
      {...props}
      className={cn(
        "relative overflow-visible text-foreground",
        variant === "grouped"
          ? "rounded-xl border border-border/60 bg-(--settings-surface) shadow-xs/5 [--settings-surface:color-mix(in_oklab,var(--card)_40%,transparent)] in-data-settings-page-scroll:border-transparent in-data-settings-page-scroll:shadow-none in-data-settings-page-scroll:[--settings-surface:color-mix(in_oklab,var(--contrast-foreground)_3.5%,transparent)] dark:in-data-settings-page-scroll:[--settings-surface:color-mix(in_oklab,var(--contrast-foreground)_5%,transparent)]"
          : cn("space-y-1", variant === "bleed" && "-mx-3 sm:-mx-4"),
        variant === "grouped" &&
          divided &&
          "*:not-first:border-t *:not-first:border-border/50 dark:*:not-first:border-white/8 [&>[data-slot=settings-row]]:rounded-none",
        className,
      )}
    />
  );
}
