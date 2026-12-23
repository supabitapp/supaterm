import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { DisclosureChevron } from "./disclosure-chevron";

const tones = {
  muted: null,
  info: "text-blue-600 dark:text-blue-400",
  emphasized: "text-sidebar-foreground/80",
  accent: "text-primary",
} as const;

export function CollapsibleSectionHeader({
  children,
  expanded,
  tone = "muted",
  size = "default",
  quiet = false,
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
  /** For a label that recedes behind the rows under it. */
  quiet?: boolean;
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
        "group/section-header flex h-8 w-full cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        variant === "panel"
          ? "ps-[calc(--spacing(2)+1px)] pe-1.5 text-2xs text-muted-foreground"
          : "px-2 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground",
        quiet ? "font-normal text-sidebar-muted-foreground/80" : "font-medium",
        size === "sm" && "h-6 pointer-coarse:h-11 focus-visible:ring-muted-foreground/50",
        tones[tone],
      )}
    >
      {icon}
      <span dir="auto" className="min-w-0 truncate">
        {children}
      </span>
      {count === undefined ? null : (
        <span className={cn("-ms-0.5 shrink-0 font-normal tabular-nums", !quiet && "opacity-75")}>
          {/* The space separates the two when read out. */ ` ${count.toLocaleString()}`}
        </span>
      )}
      <span aria-hidden className="min-w-2 flex-1" />
      {accessory}
      <span
        className={cn(
          "flex",
          // An open section says so by its rows, so its chevron waits for the pointer.
          variant === "default" &&
            expanded &&
            "opacity-0 group-hover/section-header:opacity-100 group-focus-visible/section-header:opacity-100 pointer-coarse:opacity-100",
        )}
      >
        <DisclosureChevron open={expanded} />
      </span>
    </button>
  );
}

export function SectionHeaderStatus({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 text-3xs leading-none text-destructive-foreground">{children}</span>
  );
}
