import type { ContextMenuItem, KeybindingCommand } from "@supaterm/contracts";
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
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  MonitorIcon,
  PinIcon,
  PinOffIcon,
  RefreshCwIcon,
  TimerIcon,
  TrashIcon,
  UnlinkIcon,
} from "@supaterm/icons";
import { msg } from "gt-react";

import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import type { ThreadActionMenuId } from "./threadActionMenu.logic";
import { m, type MessageResolver } from "../i18n/messages";

interface ThreadPaletteCommand {
  readonly icon: IconComponent;
  readonly searchTerms: ReadonlyArray<string>;
  /** Replaces a menu label that only reads right inside the thread's own menu. */
  readonly title?: string;
  readonly shortcutCommand?: KeybindingCommand;
}

type SnoozePresetAction = Extract<ThreadActionMenuId, `snooze:${string}`>;
type GroupJoinAction = Extract<ThreadActionMenuId, `group:${string}`>;

const isSnoozePresetAction = (id: ThreadActionMenuId): id is SnoozePresetAction =>
  id.startsWith("snooze:");
const isGroupJoinAction = (id: ThreadActionMenuId): id is GroupJoinAction =>
  id.startsWith("group:");

// Keyed by every thread menu action so a new one cannot skip the palette by
// accident. null leaves an action out: the palette already offers it in its own
// form, it has no meaning for the thread being viewed, or it only groups
// choices that are listed on their own.
const THREAD_PALETTE_COMMANDS: Record<
  Exclude<ThreadActionMenuId, SnoozePresetAction | GroupJoinAction>,
  ThreadPaletteCommand | null
> = {
  find: null,
  "open-beside": null,
  popout: { icon: ExternalLinkIcon, searchTerms: ["pop out", "window", "main window", "thread"] },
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
  pin: { icon: PinIcon, searchTerms: ["pin", "thread"], shortcutCommand: "thread.pin" },
  unpin: { icon: PinOffIcon, searchTerms: ["unpin", "thread"], shortcutCommand: "thread.pin" },
  "mark-done": {
    icon: CircleCheckIcon,
    searchTerms: ["done", "complete", "finish", "resolve", "thread"],
    shortcutCommand: "thread.mark-done",
  },
  "stop-and-mark-done": {
    icon: CircleCheckIcon,
    searchTerms: ["stop", "done", "complete", "finish", "thread"],
  },
  reopen: {
    icon: CircleCheckIcon,
    searchTerms: ["reopen", "not done", "undo", "thread"],
    shortcutCommand: "thread.mark-done",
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
  rename: { icon: PencilIcon, searchTerms: ["rename", "title", "name", "thread"] },
  "regenerate-title": {
    icon: RefreshCwIcon,
    searchTerms: ["regenerate", "title", "rename", "name", "thread"],
    shortcutCommand: "thread.regenerateTitle",
  },
  "mark-unread": {
    title: msg("Mark thread unread"),
    icon: MailUnreadIcon,
    searchTerms: ["unread", "mark", "thread"],
  },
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
  "copy-thread": {
    title: msg("Copy thread"),
    icon: MessageSquareIcon,
    searchTerms: ["copy", "thread", "chip", "reference", "context"],
  },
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
  resolve: MessageResolver = m,
): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  return items.flatMap((item): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> => {
    // A checked choice is the current setting; only the way to change it is a command.
    if (item.checked) return [];
    const command =
      isSnoozePresetAction(item.id) || isGroupJoinAction(item.id)
        ? null
        : THREAD_PALETTE_COMMANDS[item.id];
    if (command === null)
      return item.children ? buildThreadPaletteItems(item.children, run, resolve) : [];
    const Icon = command.icon;
    const title = command.title === undefined ? item.label : resolve(command.title);
    const shared = {
      value: `action:thread:${item.id}`,
      title,
      searchTerms: [title, ...command.searchTerms],
      icon: <Icon className={ITEM_ICON_CLASS} />,
      ...(item.disabled ? { disabled: true } : {}),
      ...(command.shortcutCommand ? { shortcutCommand: command.shortcutCommand } : {}),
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
