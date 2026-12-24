import { sameThreadGroup, type ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  ProjectMonogramText,
  type ProjectIconColor,
  type ProjectIconOverride,
} from "@supaterm/contracts/project";

import { countProjectMonogramGraphemes, projectMonogram } from "@supaterm/shared/projectMonogram";
import * as Schema from "effect/Schema";
import emojiRegex from "emoji-regex";
import { msg } from "gt-i18n";
import { PROJECT_ICONS, resolveProjectIcon } from "@supaterm/icons/project";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { threadGroupEditTargets, threadGroupIcons, threadGroupName } from "./state/threadGroups.ts";

export const groupIconColorLabels = {
  gray: msg({ context: "colour name, project icon colour" })`Gray`,
  red: msg({ context: "colour name, project icon colour" })`Red`,
  orange: msg({ context: "colour name, project icon colour" })`Orange`,
  amber: msg({ context: "colour name, project icon colour" })`Amber`,
  yellow: msg({ context: "colour name, project icon colour" })`Yellow`,
  lime: msg({ context: "colour name, project icon colour" })`Lime`,
  green: msg({ context: "colour name, project icon colour" })`Green`,
  emerald: msg({ context: "colour name, project icon colour" })`Emerald`,
  teal: msg({ context: "colour name, project icon colour" })`Teal`,
  cyan: msg({ context: "colour name, project icon colour" })`Cyan`,
  sky: msg({ context: "colour name, project icon colour" })`Sky`,
  blue: msg({ context: "colour name, project icon colour" })`Blue`,
  indigo: msg({ context: "colour name, project icon colour" })`Indigo`,
  violet: msg({ context: "colour name, project icon colour" })`Violet`,
  purple: msg({ context: "colour name, project icon colour" })`Purple`,
  fuchsia: msg({ context: "colour name, project icon colour" })`Fuchsia`,
  pink: msg({ context: "colour name, project icon colour" })`Pink`,
  rose: msg({ context: "colour name, project icon colour" })`Rose`,
} as const;

const isMonogram = Schema.is(ProjectMonogramText);
const suggestions = [
  "folder-code",
  "bug",
  "git-pull-request",
  "git-branch",
  "terminal",
  "code-xml",
  "list-todo",
  "calendar",
  "kanban",
  "briefcase",
  "target",
  "flag",
  "star",
  "heart",
  "rocket",
  "sparkles",
  "zap",
  "bot",
  "database",
  "server",
  "globe",
  "cloud",
  "layers",
  "blocks",
  "message-square",
  "users",
  "mail",
  "book-open",
  "palette",
  "lightbulb",
];

export function groupIconNames(query: string) {
  const filter = query.trim().toLowerCase().replaceAll(/\s+/g, "-");
  if (!filter)
    return [
      ...new Set(suggestions.map((name) => resolveProjectIcon({ kind: "lucide", name }).name)),
    ];
  const matches = PROJECT_ICONS.filter(
    (icon) => icon.name.includes(filter) || icon.keywords.includes(filter),
  ).map((icon) => icon.name);
  const exact = matches.indexOf(filter);
  if (exact > 0) {
    matches.splice(exact, 1);
    matches.unshift(filter);
  }
  return matches.slice(0, 60);
}

interface Draft {
  id: string;
  originalName: string;
  originalIcon: ThreadGroup["icon"];
  name: string;
  mode: Exclude<ProjectIconOverride["kind"], "lucide">;
  color: ProjectIconColor;
  iconName: string | undefined;
  emoji: string;
  letters: string;
}

export function groupDraft(group: ThreadGroup, threads: readonly EnvironmentThreadShell[]): Draft {
  const { id, name } = group;
  const icon = group.icon ?? threadGroupIcons(threads).get(id);
  return {
    id,
    originalName: name,
    originalIcon: icon,
    name,
    mode: icon?.kind === "lucide" ? "icon" : (icon?.kind ?? "icon"),
    color: icon && icon.kind !== "emoji" ? icon.color : "blue",
    iconName:
      icon?.kind === "lucide" || icon?.kind === "icon" ? resolveProjectIcon(icon).name : undefined,
    emoji: icon?.kind === "emoji" ? icon.emoji : "",
    letters: icon?.kind === "monogram" ? icon.text : projectMonogram(name),
  };
}

export function threadGroupEdits(draft: Draft, threads: readonly EnvironmentThreadShell[]) {
  const next = editedThreadGroup(draft);
  if (!next) return [];
  const keepIcon = sameThreadGroup(next, { ...next, icon: draft.originalIcon });
  return threadGroupEditTargets(threads, draft.id).flatMap((thread) => {
    const live = thread.group!;
    const name = next.name === draft.originalName ? live.name : next.name;
    const group = { ...(keepIcon ? live : next), name };
    return sameThreadGroup(live, group) ? [] : [{ thread, group }];
  });
}

export function editedThreadGroup(draft: Draft): ThreadGroup | null {
  const name = threadGroupName(draft.name);
  if (!name) return null;
  const { id, mode: kind, color, originalIcon } = draft;
  if (kind === "icon") {
    if (
      draft.iconName &&
      originalIcon?.kind === "lucide" &&
      resolveProjectIcon(originalIcon).name === draft.iconName &&
      color === originalIcon.color
    )
      return { id, name, icon: originalIcon };
    return draft.iconName
      ? { id, name, icon: { kind, name: draft.iconName, color } }
      : { id, name };
  }
  if (kind === "emoji") {
    const emoji = draft.emoji.trim();
    if (originalIcon?.kind === kind && originalIcon.emoji === emoji)
      return { id, name, icon: originalIcon };
    return emoji.length <= 32 && emojiRegex().exec(emoji)?.[0] === emoji
      ? { id, name, icon: { kind, emoji } }
      : null;
  }
  if (originalIcon?.kind === kind && originalIcon.text === draft.letters)
    return { id, name, icon: { ...originalIcon, color } };
  const text = draft.letters.normalize("NFKC").trim().toUpperCase();
  return isMonogram(text) && countProjectMonogramGraphemes(text) <= 2
    ? { id, name, icon: { kind, text, color } }
    : null;
}
