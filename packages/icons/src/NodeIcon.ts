import { createElement, type SVGProps } from "react";
import { iconPaths, type IconNode } from "./iconNode.ts";
import { iconDefaults } from "./iconDefaults.ts";

export interface IconProps extends SVGProps<SVGSVGElement> {
  readonly size?: number | string | undefined;
}

export function createNodeIcon(displayName: string, node: IconNode) {
  function AppIcon(props: IconProps) {
    return createElement(NodeIcon, { ...props, node });
  }
  AppIcon.displayName = displayName;
  return AppIcon;
}

export function NodeIcon({ node, ...input }: IconProps & { readonly node: IconNode }) {
  const { size, children, ...props } = iconDefaults(input);
  return createElement(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "currentColor",
      stroke: "none",
      ...props,
    },
    ...iconPaths(node).map((path) => createElement("path", path)),
    children,
  );
}
