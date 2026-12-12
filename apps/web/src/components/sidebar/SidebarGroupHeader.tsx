import { textDirection } from "~/textDirection";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "~/lib/utils";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";
import {
  animateSidebarLayoutChanges,
  sidebarListItemId,
  type SidebarListItem,
} from "../Sidebar.logic";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarListMarkers";

export function SidebarGroupHeader({
  item,
  project,
  onToggle,
  prepare,
}: {
  item: Extract<SidebarListItem, { kind: "group" }>;
  project: ProjectFaviconProject | null;
  onToggle: (key: string) => void;
  prepare: () => void;
}) {
  const { setNodeRef, transform, transition, isDragging, listeners } = useSortable({
    id: sidebarListItemId(item),
    disabled: item.projectKey === null ? SIDEBAR_SORTABLE_DRAG_DISABLED : false,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  return (
    <li
      ref={setNodeRef}
      data-project-folder={item.projectKey ?? undefined}
      data-thread-selection-safe
      data-testid={`sidebar-group-${item.key}`}
      className={cn(
        "mx-0.5 h-8 list-none rounded-md data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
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
        weight="normal"
        tone={isDragging ? "emphasized" : "muted"}
        icon={project ? <ProjectFavicon project={project} className="size-3.5 shrink-0" /> : null}
        data-testid={`sidebar-group-toggle-${item.key}`}
        count={item.collapsed ? item.count : undefined}
      >
        <span dir={textDirection(item.label)}>{item.label}</span>
      </CollapsibleSectionHeader>
    </li>
  );
}
