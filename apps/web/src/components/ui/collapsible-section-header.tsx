import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { DisclosureChevron } from "./disclosure-chevron";

const tones = {
  muted: { label: "text-sidebar-muted-foreground/60", line: "bg-sidebar-border/60" },
  info: { label: "text-blue-600 dark:text-blue-400", line: "bg-blue-500/20 dark:bg-blue-400/15" },
  emphasized: { label: "text-sidebar-foreground/80", line: "bg-sidebar-foreground/25" },
  accent: { label: "text-primary", line: "bg-primary/50" },
} as const;

export function CollapsibleSectionHeader({
  children,
  expanded,
  tone = "muted",
  size = "default",
  weight = "medium",
  variant = "default",
  icon,
  accessory,
  count,
  ...buttonProps
}: Omit<ComponentProps<"button">, "className" | "style" | "aria-expanded"> & {
  expanded: boolean;
  count?: number | undefined;
  tone?: keyof typeof tones;
  size?: "default" | "sm";
  weight?: "normal" | "medium";
  variant?: "default" | "panel";
  icon?: ReactNode;
  accessory?: ReactNode;
}) {
  return (
    <button
      {...buttonProps}
      type="button"
      aria-expanded={expanded}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        variant === "panel" ? "ps-2.25 pe-1.5 text-2xs" : "px-2 text-xs",
        weight === "normal" ? "font-normal" : "font-medium",
        size === "sm" && "h-6 pointer-coarse:h-11 focus-visible:ring-muted-foreground/50",
        variant === "panel" && tone === "muted" ? "text-muted-foreground" : tones[tone].label,
      )}
    >
      {icon}
      <span dir="auto" className="min-w-0 truncate">
        {children}
      </span>
      {count === undefined ? null : (
        <span className="-ms-1 shrink-0 tabular-nums">({count.toLocaleString()})</span>
      )}
      <span
        aria-hidden
        className={cn("h-px min-w-2 flex-1", variant === "default" && tones[tone].line)}
      />
      {accessory}
      <DisclosureChevron open={expanded} />
    </button>
  );
}

export function SectionHeaderStatus({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 text-3xs leading-none text-destructive-foreground">{children}</span>
  );
}
