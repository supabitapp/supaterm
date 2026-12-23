import { isProjectFaviconPath } from "@supaterm/shared/projectFavicon";
import type { ThemeAppearance } from "@supaterm/shared/themePalettes";

/** Words that only qualify the theme, as in `logo-on-dark` or `icon-dark-mode`. */
const THEME_FILLERS = new Set(["on", "for", "mode", "theme"]);
const SIZE_RE = /^(\d+)(?:x\d+)?$/;

interface ThemedIconName {
  readonly fileName: string;
  /** The name without its theme and size: `favicon` for `favicon-32x32-dark.png`. */
  readonly subject: string;
  readonly theme: ThemeAppearance | null;
  readonly size: number;
}

function parseIconName(fileName: string): ThemedIconName | null {
  if (!isProjectFaviconPath(fileName)) return null;
  const words = fileName
    .slice(0, fileName.lastIndexOf("."))
    .replace(/([a-z\d])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .split(/[-_.@\s]+/);
  const isDark = words.includes("dark");
  const isLight = words.includes("light");
  if (isDark && isLight) return null;
  const theme = isDark ? "dark" : isLight ? "light" : null;
  const subject = words.filter(
    (word) => word !== theme && !SIZE_RE.test(word) && !(theme && THEME_FILLERS.has(word)),
  );
  // A name without a size is the main file, and usually a vector.
  const size = words.map((word) => SIZE_RE.exec(word)?.[1]).find((digits) => digits !== undefined);
  return { fileName, subject: subject.join("-"), theme, size: size ? Number(size) : Infinity };
}

/**
 * The files among `siblings` named as the light and dark versions of `iconName`. The rest of the
 * name has to match, so `logo-dark-styled.png` is no version of `logo.png`.
 */
export function findThemedIconNames(
  iconName: string,
  siblings: ReadonlyArray<string>,
): Readonly<Partial<Record<ThemeAppearance, string>>> {
  const icon = parseIconName(iconName);
  if (!icon) return {};
  const versions = siblings
    .flatMap((sibling) => parseIconName(sibling) ?? [])
    .filter((version) => version.subject === icon.subject)
    .toSorted(
      (left, right) =>
        (left.size === right.size ? 0 : right.size - left.size) ||
        Number(right.fileName.endsWith(".svg")) - Number(left.fileName.endsWith(".svg")) ||
        left.fileName.localeCompare(right.fileName),
    );
  const named = (theme: ThemeAppearance | null) =>
    versions.find((version) => version.theme === theme)?.fileName;
  const light = named("light") ?? (icon.theme === "dark" ? named(null) : undefined);
  const dark = named("dark") ?? (icon.theme === "light" ? named(null) : undefined);
  return { ...(light ? { light } : {}), ...(dark ? { dark } : {}) };
}
