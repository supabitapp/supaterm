import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useLayoutEffect } from "react";
import { cn } from "~/lib/utils";
import {
  animateSidebarLayoutChanges,
  sidebarMarkerId,
  type SidebarListMarker,
} from "../Sidebar.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

export const SIDEBAR_SORTABLE_DRAG_DISABLED = { draggable: true } as const;

export function SortableSidebarMarker(
  props: ({ marker: SidebarListMarker; id?: never } | { id: string; marker?: never }) & {
    className?: string;
    children?: ReactNode;
    revealOverflow?: boolean;
    "data-testid"?: string;
  },
) {
  const { node, setNodeRef, transform, transition } = useSortable({
    id: props.id ?? sidebarMarkerId(props.marker),
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keeps the projected drop box inside the scroll viewport as drag transforms move it
  useLayoutEffect(() => {
    if (props.revealOverflow && transform?.y !== undefined) {
      node.current?.firstElementChild?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [node, props.revealOverflow, transform?.y]);
  return (
    <li
      ref={setNodeRef}
      data-thread-selection-safe
      data-testid={props["data-testid"]}
      className={cn("list-none", props.className)}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: props.marker?.endsWith("-placeholder") ? "none" : transition,
        visibility: transform?.scaleY === 0 ? "hidden" : undefined,
      }}
    >
      {props.children}
    </li>
  );
}

export function SidebarSectionPlaceholder(props: {
  marker: "active-placeholder" | "done-placeholder";
  label: string;
  showHint: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className="relative mx-0.5 -mb-px h-0"
      // Revealing on every drag scrolls the list out from under the pointer.
      revealOverflow={props.marker === "done-placeholder" && props.showHint && props.isDropTarget}
    >
      {props.showHint ? (
        <div
          className={cn(
            "absolute inset-x-0 top-0 flex h-8 items-center justify-center rounded-md border border-dashed border-sidebar-foreground/25 text-xs text-sidebar-foreground/80",
            props.isDropTarget && "border-primary/40 bg-primary/5 text-primary",
          )}
        >
          {props.label}
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export const SIDEBAR_DRAG_LABEL_HEIGHT = 24;

/** The label of a section with no rows, shown as a drop target while dragging. */
export function SidebarDragBoundary(props: {
  marker: "pinned-header" | "pinned-divider";
  label: string;
  visible: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className="pointer-events-none relative mx-0.5 -mb-px h-0"
    >
      {props.visible ? (
        <div
          data-drag-boundary
          className={cn(
            "sidebar-drag-boundary-label absolute inset-x-2 top-1 flex h-4 items-center gap-1.5 text-xs",
            props.isDropTarget ? "text-primary" : "text-sidebar-muted-foreground",
          )}
        >
          <span className="shrink-0">{props.label}</span>
          <span
            aria-hidden
            className={cn(
              "h-px flex-1",
              props.isDropTarget ? "bg-primary/50" : "bg-sidebar-border/60",
            )}
          />
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export function SidebarSectionHeader(props: {
  marker: "pinned-header" | "pinned-divider" | "working-header" | "snoozed-header" | "done-header";
  label: string;
  count: number;
  /** Sets the heading apart from a row above it. Headings in a row stay together. */
  followsRow?: boolean;
  /** A group's heading brings its own space above it, so this one gives up as much below. */
  leadsGroup?: boolean;
  /** The shelves sit at the end of the list, and at the bottom of a sidebar the list does not fill. */
  firstShelf?: boolean;
  dragging?: boolean;
  isDropTarget?: boolean;
  toggle: { expanded: boolean; onToggle: () => void; prepare: () => void };
}) {
  const needsUser = props.marker === "pinned-divider";
  const shelf = needsUser ? "active" : props.marker.replace("-header", "");
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn(
        // Above the next row, so the space a group brings still clicks as this heading.
        "relative z-1",
        props.followsRow || props.firstShelf
          ? ["pt-2", props.leadsGroup ? "h-9" : "h-10"]
          : props.leadsGroup
            ? "h-7"
            : "h-8",
        props.firstShelf &&
          "mt-auto before:absolute before:inset-x-2.5 before:top-2 before:border-t before:border-sidebar-border",
      )}
    >
      <CollapsibleSectionHeader
        data-sidebar-row={`shelf:${shelf}`}
        onClick={() => {
          props.toggle.prepare();
          props.toggle.onToggle();
        }}
        expanded={props.toggle.expanded}
        count={props.count}
        quiet={!needsUser}
        tone={props.isDropTarget ? "accent" : props.dragging ? "emphasized" : "muted"}
        data-testid={`sidebar-${shelf}-shelf-toggle`}
      >
        <span data-drag-boundary={needsUser ? "" : undefined} className="block truncate">
          {props.label}
        </span>
      </CollapsibleSectionHeader>
    </SortableSidebarMarker>
  );
}
