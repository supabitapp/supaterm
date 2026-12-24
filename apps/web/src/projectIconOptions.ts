import { ProjectMonogramText } from "@supaterm/contracts/project";
import { PROJECT_ICONS, type ProjectIcon } from "@supaterm/icons/project";
import { countProjectMonogramGraphemes } from "@supaterm/shared/projectMonogram";
import * as Schema from "effect/Schema";
export { PROJECT_ICON_COLORS, projectIconColorClassName } from "./projectIconColors";
import { msg, type Msg } from "gt-react";

const isProjectMonogramText = Schema.is(ProjectMonogramText);

export const PROJECT_EMOJIS: ReadonlyArray<{
  readonly emoji: string;
  readonly label: string | Msg;
}> = [
  { emoji: "💻", label: msg({ context: "emoji name, project icon" })`Computer` },
  { emoji: "🛠️", label: msg({ context: "emoji name, project icon" })`Tools` },
  { emoji: "🚀", label: msg({ context: "emoji name, project icon" })`Rocket` },
  { emoji: "🤖", label: msg({ context: "emoji name, project icon" })`Robot` },
  { emoji: "✨", label: msg({ context: "emoji name, project icon" })`Sparkles` },
  { emoji: "⚡", label: msg({ context: "emoji name, project icon" })`Lightning` },
  { emoji: "🌐", label: msg({ context: "emoji name, project icon" })`Web` },
  { emoji: "📱", label: msg({ context: "emoji name, project icon" })`Mobile` },
  { emoji: "🖥️", label: msg({ context: "emoji name, project icon" })`Desktop` },
  { emoji: "⌨️", label: msg({ context: "emoji name, project icon" })`Keyboard` },
  { emoji: "⚙️", label: msg({ context: "emoji name, project icon" })`Gear` },
  { emoji: "🗄️", label: msg({ context: "emoji name, project icon" })`Database` },
  { emoji: "☁️", label: msg({ context: "emoji name, project icon" })`Cloud` },
  { emoji: "📦", label: msg({ context: "emoji name, project icon" })`Package` },
  { emoji: "📚", label: msg({ context: "emoji name, project icon" })`Books` },
  { emoji: "🧪", label: msg({ context: "emoji name, project icon" })`Test tube` },
  { emoji: "🔒", label: msg({ context: "emoji name, project icon" })`Lock` },
  { emoji: "🎮", label: msg({ context: "emoji name, project icon" })`Game` },
  { emoji: "🎵", label: msg({ context: "emoji name, project icon" })`Music` },
  { emoji: "🎬", label: msg({ context: "emoji name, project icon" })`Movie` },
  { emoji: "🖼️", label: msg({ context: "emoji name, project icon" })`Picture` },
  { emoji: "🛍️", label: msg({ context: "emoji name, project icon" })`Shopping` },
  { emoji: "🔥", label: msg({ context: "emoji name, project icon" })`Fire` },
  { emoji: "💡", label: msg({ context: "emoji name, project icon" })`Idea` },
  { emoji: "🧩", label: msg({ context: "emoji name, project icon" })`Puzzle` },
  { emoji: "📊", label: msg({ context: "emoji name, project icon" })`Chart` },
  { emoji: "🧠", label: msg({ context: "emoji name, project icon" })`Brain` },
  { emoji: "🦄", label: msg({ context: "emoji name, project icon" })`Unicorn` },
  { emoji: "🐙", label: msg({ context: "emoji name, project icon" })`Octopus` },
  { emoji: "🌱", label: msg({ context: "emoji name, project icon" })`Seedling` },
];

export function filterProjectIcons(query: string): ReadonlyArray<ProjectIcon> {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/[\s-]+/)
    .filter(Boolean);
  if (terms.length === 0) return PROJECT_ICONS;
  const matches = PROJECT_ICONS.filter((icon) =>
    terms.every((term) => icon.name.includes(term) || icon.keywords.includes(term)),
  );
  const exact = matches.find((icon) => icon.name === terms.join("-"));
  return exact ? [exact, ...matches.filter((icon) => icon !== exact)] : matches;
}

// The server also rejects monograms longer than two graphemes (ProjectCommands.ts).
export function isValidProjectMonogram(text: string): boolean {
  if (!isProjectMonogramText(text)) return false;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return countProjectMonogramGraphemes(text, segmenter) <= 2;
}

export function firstEmoji(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed);
  const segment = segments[Symbol.iterator]().next().value?.segment;
  const isFlag = /^\p{Regional_Indicator}{2}$/u.test(segment ?? "");
  const isKeycap = /^[#*0-9]\uFE0F?\u20E3$/u.test(segment ?? "");
  if (!segment || (!/\p{Extended_Pictographic}/u.test(segment) && !isFlag && !isKeycap)) {
    return null;
  }
  return segment;
}
