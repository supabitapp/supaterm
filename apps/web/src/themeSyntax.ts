import type { ThemeAppearance, ThemeDefinition, ThemeSyntax } from "@supaterm/shared/themePalettes";

const themeSyntaxListeners = new Set<() => void>();
let appliedThemeSyntax: ThemeDefinition["syntax"];

export function getAppliedThemeSyntax(appearance: ThemeAppearance): ThemeSyntax | undefined {
  return appliedThemeSyntax?.[appearance];
}

export function subscribeToThemeSyntax(listener: () => void): () => void {
  themeSyntaxListeners.add(listener);
  return () => themeSyntaxListeners.delete(listener);
}

export function notifyThemeSyntaxListeners(): void {
  for (const listener of themeSyntaxListeners) listener();
}

export function setAppliedThemeSyntax(syntax: ThemeDefinition["syntax"]): void {
  if (appliedThemeSyntax === syntax) return;
  appliedThemeSyntax = syntax;
  notifyThemeSyntaxListeners();
}

// Highlights token types and the TextMate scopes that stand for them, tried in order.
// An unmatched subtype such as `keyword.import` inherits its parent's style.
export const SYNTAX_SCOPES: ReadonlyArray<readonly [string, ...string[]]> = [
  ["comment", "comment"],
  ["string", "string"],
  ["string.escape", "constant.character.escape"],
  ["string.regex", "string.regexp"],
  ["number", "constant.numeric"],
  ["boolean", "constant.language.boolean", "constant.language"],
  ["constant", "variable.other.constant", "constant"],
  ["keyword", "keyword.control", "keyword", "storage"],
  ["keyword.declaration", "storage.type", "storage"],
  ["keyword.import", "keyword.control.import"],
  ["operator", "keyword.operator"],
  ["function", "entity.name.function", "support.function"],
  ["type", "entity.name.type", "entity.name.class", "support.type"],
  ["variable", "variable.other.readwrite", "variable"],
  ["variable.parameter", "variable.parameter"],
  ["variable.special", "variable.language"],
  ["property", "variable.other.property", "support.type.property-name"],
  ["punctuation", "punctuation"],
  ["tag", "entity.name.tag"],
  ["attribute", "entity.other.attribute-name"],
  ["namespace", "entity.name.namespace"],
  ["title", "markup.heading"],
  ["emphasis", "markup.italic"],
  ["emphasis.strong", "markup.bold"],
  ["link_uri", "markup.underline.link"],
  ["text.literal", "markup.inline.raw"],
  ["diff.plus", "markup.inserted"],
  ["diff.minus", "markup.deleted"],
];
