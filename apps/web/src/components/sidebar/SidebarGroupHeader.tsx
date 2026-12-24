import { textDirection } from "~/textDirection";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import {
  animateSidebarLayoutChanges,
  sidebarListItemId,
  type SidebarListItem,
} from "../Sidebar.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarListMarkers";
import { SidebarStatusGlyph } from "./ThreadTopStatus";

export function SidebarGroupHeader({
  item,
  project,
  machine,
  onToggle,
  prepare,
}: {
  item: Extract<SidebarListItem, { kind: "group" }>;
  project: ProjectFaviconProject | null;
  machine: EnvironmentMachineKind | null;
  onToggle: (key: string) => void;
  prepare: () => void;
}) {
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: sidebarListItemId(item),
    disabled: item.projectKey === null ? SIDEBAR_SORTABLE_DRAG_DISABLED : false,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const [cutOffLabel, setCutOffLabel] = useState<string | null>(null);
  return (
    <li
      ref={setNodeRef}
      data-project-folder={item.projectKey ?? undefined}
      data-thread-selection-safe
      data-testid={`sidebar-group-${item.key}`}
      className={cn(
        // The gap above is padding: the drag preview measures the row and ignores margins.
        "h-9 list-none rounded-md pt-1 data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
        isDragging &&
          "relative z-10 rounded-md bg-sidebar bg-linear-to-b from-sidebar-row-active to-sidebar-row-active shadow-lg",
      )}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        visibility: !isDragging && transform?.scaleY === 0 ? "hidden" : undefined,
      }}
      {...listeners}
    >
      <CollapsibleSectionHeader
        onClick={() => {
          prepare();
          onToggle(item.key);
        }}
        expanded={!item.collapsed}
        tone={isDragging ? "emphasized" : "muted"}
        icon={
          project ? (
            <ProjectFavicon project={project} className="size-4 shrink-0" />
          ) : machine ? (
            <EnvironmentMachineIcon aria-hidden kind={machine} className="size-4 shrink-0" />
          ) : null
        }
        data-testid={`sidebar-group-toggle-${item.key}`}
        count={item.count}
        accessory={
          item.attention.length > 0 ? (
            <span className="flex items-center gap-1.5">
              {item.attention.map((kind) => (
                <SidebarStatusGlyph key={kind} kind={kind} />
              ))}
            </span>
          ) : null
        }
      >
        <SharedTooltipTrigger
          render={
            <span
              ref={(label) => {
                if (label === null) return;
                return observeResize(label, () =>
                  setCutOffLabel(label.scrollWidth > label.clientWidth ? item.label : null),
                );
              }}
              className="block truncate"
              dir={textDirection(item.label)}
            />
          }
          label={item.label}
          align="start"
          disabled={cutOffLabel !== item.label || isDragging}
        >
          {item.label}
        </SharedTooltipTrigger>
      </CollapsibleSectionHeader>
    </li>
  );
}
