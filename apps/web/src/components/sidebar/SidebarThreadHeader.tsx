import { FolderPlusIcon, SearchIcon, SquarePenIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import { type ComponentProps, type MouseEvent, type ReactNode } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { useShortcutLabel } from "../../hooks/useShortcutLabel";
import { TooltipShortcutLabel } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface SidebarThreadHeaderProps {
  /** The selected project's name, or null for every project. */
  scopeLabel: string | null;
  optionsMenu: ReactNode;
  onNewProject: () => void;
  onNewThread: (event: MouseEvent) => void;
  newThreadActive: boolean;
}

export function SidebarThreadHeader({
  scopeLabel,
  optionsMenu,
  onNewProject,
  onNewThread,
  newThreadActive,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const newThreadShortcut = useShortcutLabel("chat.newLocal");
  const newThreadLabel = gt`New thread`;
  return (
    <div className="-mb-1.5 flex items-center gap-1 pl-2">
      <span
        dir="auto"
        className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground/80"
      >
        {scopeLabel ?? gt`Threads`}
      </span>
      {/* Unfilled: the buttons carry their own hover states, and a background
          well reads far louder on themed palettes than on the base ones. */}
      <div className="isolate flex shrink-0 items-center">
        <SidebarSearchButton />
        {optionsMenu}
        <SidebarHeaderIconButton label={gt`Add project`} onClick={onNewProject}>
          <FolderPlusIcon />
        </SidebarHeaderIconButton>
        <SidebarHeaderIconButton
          label={newThreadLabel}
          tooltip={
            <TooltipShortcutLabel shortcut={newThreadShortcut}>
              {newThreadLabel}
            </TooltipShortcutLabel>
          }
          isActive={newThreadActive}
          onClick={onNewThread}
        >
          <SquarePenIcon />
        </SidebarHeaderIconButton>
      </div>
    </div>
  );
}

export function SidebarSearchButton() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const shortcut = useShortcutLabel("commandPalette.toggle");
  return (
    <SidebarHeaderIconButton
      label={gt`Search`}
      tooltip={
        <TooltipShortcutLabel shortcut={shortcut}>
          <T>Search</T>
        </TooltipShortcutLabel>
      }
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        openCommandPalette();
      }}
    >
      <SearchIcon />
    </SidebarHeaderIconButton>
  );
}

/**
 * Icon button with a tooltip, sized for the header's controls. Spreads
 * unknown props through so it can serve as a popup trigger's render target,
 * which injects its own handlers, ref and aria state.
 */
export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<
  ComponentProps<typeof SidebarMenuButton>,
  "children" | "className" | "tooltip" | "aria-label"
>) {
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className={cn("relative size-7 shrink-0 not-pointer-fine:overflow-visible", className)}
        />
      }
      label={tooltip}
    >
      {children}
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 -z-10 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}
