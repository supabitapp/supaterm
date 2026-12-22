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
  return props.actions.map((entry, index) => (
    <SidebarParkedActionButton
      key={entry.action}
      {...entry}
      side={index === props.actions.length - 1 ? "right" : "top"}
      onSweepStart={props.onSweepStart}
    />
  ));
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
          className="inline-flex h-5 shrink-0 cursor-pointer items-center rounded-sm text-muted-foreground/65 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
