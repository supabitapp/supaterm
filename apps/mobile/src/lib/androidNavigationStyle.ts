export type AndroidNavigationStyle = "one-ui" | "material";

export function resolveAndroidNavigationStyle(
  preference: AndroidNavigationStyle | undefined,
  manufacturer: string | null,
): AndroidNavigationStyle {
  return preference ?? (manufacturer?.toLowerCase() === "samsung" ? "one-ui" : "material");
}
