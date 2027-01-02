import { captainMoveMenu, type ListedCaptain } from "@supaterm/client-runtime/state/captain";
import type { ContextMenuItem } from "@supaterm/contracts/ipc";
import type { KeybindingCommand } from "@supaterm/contracts/keybindings";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import type { SnoozePreset } from "@supaterm/client-runtime/state/thread-snooze";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

export type ThreadActionMenuId =
  | "organize"
  | "find"
  | "open-beside"
  | "popout"
  | "new-thread-on-branch"
  | "filter-by-project"
  | "turn-into-project"
  | "project-settings"
  | "pin-project"
  | "unpin-project"
  | "pin"
  | "unpin"
  | "mark-done"
  | "stop-and-mark-done"
  | "reopen"
  | "auto-mark-done"
  | "auto-mark-done:enabled"
  | "auto-mark-done:disabled"
  | "snooze"
  | `snooze:${string}`
  | "unsnooze"
  | GroupMenuId
  | "make-captain"
  | "end-captain"
  | CaptainMoveMenuId
  | "rename"
  | "regenerate-title"
  | "mark-unread"
  | "share-guest"
  | "move-workspace"
  | "continue-elsewhere"
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "copy-thread"
  | "copy-thread-id"
  | "archive"
  | "delete";

/** `group` opens the dialog. `group:<id>` joins that group. `groups` is the submenu itself. */
export type GroupMenuId = "groups" | "group" | `group:${string}` | "ungroup";

/** `captain:<id>` moves the thread there. `captains` is the submenu itself. */
export type CaptainMoveMenuId = "captains" | `captain:${string}` | "leave-captain";

export type DraftActionMenuId =
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "project-settings"
  | "discard";

export function buildDraftActionMenuItems(
  options: {
    readonly hasPath: boolean;
    readonly hasBranch: boolean;
    readonly hasProject: boolean;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<DraftActionMenuId>> {
  return [
    {
      id: "copy",
      label: resolve(msg({ context: "submenu of things to copy" })`Copy`),
      icon: "copy",
      disabled: !options.hasPath && !options.hasBranch,
      children: [
        ...(options.hasPath
          ? [
              {
                id: "copy-path" as const,
                label: resolve(msg({ context: "copy the file path" })`Path`),
                icon: "folder",
              },
            ]
          : []),
        ...(options.hasBranch
          ? [
              {
                id: "copy-branch" as const,
                label: resolve(msg({ context: "copy the git branch name" })`Branch`),
                icon: "git-branch",
              },
            ]
          : []),
      ],
    },
    ...(options.hasProject
      ? [
          {
            id: "project-settings" as const,
            label: resolve(msg("Project settings")),
            icon: "settings",
          },
        ]
      : []),
    {
      id: "discard",
      label: resolve(msg("Discard draft")),
      icon: "trash",
      destructive: true,
      separatorBefore: true,
    },
  ];
}

export interface ThreadActionMenuState {
  readonly canOperate: boolean;
  /** Mark done, snooze and their undo stay available until the host denies the operate scope. */
  readonly canTriage?: boolean;
  readonly canFind?: boolean;
  readonly shortcutLabel?: (command: KeybindingCommand) => string | null;
  /** Labs pop-out windows are on, or the thread has a window to return from. */
  readonly canPopout?: boolean;
  readonly isPoppedOut?: boolean;
  readonly grouped?: boolean;
  /** Whether the thread is a captain. Omitted where it can neither become nor stop being one. */
  readonly captain?: boolean | undefined;
  /** The captains this thread can move to. */
  readonly captains?: ReadonlyArray<ListedCaptain>;
  /** A captain runs this thread and can give it back. */
  readonly canLeaveCaptain?: boolean;
  /** The thread groups this thread can join. */
  readonly groups?: ReadonlyArray<ThreadGroup>;
  readonly branch: string | null;
  readonly projectFilter: {
    readonly label: string;
    readonly isActive: boolean;
  } | null;
  readonly isPinned: boolean;
  readonly isDone: boolean;
  readonly autoMarkDoneEnabled: boolean;
  readonly isSnoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly isRegeneratingTitle: boolean;
  /** Archive rejects attached providers, so disable it while running. */
  readonly isRunning: boolean;
  /** The server refuses Done while a run is in progress, so the menu offers to stop it first. */
  readonly runBlocksDone?: boolean;
  /** The server marks unread against the latest run's completion, so in-flight runs cannot be. */
  readonly hasCompletedRun: boolean;
  /** False when `thread.toggleRead` would mark read or refuse, so hide its hint on Mark unread. */
  readonly canToggleUnread?: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  /** The thread can open in a new chat pane beside the focused one. */
  readonly canOpenBeside?: boolean;
  /** Guest links need their own grant, so the caller checks it instead of `canOperate`. */
  readonly canShareWithGuest?: boolean;
  /** A No project thread with its own folder. */
  readonly canContinueElsewhere?: boolean;
  readonly canMoveWorkspace?: boolean;
  readonly canTurnIntoProject?: boolean;
  /** Whether the thread's project is pinned; absent where this surface cannot pin it. */
  readonly projectPinned?: boolean | null;
}

export type SidebarThreadMenuState = Omit<ThreadActionMenuState, "canFind" | "groups"> & {
  readonly confirmsDelete: boolean;
};

/** Local navigation, read markers, and copying remain available to read-only clients. */
export function threadActionRequiresOperate(action: ThreadActionMenuId): boolean {
  return ![
    "organize",
    "find",
    "open-beside",
    "popout",
    "new-thread-on-branch",
    "project-settings",
    "mark-unread",
    "share-guest",
    "copy",
    "copy-path",
    "copy-branch",
    "copy-thread",
    "copy-thread-id",
  ].includes(action);
}

/**
 * A stopped run and a scheduled check that said nothing have no result of their own to mark
 * unread, so the menus leave the action out after one.
 */
export function canMarkLatestRunUnread(
  run: { readonly status: string; readonly completedAt?: string | null } | null | undefined,
  source?: { readonly latestRunQuiet?: boolean | undefined } | undefined,
): boolean {
  return (
    run?.completedAt != null &&
    run.status !== "interrupted" &&
    run.status !== "cancelled" &&
    source?.latestRunQuiet !== true
  );
}

export function isThreadTriageAction(action: string): boolean {
  return (
    action === "mark-done" ||
    action === "reopen" ||
    action === "snooze" ||
    action === "unsnooze" ||
    action.startsWith("snooze:")
  );
}

export function buildCaptainMoveItems(
  captains: ReadonlyArray<ListedCaptain>,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<CaptainMoveMenuId>> {
  const menu = captainMoveMenu(captains, resolve);
  if (menu === null) return [];
  return [
    {
      id: menu.id,
      label: menu.title,
      icon: "ship-wheel",
      ...(menu.choices.length === 0
        ? {}
        : { children: menu.choices.map(({ id, title }) => ({ id, label: title })) }),
    },
  ];
}

/** A captain's tools come with its session, so the role changes only between turns. */
function captainMenuItems(
  state: Pick<ThreadActionMenuState, "captain" | "captains" | "canLeaveCaptain" | "isRunning">,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return [
    ...buildCaptainMoveItems(state.captains ?? [], resolve),
    ...(state.canLeaveCaptain
      ? [
          {
            id: "leave-captain" as const,
            label: resolve(msg("Remove from captain")),
            icon: "ship-wheel",
          },
        ]
      : []),
    ...(state.captain === undefined
      ? []
      : [
          {
            id: state.captain ? ("end-captain" as const) : ("make-captain" as const),
            label: state.captain
              ? resolve(msg("Stop being captain"))
              : resolve(msg("Make captain")),
            icon: "ship-wheel",
            disabled: state.isRunning,
          },
        ]),
  ];
}

/** Lists the groups to join. With none to join, the entry opens the dialog for a new group. */
export function buildGroupMenuItems(
  state: {
    readonly grouped: boolean;
    readonly groups: ReadonlyArray<ThreadGroup>;
    readonly disabled?: boolean;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<GroupMenuId>> {
  const { grouped, groups } = state;
  const lock = state.disabled ? { disabled: true } : {};
  return [
    groups.length === 0
      ? {
          id: "group",
          label: grouped ? resolve(msg("Move to group…")) : resolve(msg("Add to group…")),
          icon: "list-tree",
          ...lock,
        }
      : {
          id: "groups",
          label: grouped ? resolve(msg("Move to group")) : resolve(msg("Add to group")),
          icon: "list-tree",
          ...lock,
          children: [
            ...groups.map((group) => ({
              id: `group:${group.id}` as const,
              label: group.name,
              ...lock,
            })),
            { id: "group", label: resolve(msg("New group…")), separatorBefore: true, ...lock },
          ],
        },
    ...(grouped
      ? [
          {
            id: "ungroup" as const,
            label: resolve(msg("Remove from group")),
            icon: "ungroup",
            ...lock,
          },
        ]
      : []),
  ];
}

export const THREAD_ACTION_SHORTCUTS: Partial<Record<ThreadActionMenuId, KeybindingCommand>> = {
  popout: "thread.popout",
  "mark-done": "thread.mark-done",
  reopen: "thread.mark-done",
  pin: "thread.pin",
  unpin: "thread.pin",
  "regenerate-title": "thread.regenerateTitle",
  "mark-unread": "thread.toggleRead",
};

function withShortcutDetails(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  shortcutLabel: ThreadActionMenuState["shortcutLabel"],
  canToggleUnread: boolean,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  if (!shortcutLabel) return items;
  return items.map((item) => {
    if (item.id === "mark-unread" && !canToggleUnread) return item;
    const command = THREAD_ACTION_SHORTCUTS[item.id];
    const label = command ? shortcutLabel(command) : null;
    return label ? { ...item, detail: label } : item;
  });
}

function snoozeChildren(
  presets: ReadonlyArray<SnoozePreset>,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return [
    ...presets.map((preset) => ({
      id: `snooze:${preset.id}` as const,
      label: preset.label,
      detail: preset.whenLabel,
    })),
    {
      id: "snooze:custom" as const,
      label: resolve(msg("Custom…")),
      separatorBefore: presets.length > 0,
    },
  ];
}

function automaticCompletionMenu(
  enabled: boolean,
  resolve: MessageResolver,
): ContextMenuItem<ThreadActionMenuId> {
  return {
    id: "auto-mark-done",
    label: resolve(msg("Automatic completion")),
    children: [
      {
        id: "auto-mark-done:enabled",
        label: resolve(msg("Follow settings")),
        checked: enabled,
      },
      {
        id: "auto-mark-done:disabled",
        label: resolve(msg({ context: "auto-mark-done never" })`Never`),
        checked: !enabled,
      },
    ],
  };
}

function copyChildren(
  branch: string | null,
  resolve: MessageResolver,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return [
    { id: "copy-thread-id", label: resolve(msg("Thread ID")), icon: "hash" },
    ...(branch
      ? [
          {
            id: "copy-branch" as const,
            label: resolve(msg({ context: "copy the git branch name" })`Branch`),
            icon: "git-branch",
            separatorBefore: true,
          },
        ]
      : []),
    {
      id: "copy-path",
      label: resolve(msg({ context: "copy the file path" })`Path`),
      icon: "folder",
      separatorBefore: !branch,
    },
  ];
}

export function joinMenuGroups<T extends string>(
  groups: ReadonlyArray<ReadonlyArray<ContextMenuItem<T>>>,
): ReadonlyArray<ContextMenuItem<T>> {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      group.map((item, itemIndex) =>
        index > 0 && itemIndex === 0 ? { ...item, separatorBefore: true } : item,
      ),
    );
}

function submenuOrSingle(
  item: ContextMenuItem<ThreadActionMenuId>,
  children: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  if (children.length <= 1) return children;
  return [{ ...item, children }];
}

function lockForReadOnly(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  canTriage: boolean,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return items.map((item) => {
    const locked =
      threadActionRequiresOperate(item.id) && !(canTriage && isThreadTriageAction(item.id));
    if (locked) {
      return {
        ...item,
        disabled: true,
        ...(item.children
          ? { children: item.children.map((child) => ({ ...child, disabled: true })) }
          : {}),
      };
    }
    if (!item.children) return item;
    const children = lockForReadOnly(item.children, canTriage);
    return children.every((child) => child.disabled)
      ? { ...item, disabled: true, children }
      : { ...item, children };
  });
}

function newThreadOnBranchItem(branch: string, resolve: MessageResolver) {
  return {
    id: "new-thread-on-branch" as const,
    label: resolve(msg`New thread on ${{ branch }}`),
  };
}

export function buildSidebarThreadMenuItems(
  state: SidebarThreadMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const status: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    state.isPinned
      ? { id: "unpin", label: resolve(msg({ context: "verb, unpin the thread" })`Unpin`) }
      : { id: "pin", label: resolve(msg({ context: "verb, pin the thread" })`Pin`) },
    state.isSnoozed
      ? { id: "unsnooze", label: resolve(msg({ context: "verb, wake a snoozed thread" })`Wake`) }
      : {
          id: "snooze",
          label: resolve(msg({ context: "verb, snooze the thread" })`Snooze`),
          disabled: !state.canSnoozeNow,
          children: snoozeChildren(state.snoozePresets, resolve),
        },
    state.isDone
      ? { id: "reopen", label: resolve(msg("Reopen thread")) }
      : state.runBlocksDone
        ? { id: "stop-and-mark-done", label: resolve(msg("Stop and mark thread as Done")) }
        : { id: "mark-done", label: resolve(msg("Mark thread as Done")) },
    automaticCompletionMenu(state.autoMarkDoneEnabled, resolve),
    ...(state.hasCompletedRun && !state.isRunning
      ? [{ id: "mark-unread" as const, label: resolve(msg("Mark unread")) }]
      : []),
  ];
  const organize: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.grouped !== undefined
      ? [
          {
            id: "group" as const,
            label: state.grouped ? resolve(msg("Move to group…")) : resolve(msg("Add to group…")),
          },
          ...(state.grouped
            ? [{ id: "ungroup" as const, label: resolve(msg("Remove from group")) }]
            : []),
        ]
      : []),
    ...(state.canMoveWorkspace
      ? [
          {
            id: "move-workspace" as const,
            label: resolve(msg("Move to project…")),
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canTurnIntoProject
      ? [
          {
            id: "turn-into-project" as const,
            label: resolve(msg("Turn into project")),
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.projectFilter
      ? [
          {
            id: "filter-by-project" as const,
            label: state.projectFilter.isActive
              ? resolve(msg("Show all projects"))
              : resolve(msg`Filter by ${{ project: state.projectFilter.label }}`),
          },
        ]
      : []),
    { id: "project-settings", label: resolve(msg("Project settings")) },
    ...(state.projectPinned == null
      ? []
      : [
          state.projectPinned
            ? { id: "unpin-project" as const, label: resolve(msg("Unpin project")) }
            : { id: "pin-project" as const, label: resolve(msg("Pin project")) },
        ]),
  ];
  const groupedItems = joinMenuGroups([
    status,
    [
      {
        id: "rename",
        label: resolve(msg("Rename…")),
      },
      {
        id: "regenerate-title",
        label: state.isRegeneratingTitle
          ? resolve(msg("Regenerating…"))
          : resolve(msg("Regenerate title")),
        disabled: state.isRegeneratingTitle,
      },
      ...submenuOrSingle(
        {
          id: "organize",
          label: resolve(msg({ context: "submenu, organize the thread" })`Organize`),
        },
        organize,
      ),
      ...captainMenuItems(state, resolve).map(({ icon: _icon, ...item }) => item),
    ],
    [
      ...(state.branch ? [newThreadOnBranchItem(state.branch, resolve)] : []),
      ...(state.canOpenBeside
        ? [{ id: "open-beside" as const, label: resolve(msg("Open to the side")) }]
        : []),
      ...(state.canPopout
        ? [
            {
              id: "popout" as const,
              label: state.isPoppedOut
                ? resolve(msg("Return to main window"))
                : resolve(msg("Pop out into window")),
            },
          ]
        : []),
      ...(state.canContinueElsewhere
        ? [
            {
              id: "continue-elsewhere" as const,
              label: resolve(msg("Continue on another machine…")),
              disabled: state.isRunning,
            },
          ]
        : []),
      ...(state.canShareWithGuest
        ? [{ id: "share-guest" as const, label: resolve(msg("Open on another device…")) }]
        : []),
      { id: "copy-thread", label: resolve(msg("Copy link")) },
      {
        id: "copy",
        label: resolve(msg({ context: "submenu of other things to copy" })`Copy other`),
        children: copyChildren(state.branch, resolve).map(({ icon: _icon, ...child }) => child),
      },
    ],
    [
      {
        id: "archive",
        label: resolve(msg({ context: "verb, archive the thread" })`Archive`),
        disabled: state.isRunning,
      },
      {
        id: "delete",
        label: state.confirmsDelete
          ? resolve(msg({ context: "verb, delete the thread" })`Delete…`)
          : resolve(msg({ context: "verb, delete the thread" })`Delete`),
        destructive: true,
      },
    ],
  ]);
  const items = withShortcutDetails(
    groupedItems,
    state.shortcutLabel,
    state.canToggleUnread !== false,
  );
  return state.canOperate ? items : lockForReadOnly(items, state.canTriage === true);
}

export function buildThreadActionMenuItems(
  state: ThreadActionMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const menuItems: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.canPopout && state.isPoppedOut
      ? [
          {
            id: "popout" as const,
            label: resolve(msg("Return to main window")),
            icon: "square-arrow-down-left",
          },
        ]
      : []),
    ...(state.canFind
      ? [{ id: "find" as const, label: resolve(msg("Find in thread")), icon: "text-search" }]
      : []),
    ...(state.canOpenBeside
      ? [{ id: "open-beside" as const, label: resolve(msg("Open to the side")), icon: "columns-2" }]
      : []),
    ...(state.canPopout && !state.isPoppedOut
      ? [
          {
            id: "popout" as const,
            label: resolve(msg("Pop out into window")),
            icon: "square-arrow-out-up-right",
          },
        ]
      : []),
    ...(state.branch
      ? [{ ...newThreadOnBranchItem(state.branch, resolve), icon: "message-square-plus" }]
      : []),
    state.isPinned
      ? { id: "unpin" as const, label: resolve(msg("Unpin thread")), icon: "pin-off" }
      : { id: "pin" as const, label: resolve(msg("Pin thread")), icon: "pin" },
    state.isDone
      ? { id: "reopen" as const, label: resolve(msg("Reopen thread")), icon: "circle-check" }
      : state.runBlocksDone
        ? {
            id: "stop-and-mark-done" as const,
            label: resolve(msg("Stop and mark thread as Done")),
            icon: "circle-check",
          }
        : {
            id: "mark-done" as const,
            label: resolve(msg("Mark thread as Done")),
            icon: "circle-check",
          },
    state.isSnoozed
      ? { id: "unsnooze" as const, label: resolve(msg("Wake thread")), icon: "clock" }
      : {
          id: "snooze" as const,
          label: resolve(msg({ context: "verb, snooze the thread" })`Snooze`),
          icon: "clock",
          disabled: !state.canSnoozeNow,
          children: snoozeChildren(state.snoozePresets, resolve),
        },
    ...(state.grouped !== undefined
      ? buildGroupMenuItems({ grouped: state.grouped, groups: state.groups ?? [] }, resolve)
      : []),
    ...captainMenuItems(state, resolve),
    { id: "rename", label: resolve(msg("Rename thread")), icon: "pencil", separatorBefore: true },
    {
      id: "regenerate-title",
      label: state.isRegeneratingTitle
        ? resolve(msg("Regenerating…"))
        : resolve(msg("Regenerate title")),
      icon: "refresh-cw",
      disabled: state.isRegeneratingTitle,
    },
    ...(state.hasCompletedRun && !state.isRunning
      ? [{ id: "mark-unread" as const, label: resolve(msg("Mark unread")), icon: "mail-open" }]
      : []),
    ...(state.canShareWithGuest
      ? [
          {
            id: "share-guest" as const,
            label: resolve(msg("Open on another device")),
            icon: "smartphone",
          },
        ]
      : []),
    ...(state.canMoveWorkspace
      ? [
          {
            id: "move-workspace" as const,
            label: resolve(msg("Move to project…")),
            icon: "folder",
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.canContinueElsewhere
      ? [
          {
            id: "continue-elsewhere" as const,
            label: resolve(msg("Continue on another machine…")),
            icon: "monitor-up",
            disabled: state.isRunning,
          },
        ]
      : []),
    ...(state.projectFilter
      ? [
          {
            id: "filter-by-project" as const,
            label: state.projectFilter.isActive
              ? resolve(msg("Show all projects"))
              : resolve(msg`Filter by ${{ project: state.projectFilter.label }}`),
            icon: "folder-tree",
          },
        ]
      : []),
    ...(state.canTurnIntoProject
      ? [
          {
            id: "turn-into-project" as const,
            label: resolve(msg("Turn into project")),
            icon: "folder-plus",
            disabled: state.isRunning,
          },
        ]
      : []),
    { ...automaticCompletionMenu(state.autoMarkDoneEnabled, resolve), icon: "timer" },
    {
      id: "copy-thread",
      label: resolve(msg("Copy link")),
      icon: "message-square",
      separatorBefore: true,
    },
    {
      id: "copy",
      label: resolve(msg({ context: "submenu of other things to copy" })`Copy other`),
      icon: "copy",
      children: copyChildren(state.branch, resolve),
    },
    { id: "project-settings", label: resolve(msg("Project settings")), icon: "settings" },
    ...(state.projectPinned == null
      ? []
      : [
          state.projectPinned
            ? {
                id: "unpin-project" as const,
                label: resolve(msg("Unpin project")),
                icon: "pin-off",
              }
            : { id: "pin-project" as const, label: resolve(msg("Pin project")), icon: "pin" },
        ]),
    // Archive keeps the conversation under Settings > Archived threads, unlike Delete, so it
    // sits beside Delete without borrowing its destructive styling.
    {
      id: "archive",
      label: resolve(msg("Archive thread")),
      icon: "archive",
      disabled: state.isRunning,
      separatorBefore: true,
    },
    {
      id: "delete",
      label: resolve(msg({ context: "verb, delete the thread" })`Delete`),
      destructive: true,
      icon: "trash",
    },
  ];
  const items = withShortcutDetails(
    menuItems,
    state.shortcutLabel,
    state.canToggleUnread !== false,
  );
  return state.canOperate ? items : lockForReadOnly(items, state.canTriage === true);
}
