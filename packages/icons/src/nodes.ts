import { iconPaths, type IconNode } from "./iconNode.ts";

export { iconPaths, type IconNode, type IconPath } from "./iconNode.ts";
export * from "./generated/nodes.ts";

export const ICON_SVG_ROOT_ATTRIBUTES = 'fill="currentColor" stroke="none"';

export function iconPathAttributes(node: IconNode): ReadonlyArray<Record<string, string>> {
  return iconPaths(node).map((path) =>
    Object.fromEntries(
      Object.entries(path).map(([name, value]) => [
        name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
        value,
      ]),
    ),
  );
}

export function iconSvgElements(node: IconNode): string {
  return iconPathAttributes(node)
    .map(
      (attributes) =>
        `<path ${Object.entries(attributes)
          .map(([name, value]) => `${name}="${value.replaceAll('"', "&quot;")}"`)
          .join(" ")}/>`,
    )
    .join("");
}
