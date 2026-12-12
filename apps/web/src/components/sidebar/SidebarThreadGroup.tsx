import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { threadGroups } from "@supaterm/client-runtime/state/thread-groups";
import { resolveThreadCurrentPullRequestLink } from "@supaterm/client-runtime/thread-pull-requests";
import { textDirection } from "~/textDirection";
import { canSnooze } from "@supaterm/client-runtime/state/thread-snooze";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import type { ScopedProjectRef, ThreadGroup } from "@supaterm/contracts";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlarmClockIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  ClockIcon,
  EllipsisIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  UndoIcon,
  UnlinkIcon,
} from "@supaterm/icons";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useLayoutEffect, useState } from "react";
import { cn } from "~/lib/utils";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import {
  animateSidebarLayoutChanges,
  resolveThreadGroupDot,
  threadGroupCollapseKey,
  threadGroupRowId,
  type SidebarSection,
  type ThreadGroupDestination,
} from "../Sidebar.logic";
import {
  pickSnoozePreset,
  resolveSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "../Sidebar.snooze";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { Button } from "../ui/button";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarListMarkers";
import { SIDEBAR_GROUP_DRAG_OFFSET, SIDEBAR_SORTABLE_DRAG_ENABLED } from "./SidebarThreadRow";

type Thread = EnvironmentThreadShell;

export interface ThreadGroupOutline {
  /** The heading's row id. */
  readonly id: string;
  readonly group: ThreadGroup;
  readonly members: readonly Thread[];
  /** The Done shelf lists only some of the group's loaded done threads. */
  readonly partial: boolean;
  readonly section: SidebarSection;
  /** The open thread is in this group. */
  readonly active: boolean;
  readonly collapsed: boolean;
  readonly sharedWakeAt: string | null;
}

const threadKeyOf = (thread: Thread) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

function hasVisiblePullRequest(thread: Thread) {
  return (
    resolveThreadCurrentPullRequestLink(thread.pullRequests) !== null ||
    thread.linkedPullRequest != null ||
    thread.branchPullRequest != null
  );
}

const startsCollapsed = (section: SidebarSection) => section === "snoozed" || section === "done";
const toggleKey = (section: SidebarSection, groupId: string) =>
  startsCollapsed(section) ? `${section}:${groupId}` : groupId;

function threadGroupOutlines(
  sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[]]>,
  toggled: ReadonlySet<string>,
  activeKey: string | null,
  doneThreads: readonly Thread[],
) {
  const outlines = new Map<string, ThreadGroupOutline>();
  const groupOutlines = new Map<string, ThreadGroupOutline>();
  const groupOutlinesByGroup = new Map<string, ThreadGroupOutline>();
  const collapsed = new Set<string>();
  const doneGroups = threadGroups(doneThreads);
  for (const [section, threads] of sections) {
    for (const [groupId, members] of threadGroups(threads)) {
      const keys = members.map(threadKeyOf);
      const outline: ThreadGroupOutline = {
        id: threadGroupRowId(section, groupId),
        group: members[0]!.group!,
        section,
        members,
        partial: section === "done" && (doneGroups.get(groupId)?.length ?? 0) > members.length,
        active: activeKey !== null && keys.includes(activeKey),
        collapsed: toggled.has(toggleKey(section, groupId)) !== startsCollapsed(section),
        sharedWakeAt:
          section === "snoozed" &&
          members.every((thread) => thread.snoozedUntil === members[0]!.snoozedUntil)
            ? (members[0]!.snoozedUntil ?? null)
            : null,
      };
      for (const key of keys) outlines.set(key, outline);
      groupOutlines.set(outline.id, outline);
      groupOutlinesByGroup.set(groupId, outline);
      if (outline.collapsed) collapsed.add(threadGroupCollapseKey(section, groupId));
    }
  }
  return { outlines, groupOutlines, groupOutlinesByGroup, collapsed };
}

const COLLAPSED_GROUPS_KEY = "supaterm:sidebar:collapsed-thread-group-ids";
const CollapsedGroupIds = Schema.Array(Schema.String);
const MAX_COLLAPSED_GROUPS = 200;
const NO_COLLAPSED_GROUPS: ReadonlyArray<string> = [];

/**
 * The sidebar's thread group outlines and the collapse state they depend on. `sections` lists
 * the threads each section shows under group headings, in order.
 */
export function useThreadGroupOutlines(input: {
  readonly sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[]]>;
  readonly routeKey: string | null;
  /** Every loaded done thread, to tell a group the Done shelf shows in part. */
  readonly doneThreads: readonly Thread[];
}) {
  const { routeKey } = input;
  const [stored, setStored] = useLocalStorage(
    COLLAPSED_GROUPS_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroupIds,
  );
  const toggleGroup = (section: SidebarSection, groupId: string) => {
    const key = toggleKey(section, groupId);
    // The list can hide a group's threads, so ids it does not show stay saved. The cap bounds storage.
    setStored((ids) =>
      ids.includes(key)
        ? ids.filter((id) => id !== key)
        : [...ids, key].slice(-MAX_COLLAPSED_GROUPS),
    );
  };
  return {
    ...threadGroupOutlines(input.sections, new Set(stored), routeKey, input.doneThreads),
    toggleGroup,
  };
}

const GROUP_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

export function SidebarThreadGroup(props: {
  outline: ThreadGroupOutline;
  canEdit: boolean;
  canTriage: boolean;
  canPin: boolean;
  /** Pins the threads under the heading, or in Pinned unpins every pinned thread of the group. */
  onPin: (outlineId: string) => void;
  /** Dragging the heading moves the group. */
  draggable: boolean;
  /** The drag left the list, so the heading stays in place. */
  contextDrag: boolean;
  onToggle: () => void;
  onMarkDone: () => void;
  timestampFormat: TimestampFormat;
  snoozeNow: string;
  onSnooze: (choice: Pick<SnoozePreset, "snoozedUntil">) => void;
  onWake: () => void;
  onEdit: (action: "rename" | "dissolve") => void;
  /** Read when the menu opens: the projects and machines a new thread in the group can start in. */
  newThreadDestinations: () => readonly ThreadGroupDestination[];
  onNewThread: (projectRef: ScopedProjectRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, active, collapsed, members, id, section } = props.outline;
  const done = section === "done";
  const snoozed = section === "snoozed";
  const pinnable = !done && !snoozed;
  const [presets, setPresets] = useState<readonly SnoozePreset[]>([]);
  const [destinations, setDestinations] = useState<readonly ThreadGroupDestination[]>([]);
  const { environmentId } = members[0]!;
  const [menuOpen, setMenuOpen] = useState(false);
  // Right click opens the menu at the pointer; the ⋯ button opens it under the button.
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const prepareMenu = () => {
    setDestinations(props.newThreadDestinations());
    if (!snoozed)
      setPresets(resolveSnoozePresets(new Date(), props.timestampFormat, environmentId, m));
  };
  const sharedWake = props.outline.sharedWakeAt
    ? snoozeWakeLabel(props.outline.sharedWakeAt, { now: props.snoozeNow }, m)
    : null;
  const dot = collapsed ? resolveThreadGroupDot(members) : null;
  const pullRequestCount = members.filter(hasVisiblePullRequest).length;
  const pullRequestLabel = `${pullRequestCount}${props.outline.partial ? "+" : ""}`;
  const { listeners, node, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: props.draggable ? SIDEBAR_SORTABLE_DRAG_ENABLED : SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const dragging = isDragging && !props.contextDrag;
  const offset = dragging ? (transform?.y ?? 0) : null;
  const memberKeys = members.map(threadKeyOf).join("\n");
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the lifted heading's offset to its member rows, so they move in the same frame
  useLayoutEffect(() => {
    const keys = new Set(memberKeys.split("\n"));
    for (
      let row = node.current?.nextElementSibling;
      row instanceof HTMLElement && keys.has(row.dataset.threadItem ?? "");
      row = row.nextElementSibling
    ) {
      if (offset === null) row.style.removeProperty(SIDEBAR_GROUP_DRAG_OFFSET);
      else row.style.setProperty(SIDEBAR_GROUP_DRAG_OFFSET, `${offset}px`);
    }
  }, [memberKeys, node, offset]);
  return (
    <li
      ref={setNodeRef}
      data-thread-selection-safe
      data-testid={`sidebar-thread-group-${group.id}`}
      // The gap above is padding: the drag preview sums row heights and ignores margins.
      className={cn(
        "group/thread-group relative flex h-9 shrink-0 list-none items-center pt-1",
        dragging && "z-20 rounded-md bg-sidebar shadow-lg",
      )}
      style={{
        transform: props.contextDrag ? undefined : CSS.Translate.toString(transform),
        transition,
        visibility: !dragging && transform?.scaleY === 0 ? "hidden" : undefined,
      }}
      // React bubbles events from the portaled menu here; only the heading's own DOM counts.
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) listeners?.onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!event.currentTarget.contains(event.target as Node)) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        // The keyboard menu key reports no pointer position.
        setMenuPoint(
          event.clientX === 0 && event.clientY === 0
            ? { x: bounds.left, y: bounds.bottom }
            : { x: event.clientX, y: event.clientY },
        );
        prepareMenu();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        data-sidebar-row={id}
        data-sidebar-parent={
          section === "active" || section === "pinned" ? undefined : `shelf:${section}`
        }
        aria-expanded={!collapsed}
        onClick={props.onToggle}
        className={cn(
          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 any-pointer-coarse:pe-9 text-left text-sm font-medium outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "text-sidebar-foreground"
            : "text-sidebar-foreground/75 hover:text-sidebar-foreground",
        )}
      >
        <ChevronDownIcon
          className={cn("size-3 shrink-0 text-icon-muted", collapsed && "-rotate-90")}
        />
        <span dir={textDirection(group.name)} className="min-w-0 flex-1 truncate">
          {group.name}
        </span>
        {dot ? <span className={cn("size-1.5 rounded-full", GROUP_DOT_CLASS_NAME[dot])} /> : null}
        {sharedWake ? (
          <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-info-foreground">
            <ClockIcon className="size-3" />
            {sharedWake}
          </span>
        ) : null}
        {pullRequestCount > 0 ? (
          <span className="flex shrink-0 items-center gap-0.5 text-xs font-normal text-secondary-label tabular-nums">
            <PullRequestGlyph.pullRequest aria-hidden className="size-3" />
            <span aria-hidden>{pullRequestLabel}</span>
            <span className="sr-only">
              {gt`${plural(
                { count: pullRequestCount },
                {
                  one: part`${{ shown: pullRequestLabel }} thread with a pull request`,
                  other: part`${{ shown: pullRequestLabel }} threads with a pull request`,
                },
              )}`}
            </span>
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-3 text-center text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-has-[[data-sidebar-action-for]:focus-visible]/thread-group:opacity-0 not-any-pointer-coarse:group-any-hover/thread-group:opacity-0",
            menuOpen && "not-any-pointer-coarse:opacity-0",
          )}
        >
          {members.length}
          {props.outline.partial ? "+" : null}
        </span>
      </button>
      <Menu
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) {
            setMenuPoint(null);
            prepareMenu();
          }
          setMenuOpen(open);
        }}
      >
        <span
          className={cn(
            "absolute top-1 right-0.5 bottom-0 flex items-center opacity-0 group-any-hover/thread-group:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
            menuOpen && "opacity-100",
          )}
        >
          <MenuTrigger
            render={
              <Button
                data-sidebar-action-for={id}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Group actions for ${{ name: group.name }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
        </span>
        <MenuPopup
          align={menuPoint ? "start" : "end"}
          {...(menuPoint
            ? {
                sideOffset: 0,
                anchor: {
                  getBoundingClientRect: () =>
                    DOMRect.fromRect({ x: menuPoint.x, y: menuPoint.y, width: 0, height: 0 }),
                },
              }
            : {})}
        >
          {destinations.length > 1 ? (
            <MenuSub>
              <MenuSubTrigger>
                <SquarePenIcon />
                <T>New thread in group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {destinations.map(({ projectRef, projectLabel, environmentLabel }) => (
                  <MenuItem
                    key={`${projectRef.environmentId}:${projectRef.projectId}`}
                    onClick={() => props.onNewThread(projectRef)}
                  >
                    {projectLabel}
                    {environmentLabel ? <MenuItemDetail>{environmentLabel}</MenuItemDetail> : null}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          ) : (
            <MenuItem
              disabled={destinations.length === 0}
              onClick={() => {
                const [destination] = destinations;
                if (destination) props.onNewThread(destination.projectRef);
              }}
            >
              <SquarePenIcon />
              <T>New thread in group</T>
            </MenuItem>
          )}
          <MenuSeparator />
          {pinnable ? (
            <MenuItem disabled={!props.canPin} onClick={() => props.onPin(id)}>
              {section === "pinned" ? <PinOffIcon /> : <PinIcon />}
              {section === "pinned" ? <T>Unpin group</T> : <T>Pin group</T>}
            </MenuItem>
          ) : null}
          <MenuItem disabled={!props.canTriage} onClick={props.onMarkDone}>
            {done ? <UndoIcon /> : <CircleCheckIcon />}
            {done ? <T>Reopen group</T> : <T>Mark group as Done</T>}
          </MenuItem>
          {snoozed ? (
            <MenuItem disabled={!props.canTriage} onClick={props.onWake}>
              <AlarmClockIcon />
              <T>Wake group</T>
            </MenuItem>
          ) : (
            <MenuSub>
              <MenuSubTrigger
                disabled={
                  !props.canTriage ||
                  !members.every((thread) => canSnooze(thread, { now: props.snoozeNow }))
                }
              >
                <ClockIcon />
                <T>Snooze group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {presets.map((preset) => (
                  <MenuItem
                    key={preset.id}
                    onClick={() => {
                      const choice = pickSnoozePreset(
                        presets,
                        preset.id,
                        props.timestampFormat,
                        environmentId,
                        m,
                      );
                      if (choice) props.onSnooze(choice);
                    }}
                  >
                    {preset.label}
                    <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
                  </MenuItem>
                ))}
                {presets.length ? <MenuSeparator /> : null}
                <MenuItem
                  onClick={async () => {
                    const choice = await requestCustomSnooze();
                    if (choice) props.onSnooze(choice);
                  }}
                >
                  <T>Custom…</T>
                </MenuItem>
              </MenuSubPopup>
            </MenuSub>
          )}
          <MenuSeparator />
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("rename")}>
            <PencilIcon />
            <T>Rename group</T>
          </MenuItem>
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("dissolve")}>
            <UnlinkIcon />
            <T>Ungroup threads</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}
