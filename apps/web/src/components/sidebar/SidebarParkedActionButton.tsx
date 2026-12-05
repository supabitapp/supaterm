import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";

import type { SidebarSweepAction } from "../Sidebar.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipShortcutLabel } from "../ui/tooltip";

interface SidebarParkedAction {
  readonly action: SidebarSweepAction;
  readonly label: string;
  readonly shortcut?: string | null;
  readonly onClick: (event: ReactMouseEvent) => void;
  readonly icon: ReactNode;
}

/** Only the last button has nothing to its right, so the others label themselves above the row. */
export function SidebarParkedActions(props: {
  actions: ReadonlyArray<SidebarParkedAction>;
  onSweepStart: (action: SidebarSweepAction, event: ReactPointerEvent) => void;
}) {
  return (
    <span className="pointer-events-none absolute inset-y-0 right-0 -mr-1 flex">
      {props.actions.map((entry, index) => (
        <SidebarParkedActionButton
          key={entry.action}
          {...entry}
          side={index === props.actions.length - 1 ? "right" : "top"}
          onSweepStart={props.onSweepStart}
        />
      ))}
    </span>
  );
}

/** Pressing it and dragging sweeps the same action across neighboring rows in that shelf. */
function SidebarParkedActionButton(
  props: SidebarParkedAction & {
    side: "top" | "right";
    onSweepStart: (action: SidebarSweepAction, event: ReactPointerEvent) => void;
  },
) {
  return (
    <SharedTooltipTrigger
      side={props.side}
      render={
        <button
          type="button"
          aria-label={props.label}
          onClick={props.onClick}
          onPointerDown={(event) => props.onSweepStart(props.action, event)}
          className="pointer-events-none inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:opacity-100 group-focus-within/sidebar-row:pointer-events-auto group-focus-within/sidebar-row:opacity-100"
        />
      }
      label={
        <TooltipShortcutLabel shortcut={props.shortcut ?? null}>{props.label}</TooltipShortcutLabel>
      }
    >
      {props.icon}
    </SharedTooltipTrigger>
  );
}
