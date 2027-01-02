import type { ContextMenuItem } from "@supaterm/contracts/ipc";
import {
  ArchiveIcon,
  CircleCheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  HashIcon,
  type IconComponent,
  ListTreeIcon,
  MailUnreadIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  MonitorIcon,
  PictureInPictureIcon,
  PinIcon,
  PinOffIcon,
  RefreshCwIcon,
  ShipWheelIcon,
  TimerIcon,
  TrashIcon,
  UnlinkIcon,
} from "@supaterm/icons";
import { mSource, msg } from "gt-react";

import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import { THREAD_ACTION_SHORTCUTS, type ThreadActionMenuId } from "./threadActionMenu.logic";
import type { MessageResolver } from "../i18n/messages";

interface ThreadPaletteCommand {
  readonly icon: IconComponent;
  readonly searchTerms: ReadonlyArray<string>;
  /** Replaces a menu label that only reads right inside the thread's own menu. */
  readonly title?: string;
}

type SnoozePresetAction = Extract<ThreadActionMenuId, `snooze:${string}`>;
type GroupJoinAction = Extract<ThreadActionMenuId, `group:${string}`>;
type CaptainMoveAction = Extract<ThreadActionMenuId, `captain:${string}`>;

const isSnoozePresetAction = (id: ThreadActionMenuId): id is SnoozePresetAction =>
  id.startsWith("snooze:");
const isGroupJoinAction = (id: ThreadActionMenuId): id is GroupJoinAction =>
  id.startsWith("group:");
const isCaptainMoveAction = (id: ThreadActionMenuId): id is CaptainMoveAction =>
  id.startsWith("captain:");

// Keyed by every thread menu action so a new one cannot skip the palette by
// accident. null leaves an action out: the palette already offers it in its own
// form, it has no meaning for the thread being viewed, or it only groups
// choices that are listed on their own.
const THREAD_PALETTE_COMMANDS: Record<
  Exclude<ThreadActionMenuId, SnoozePresetAction | GroupJoinAction | CaptainMoveAction>,
  ThreadPaletteCommand | null
> = {
  organize: null,
  find: null,
  "open-beside": null,
  popout: {
    icon: ExternalLinkIcon,
    searchTerms: ["popout", "pop out", "detach", "window", "new window", "main window", "thread"],
  },
  "filter-by-project": null,
  "project-settings": null,
  "pin-project": null,
  "unpin-project": null,
  "auto-mark-done": null,
  copy: null,
  "new-thread-on-branch": {
    icon: MessageSquarePlusIcon,
    searchTerms: ["new thread", "branch", "worktree", "same"],
  },
  "move-workspace": {
    icon: FolderIcon,
    searchTerms: ["move", "project", "workspace", "folder", "no project"],
  },
  "continue-elsewhere": {
    icon: MonitorIcon,
    searchTerms: ["continue", "move", "machine", "thread"],
  },
  "turn-into-project": {
    icon: FolderPlusIcon,
    searchTerms: ["turn into project", "promote", "no project", "scratch", "folder"],
  },
  pin: { icon: PinIcon, searchTerms: ["pin", "thread"] },
  unpin: { icon: PinOffIcon, searchTerms: ["unpin", "thread"] },
  "mark-done": {
    icon: CircleCheckIcon,
    searchTerms: ["done", "complete", "finish", "resolve", "thread"],
  },
  "stop-and-mark-done": {
    icon: CircleCheckIcon,
    searchTerms: ["stop", "done", "complete", "finish", "thread"],
  },
  reopen: {
    icon: CircleCheckIcon,
    searchTerms: ["reopen", "not done", "undo", "thread"],
  },
  "auto-mark-done:enabled": {
    title: msg("Turn on automatic completion"),
    icon: TimerIcon,
    searchTerms: ["automatic completion", "auto mark done", "enable"],
  },
  "auto-mark-done:disabled": {
    title: msg("Turn off automatic completion"),
    icon: TimerIcon,
    searchTerms: ["automatic completion", "auto mark done", "disable", "long running"],
  },
  snooze: {
    title: msg("Snooze thread"),
    icon: ClockIcon,
    searchTerms: ["snooze", "later", "remind", "defer"],
  },
  unsnooze: { icon: ClockIcon, searchTerms: ["wake", "unsnooze", "snooze"] },
  groups: { icon: ListTreeIcon, searchTerms: ["group", "thread group", "add to group", "move"] },
  group: {
    icon: ListTreeIcon,
    searchTerms: ["group", "thread group", "new group", "add to group"],
  },
  ungroup: { icon: UnlinkIcon, searchTerms: ["ungroup", "remove from group", "thread group"] },
  captains: {
    icon: ShipWheelIcon,
    searchTerms: ["captain", "move to captain", "hand over", "delegate"],
  },
  "leave-captain": { icon: ShipWheelIcon, searchTerms: ["captain", "remove", "take back"] },
  "make-captain": {
    icon: ShipWheelIcon,
    searchTerms: ["captain", "orchestrate", "delegate", "agents"],
  },
  "end-captain": { icon: ShipWheelIcon, searchTerms: ["captain", "stop", "end"] },
  rename: { icon: PencilIcon, searchTerms: ["rename", "title", "name", "thread"] },
  "regenerate-title": {
    icon: RefreshCwIcon,
    searchTerms: ["regenerate", "title", "rename", "name", "thread"],
  },
  "mark-unread": {
    title: msg("Mark thread unread"),
    icon: MailUnreadIcon,
    searchTerms: ["unread", "mark", "thread"],
  },
  "share-guest": null,
  "copy-path": {
    title: msg("Copy workspace path"),
    icon: FolderIcon,
    searchTerms: ["copy", "path", "folder", "directory", "worktree", "cwd"],
  },
  "copy-branch": {
    title: msg("Copy branch name"),
    icon: GitBranchIcon,
    searchTerms: ["copy", "branch", "git"],
  },
  "copy-thread": null,
  "copy-thread-id": {
    title: msg("Copy thread ID"),
    icon: HashIcon,
    searchTerms: ["copy", "thread id", "reference"],
  },
  archive: { icon: ArchiveIcon, searchTerms: ["archive", "hide", "thread"] },
  delete: {
    title: msg("Delete thread"),
    icon: TrashIcon,
    searchTerms: ["delete", "remove", "trash", "thread"],
  },
};

export function buildThreadPaletteItems(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  run: (action: ThreadActionMenuId) => Promise<void>,
  resolve: MessageResolver = mSource,
  canToggleUnread = true,
): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  return items.flatMap((item): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> => {
    // A checked choice is the current setting; only the way to change it is a command.
    if (item.checked) return [];
    const command =
      isSnoozePresetAction(item.id) || isGroupJoinAction(item.id) || isCaptainMoveAction(item.id)
        ? null
        : THREAD_PALETTE_COMMANDS[item.id];
    if (command === null)
      return item.children
        ? buildThreadPaletteItems(item.children, run, resolve, canToggleUnread)
        : [];
    const shortcutCommand =
      item.id === "mark-unread" && !canToggleUnread ? undefined : THREAD_ACTION_SHORTCUTS[item.id];
    const Icon = item.icon === "square-arrow-down-left" ? PictureInPictureIcon : command.icon;
    const title = command.title === undefined ? item.label : resolve(command.title);
    const shared = {
      value: `action:thread:${item.id}`,
      title,
      searchTerms: [title, ...command.searchTerms],
      icon: <Icon className={ITEM_ICON_CLASS} />,
      ...(item.disabled ? { disabled: true } : {}),
      ...(shortcutCommand ? { shortcutCommand } : {}),
    };
    if (!item.children) return [{ ...shared, kind: "action", run: () => run(item.id) }];
    return [
      {
        ...shared,
        kind: "submenu",
        addonIcon: <Icon className={ADDON_ICON_CLASS} />,
        groups: [
          {
            value: item.id,
            label: title,
            items: item.children.map((child) => {
              const childTitle = child.detail ? `${child.label} (${child.detail})` : child.label;
              return {
                kind: "action",
                value: `action:thread:${child.id}`,
                title: childTitle,
                searchTerms: [childTitle],
                icon: <Icon className={ITEM_ICON_CLASS} />,
                ...(child.disabled ? { disabled: true } : {}),
                run: () => run(child.id),
              };
            }),
          },
        ],
      },
    ];
  });
}
