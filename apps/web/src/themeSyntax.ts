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
