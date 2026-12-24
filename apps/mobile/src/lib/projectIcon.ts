import type { ProjectFaviconImage } from "@supaterm/client-runtime/project-favicon-cache";
import { isScratchProject } from "@supaterm/client-runtime/state/projects";
import type { ProjectIconColor, ProjectIconOverride } from "@supaterm/contracts/project";
import type { IconNode } from "@supaterm/icons/nodes";
import { resolveProjectIcon } from "@supaterm/icons/project";
import { projectMonogram } from "@supaterm/shared/projectMonogram";

export type ProjectIconGlyph =
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "icon"; readonly node: IconNode; readonly color: ProjectIconColor }
  | { readonly kind: "monogram"; readonly text: string; readonly color: ProjectIconColor };

/** Hermes lacks Intl.Segmenter; fold combining marks into base characters instead. */
export function countGlyphs(text: string): number {
  return Array.from(text.replace(/\p{M}/gu, "")).length;
}

export function projectAutoMonogram(
  projectTitle: string,
  color: ProjectIconColor,
): ProjectIconGlyph | null {
  if (!projectTitle.trim()) return null;
  return { kind: "monogram", text: projectMonogram(projectTitle), color };
}

export function resolveProjectIconGlyph(
  projectIcon: ProjectIconOverride | null | undefined,
): ProjectIconGlyph | null {
  switch (projectIcon?.kind) {
    case "emoji":
      return { kind: "emoji", emoji: projectIcon.emoji };
    case "monogram":
      return { kind: "monogram", text: projectIcon.text, color: projectIcon.color };
    case "icon":
    case "lucide":
      return { kind: "icon", node: resolveProjectIcon(projectIcon).node, color: projectIcon.color };
    case undefined:
      return null;
  }
}

export type ProjectChipIcon =
  | { readonly kind: "favicon"; readonly uri: string; readonly tile: boolean }
  | ProjectIconGlyph;

/** The tile behind an icon that a theme's background would swallow; lengths are shares of it. */
export const PROJECT_ICON_TILE = {
  colors: { light: "#262626", dark: "#e5e5e5" },
  inset: 0.08,
  radius: 0.25,
} as const;

interface ProjectChipIconSource {
  readonly title: string;
  readonly workspaceRoot: string;
  readonly projectIcon?: ProjectIconOverride | null;
}

export function resolveProjectChipIcon<Project extends ProjectChipIconSource>(
  project: Project,
  scratchWorkspaceRoot: string | null | undefined,
  faviconImage: (source: Project) => ProjectFaviconImage | null,
  monogramColor: (projectTitle: string) => ProjectIconColor,
  fallbacks: ReadonlyArray<Project> = [],
): ProjectChipIcon | null {
  if (isScratchProject(project, scratchWorkspaceRoot)) return null;
  for (const source of [project, ...fallbacks]) {
    const glyph = resolveProjectIconGlyph(source.projectIcon);
    if (glyph) return glyph;
    const favicon = faviconImage(source);
    if (favicon) return { kind: "favicon", uri: favicon.url, tile: favicon.tile };
  }
  return projectAutoMonogram(project.title, monogramColor(project.title));
}

const PROJECT_ICON_COLOR_CLASSES: Record<
  ProjectIconColor,
  { readonly text: string; readonly background: string }
> = {
  gray: { text: "text-gray-500", background: "bg-gray-500/15" },
  red: { text: "text-red-500", background: "bg-red-500/15" },
  orange: { text: "text-orange-500", background: "bg-orange-500/15" },
  amber: { text: "text-amber-500", background: "bg-amber-500/15" },
  yellow: { text: "text-yellow-500", background: "bg-yellow-500/15" },
  lime: { text: "text-lime-500", background: "bg-lime-500/15" },
  green: { text: "text-green-500", background: "bg-green-500/15" },
  emerald: { text: "text-emerald-500", background: "bg-emerald-500/15" },
  teal: { text: "text-teal-500", background: "bg-teal-500/15" },
  cyan: { text: "text-cyan-500", background: "bg-cyan-500/15" },
  sky: { text: "text-sky-500", background: "bg-sky-500/15" },
  blue: { text: "text-blue-500", background: "bg-blue-500/15" },
  indigo: { text: "text-indigo-500", background: "bg-indigo-500/15" },
  violet: { text: "text-violet-500", background: "bg-violet-500/15" },
  purple: { text: "text-purple-500", background: "bg-purple-500/15" },
  fuchsia: { text: "text-fuchsia-500", background: "bg-fuchsia-500/15" },
  pink: { text: "text-pink-500", background: "bg-pink-500/15" },
  rose: { text: "text-rose-500", background: "bg-rose-500/15" },
};

export function projectIconColorClassNames(color: ProjectIconColor) {
  return PROJECT_ICON_COLOR_CLASSES[color];
}

export const PROJECT_ICON_COLORS: Record<ProjectIconColor, string> = {
  gray: "#6b7280",
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  yellow: "#eab308",
  lime: "#84cc16",
  green: "#22c55e",
  emerald: "#10b981",
  teal: "#14b8a6",
  cyan: "#06b6d4",
  sky: "#0ea5e9",
  blue: "#3b82f6",
  indigo: "#6366f1",
  violet: "#8b5cf6",
  purple: "#a855f7",
  fuchsia: "#d946ef",
  pink: "#ec4899",
  rose: "#f43f5e",
};
