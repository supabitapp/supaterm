import { observeResize } from "~/lib/observeResize";
import { scopedThreadKey, scopeThreadRef } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import {
  resolveThreadGroupHeading,
  threadGroupCollapseKey,
  threadGroupPinnable,
  threadGroups,
  toggleThreadGroupCollapse,
  type ThreadGroupHeading,
  type threadGroupProjectIcons,
  type ThreadGroupDestination,
} from "@supaterm/client-runtime/state/thread-groups";
import { textDirection } from "~/textDirection";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import {
  canSnooze,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
} from "@supaterm/client-runtime/state/thread-snooze";
import type { TimestampFormat } from "@supaterm/contracts/settings";
import type { ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import type { ProjectIconColor } from "@supaterm/contracts/project";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlarmClockIcon,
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
import { T, useGT, useMessages } from "gt-react";
import { useLayoutEffect, useState } from "react";
import { cn } from "~/lib/utils";
import { projectIconTintClassName } from "../../projectIconColors";
import { ProjectFavicon, ThreadGroupIcon } from "../ProjectFavicon";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import {
  animateSidebarLayoutChanges,
  threadGroupRowId,
  type SidebarSection,
} from "../Sidebar.logic";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { Button } from "../ui/button";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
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
import {
  SnoozeWakeLabel,
  SIDEBAR_GROUP_DRAG_OFFSET,
  SIDEBAR_SORTABLE_DRAG_ENABLED,
} from "./SidebarThreadRow";
import { SidebarStatusGlyph } from "./ThreadTopStatus";

type Thread = EnvironmentThreadShell;

export interface ThreadGroupOutline extends ThreadGroupHeading {
  /** The heading's row id. */
  readonly id: string;
  readonly members: readonly Thread[];
}

const threadKeyOf = (thread: Thread) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

function threadGroupOutlines(
  sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[]]>,
  toggled: ReadonlySet<string>,
  activeKey: string | null,
  doneThreads: readonly Thread[],
  loadedThreads: readonly Thread[],
) {
  const outlines = new Map<string, ThreadGroupOutline>();
  const groupOutlines = new Map<string, ThreadGroupOutline>();
  const groupOutlinesByGroup = new Map<string, ThreadGroupOutline>();
  const collapsed = new Set<string>();
  const doneGroups = threadGroups(doneThreads);
  // A group's icon lives on its members; the first that has one shows in every section.
  const groupIcons = new Map<string, NonNullable<ThreadGroup["icon"]>>();
  for (const thread of loadedThreads) {
    if (thread.group?.icon && !groupIcons.has(thread.group.id))
      groupIcons.set(thread.group.id, thread.group.icon);
  }
  for (const [section, threads] of sections) {
    for (const [groupId, members] of threadGroups(threads)) {
      const { heading } = resolveThreadGroupHeading({
        section,
        members,
        toggledGroupKeys: toggled,
        selectedThreadKey: activeKey,
        loadedGroups: doneGroups,
      });
      const icon = groupIcons.get(groupId);
      const outline: ThreadGroupOutline = {
        ...heading,
        group: icon ? { ...heading.group, icon } : heading.group,
        id: threadGroupRowId(section, groupId),
        members,
      };
      for (const member of members) outlines.set(threadKeyOf(member), outline);
      groupOutlines.set(outline.id, outline);
      groupOutlinesByGroup.set(groupId, outline);
      if (outline.collapsed) collapsed.add(threadGroupCollapseKey(section, groupId));
    }
  }
  return { outlines, groupOutlines, groupOutlinesByGroup, collapsed };
}

const COLLAPSED_GROUPS_KEY = "supaterm:sidebar:collapsed-thread-group-ids";
const CollapsedGroupIds = Schema.Array(Schema.String);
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
  /** Every loaded thread, so a heading finds its group's icon in a closed section. */
  readonly loadedThreads: readonly Thread[];
}) {
  const { routeKey } = input;
  const [stored, setStored] = useLocalStorage(
    COLLAPSED_GROUPS_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroupIds,
  );
  const toggleGroup = (section: SidebarSection, groupId: string) => {
    setStored((ids) => toggleThreadGroupCollapse(ids, section, groupId));
  };
  return {
    ...threadGroupOutlines(
      input.sections,
      new Set(stored),
      routeKey,
      input.doneThreads,
      input.loadedThreads,
    ),
    toggleGroup,
  };
}

export function SidebarThreadGroup(props: {
  outline: ThreadGroupOutline;
  projectIcons: ReturnType<typeof threadGroupProjectIcons>;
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
  onSnooze: (choice: Pick<SnoozePreset, "snoozedUntil">) => void;
  onWake: () => void;
  onEdit: (action: "rename" | "dissolve") => void;
  /** Read when the menu opens: the projects and machines a new thread in the group can start in. */
  newThreadDestinations: () => readonly ThreadGroupDestination[];
  onNewThread: (projectRef: ScopedProjectRef) => void;
  tint: ProjectIconColor | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, active, collapsed, members, id, section } = props.outline;
  const { projectIcons } = props;
  const done = section === "done";
  const snoozed = section === "snoozed";
  const [presets, setPresets] = useState<readonly SnoozePreset[]>([]);
  const [destinations, setDestinations] = useState<readonly ThreadGroupDestination[]>([]);
  const { environmentId } = members[0]!;
  const [menuOpen, setMenuOpen] = useState(false);
  // Right click opens the menu at the pointer; the ⋯ button opens it under the button.
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  // Read when the menu opens and advanced only at the edges of a member's
  // queued-turn grace, the one clock input to whether the group may snooze. The
  // grace spans both sides of the message time, so a message dated ahead by
  // another device's clock enters it later.
  const [snoozeGateNowMs, setSnoozeGateNowMs] = useState(0);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  let snoozeGateEdgeAt: number | null = null;
  if (menuOpen && !snoozed) {
    for (const member of members) {
      const messageAt = Date.parse(member.latestUserMessageAt ?? "");
      if (Number.isNaN(messageAt)) continue;
      if (!hasQueuedTurnStart(member, { now: member.latestUserMessageAt ?? "" })) continue;
      // The grace holds through its last millisecond, so it ends one after.
      for (const edgeAt of [
        messageAt - QUEUED_TURN_START_GRACE_MS,
        messageAt + QUEUED_TURN_START_GRACE_MS + 1,
      ]) {
        if (edgeAt <= snoozeGateNowMs) continue;
        if (snoozeGateEdgeAt === null || edgeAt < snoozeGateEdgeAt) snoozeGateEdgeAt = edgeAt;
      }
    }
  }
  const snoozeGateEdgePassed = useDeadlinePassed(snoozeGateEdgeAt);
  if (snoozeGateEdgePassed && snoozeGateEdgeAt !== null) {
    const edgeAt = snoozeGateEdgeAt;
    // Reading the clock in the updater moves past every edge that passed meanwhile
    // (e.g. across a laptop sleep) in one step.
    setSnoozeGateNowMs(() => Math.max(Date.now(), edgeAt));
  }
  const prepareMenu = () => {
    const now = new Date();
    setSnoozeGateNowMs(now.getTime());
    setDestinations(props.newThreadDestinations());
    if (!snoozed) setPresets(resolveSnoozePresets(now, props.timestampFormat, environmentId, m));
  };
  const sharedWake = props.outline.sharedWakeAt;
  const { pullRequestCount } = props.outline;
  const headingStatus = props.outline.status;
  const standsOut =
    headingStatus !== null && headingStatus !== "working" && headingStatus !== "waiting";
  const pullRequestLabel = `${pullRequestCount}${props.outline.partial ? "+" : ""}`;
  const { listeners, node, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: props.draggable ? SIDEBAR_SORTABLE_DRAG_ENABLED : SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const [cutOffName, setCutOffName] = useState<string | null>(null);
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
        "group/thread-group @container/thread-group relative flex h-9 shrink-0 list-none items-center pt-1",
        props.tint &&
          cn(
            "isolate before:absolute before:inset-x-0 before:top-1 before:bottom-0 before:-z-10 before:rounded-t-md",
            collapsed && "before:rounded-b-md",
            projectIconTintClassName(props.tint),
          ),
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
        data-sidebar-parent={`shelf:${section}`}
        aria-expanded={!collapsed}
        onClick={props.onToggle}
        className={cn(
          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2.5 any-pointer-coarse:pe-9 text-left text-sm font-medium outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active || standsOut
            ? "text-foreground"
            : "text-sidebar-muted-foreground hover:text-foreground",
        )}
      >
        <span className="flex w-4 shrink-0 justify-center text-icon-muted">
          <DisclosureChevron open={!collapsed} />
        </span>
        {group.icon ? (
          <ThreadGroupIcon
            icon={group.icon}
            className={cn(
              "size-4 shrink-0",
              (done || snoozed) && !active && "opacity-50 grayscale",
            )}
          />
        ) : null}
        <span className="@container/heading flex min-w-0 flex-1 items-center gap-2">
          {projectIcons ? (
            <SharedTooltipTrigger
              label={projectIcons.label}
              disabled={isDragging || menuOpen}
              render={
                <span
                  role="img"
                  aria-label={projectIcons.label}
                  className="group/icons flex shrink-0 items-center @max-[5rem]/heading:sr-only"
                />
              }
            >
              {projectIcons.icons.map(({ key, project, fallbackProjects }, index) => (
                <span
                  key={key}
                  className={cn(
                    "flex size-4",
                    index > 0 &&
                      "-ms-1 rounded-[25%] bg-sidebar ring-1 ring-sidebar group-has-data-[slot=project-monogram]/icons:-ms-0.5 @max-[7rem]/heading:hidden",
                  )}
                >
                  <ProjectFavicon
                    project={project}
                    fallbackProjects={fallbackProjects}
                    className="size-4"
                  />
                </span>
              ))}
              {projectIcons.icons.length > 1 ? (
                <span className="ms-1 text-xs font-normal tabular-nums @min-[7rem]/heading:hidden">
                  +{projectIcons.icons.length + projectIcons.remaining - 1}
                </span>
              ) : null}
              {projectIcons.remaining > 0 ? (
                <span className="ms-1 text-xs font-normal tabular-nums @max-[7rem]/heading:hidden">
                  +{projectIcons.remaining}
                </span>
              ) : null}
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            render={
              <span
                ref={(name) => {
                  if (name === null) return;
                  return observeResize(name, () =>
                    setCutOffName(name.scrollWidth > name.clientWidth ? group.name : null),
                  );
                }}
                className="min-w-0 flex-1 truncate"
                dir={textDirection(group.name)}
              />
            }
            label={group.name}
            align="start"
            disabled={cutOffName !== group.name || isDragging || menuOpen}
          >
            {group.name}
          </SharedTooltipTrigger>
        </span>
        {sharedWake ? (
          <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-info-foreground">
            <ClockIcon className="size-3" />
            <SnoozeWakeLabel snoozedUntil={sharedWake} />
          </span>
        ) : null}
        {pullRequestCount > 0 ? (
          <span className="flex shrink-0 items-center gap-0.5 text-xs font-normal text-sidebar-muted-foreground tabular-nums">
            <PullRequestGlyph.pullRequest aria-hidden className="size-3" />
            <span aria-hidden>{pullRequestLabel}</span>
            <span className="sr-only">{gt`Pull requests: ${{ count: pullRequestLabel }}`}</span>
          </span>
        ) : null}
        <span
          className={cn(
            "flex min-w-3 items-center justify-end gap-1 text-xs font-normal text-sidebar-muted-foreground tabular-nums not-any-pointer-coarse:group-has-[[data-sidebar-action-for]:focus-visible]/thread-group:opacity-0 not-any-pointer-coarse:group-any-hover/thread-group:opacity-0",
            menuOpen && "not-any-pointer-coarse:opacity-0",
          )}
        >
          {headingStatus ? <SidebarStatusGlyph kind={headingStatus} /> : null}
          <span className={cn(headingStatus && "sr-only @min-[13rem]/thread-group:not-sr-only")}>
            {props.outline.count}
            {props.outline.partial ? "+" : null}
          </span>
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
          {threadGroupPinnable(section) ? (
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
                  !members.every((thread) => canSnooze(thread, { now: snoozeGateNow }))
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
            <T>Edit group</T>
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
