import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useLayoutEffect } from "react";
import { cn } from "~/lib/utils";
import {
  animateSidebarLayoutChanges,
  sidebarMarkerId,
  type SidebarListMarker,
  type SidebarSection,
} from "../Sidebar.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

export const SIDEBAR_SORTABLE_DRAG_DISABLED = { draggable: true } as const;

export function SortableSidebarMarker(
  props: ({ marker: SidebarListMarker; id?: never } | { id: string; marker?: never }) & {
    className?: string;
    children?: ReactNode;
    revealOverflow?: boolean;
    "data-sidebar-heading"?: true;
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
      onContextMenu={(event) => event.preventDefault()}
      data-sidebar-heading={props["data-sidebar-heading"]}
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

/** A section's boundary where it has no heading: a line if `divider`, and its label while dragging. */
export function SidebarDragBoundary(props: {
  marker: "pinned-header" | "active-header";
  label: string;
  visible: boolean;
  divider?: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn("pointer-events-none relative mx-0.5", props.divider ? "h-3" : "-mb-px h-0")}
    >
      {props.visible || props.divider ? (
        <div
          data-drag-boundary={props.visible || undefined}
          className={cn(
            "absolute inset-x-2 flex h-4 items-center gap-1.5 text-xs",
            props.divider ? "-top-0.5" : "sidebar-drag-boundary-label top-1",
            props.isDropTarget ? "text-primary" : "text-sidebar-muted-foreground",
          )}
        >
          {props.visible ? <span className="shrink-0">{props.label}</span> : null}
          <span
            aria-hidden
            className={cn(
              "h-px flex-1",
              props.isDropTarget ? "bg-primary/50" : "bg-sidebar-foreground/10",
            )}
          />
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export function SidebarSectionHeader(props: {
  marker: `${SidebarSection}-header`;
  label: string;
  count: number;
  /** Sets the heading apart from a row above it. Headings in a row stay together. */
  followsRow: boolean;
  /** A group's heading brings its own space above it, so this one gives up as much below. */
  leadsGroup: boolean;
  /** The shelves sit at the end of the list, and at the bottom of a sidebar the list does not fill. */
  firstShelf?: boolean;
  dragging?: boolean;
  isDropTarget?: boolean;
  toggle: { expanded: boolean; onToggle: () => void; prepare: () => void };
}) {
  const shelf = props.marker.replace("-header", "");
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-sidebar-heading
      data-testid={`sidebar-${props.marker}`}
      className={cn(
        // Above the next row, so the space a group brings still clicks as this heading.
        "relative z-1 box-content",
        props.leadsGroup ? "h-5 pointer-coarse:h-7" : "h-6 pointer-coarse:h-8",
        (props.followsRow || props.firstShelf) && "pt-2",
        props.firstShelf &&
          "mt-auto before:absolute before:inset-x-2.5 before:top-1 before:border-t pointer-coarse:before:top-2 before:border-sidebar-border",
      )}
    >
      <CollapsibleSectionHeader
        size="compact"
        data-sidebar-row={props.count > 0 ? `shelf:${shelf}` : undefined}
        onClick={() => {
          props.toggle.prepare();
          props.toggle.onToggle();
        }}
        expanded={props.count > 0 ? props.toggle.expanded : undefined}
        count={props.count}
        quiet={props.marker !== "active-header"}
        tone={props.isDropTarget ? "accent" : props.dragging ? "emphasized" : "muted"}
        data-testid={props.count > 0 ? `sidebar-${shelf}-shelf-toggle` : undefined}
      >
        <span data-drag-boundary>{props.label}</span>
      </CollapsibleSectionHeader>
    </SortableSidebarMarker>
  );
}
