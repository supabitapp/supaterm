import { XIcon } from "@supaterm/icons";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { TooltipShortcutLabel } from "~/components/ui/tooltip";

interface PanelTabCloseButtonProps {
  children?: ReactNode;
  label: string;
  onClick: () => void;
  tooltip?: string;
  shortcut?: string | null | undefined;
}

export function PanelTabCloseButton({
  children,
  label,
  onClick,
  tooltip,
  shortcut,
}: PanelTabCloseButtonProps) {
  const button = (
    <button
      type="button"
      className={cn(
        "cursor-pointer group/close relative flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-muted",
        !children &&
          "opacity-0 group-data-[active-tab=true]/tab:opacity-100 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 pointer-coarse:opacity-100",
      )}
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      {children ? (
        <>
          <span className="relative flex size-3 items-center justify-center group-hover/tab:hidden group-focus-visible/close:hidden">
            {children}
          </span>
          <XIcon className="hidden size-3 group-hover/tab:block group-focus-visible/close:block" />
        </>
      ) : (
        <XIcon className="size-3" />
      )}
    </button>
  );

  if (!tooltip) return button;

  return (
    <SharedTooltipTrigger
      render={button}
      label={<TooltipShortcutLabel shortcut={shortcut ?? null}>{tooltip}</TooltipShortcutLabel>}
    />
  );
}
