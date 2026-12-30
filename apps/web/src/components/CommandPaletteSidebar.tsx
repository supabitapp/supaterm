import { useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import { SquarePenIcon } from "@supaterm/icons";
import { useGT, useMessages } from "gt-react";
import { useComposerDraftStore } from "../composerDraftStore";
import { threadJumpCommandForIndex } from "../keybindings";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import { sidebarJumpRow, type SidebarListItem } from "./Sidebar.logic";
import { sidebarPickerSource } from "./sidebar/threadJumpTargets";
import { composerDraftPreview } from "~/lib/terminalContext";

export function useSidebarPickerList(enabled: boolean) {
  return useSyncExternalStore(sidebarPickerSource.subscribe, () =>
    enabled ? sidebarPickerSource.getSnapshot() : null,
  );
}

export function useSidebarPickerGroups(
  list: readonly SidebarListItem[] | null,
  byValue: ReadonlyMap<string, CommandPaletteActionItem>,
) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const getDraft = useComposerDraftStore((store) => store.getComposerDraft);
  if (!list) return null;

  const sections = {
    pinned: gt({ context: "sidebar section" })`Pinned`,
    active: gt({
      context: "sidebar section: threads that finished, failed, or wait for the user",
    })`Needs you`,
    working: gt({ context: "sidebar section" })`Working`,
    snoozed: gt({ context: "sidebar section" })`Snoozed`,
    done: gt({ context: "sidebar section" })`Done`,
  };
  const groups: { value: string; label: string; items: CommandPaletteActionItem[] }[] = [];
  let parent: Extract<SidebarListItem, { kind: "group" }> | null = null;
  let index = 0;
  let previousKey: string | null = null;
  for (const item of list) {
    if (item.kind === "group") {
      parent = item;
      continue;
    }
    if (item.kind === "marker") parent = null;
    const row = sidebarJumpRow(item);
    if (!row) continue;
    const shortcutCommand = threadJumpCommandForIndex(index++);
    let action: CommandPaletteActionItem;
    if (row.type === "draft") {
      const draft = getDraft(row.draftId);
      const title = draft && composerDraftPreview(draft, messages);
      action = {
        kind: "action",
        value: row.key,
        title: title || gt`Unsent draft`,
        description: title ? gt`Unsent draft` : null,
        searchTerms: [],
        icon: (
          <span className="flex h-7 w-5 items-center justify-center">
            <SquarePenIcon className={ITEM_ICON_CLASS} />
          </span>
        ),
        run: async () => {
          await navigate({ to: "/draft/$draftId", params: { draftId: row.draftId } });
        },
      };
    } else {
      const thread = byValue.get(`thread:${row.key}`);
      if (!thread) continue;
      action = {
        ...thread,
        threadPicker: parent?.projectKey
          ? "project"
          : parent?.environmentId
            ? "environment"
            : "sidebar",
      };
    }
    const section = item.kind === "thread" ? item.section : "active";
    const group = item.kind === "thread" ? item.threadGroup : undefined;
    const key = parent?.key ?? `${section}:${group ?? ""}`;
    if (key !== previousKey) {
      const label =
        parent?.label ??
        (group && action.threadGroupName ? action.threadGroupName : sections[section]);
      groups.push({ value: row.key, label, items: [] });
      previousKey = key;
    }
    groups.at(-1)!.items.push(shortcutCommand ? { ...action, shortcutCommand } : action);
  }
  return groups;
}
