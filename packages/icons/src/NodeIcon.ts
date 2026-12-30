import { createElement } from "react";
import type { IconProps } from "./iconDefaults.ts";
import type { IconNode } from "./iconNode.ts";
import { iconDefaults } from "./iconDefaults.ts";

export function createNodeIcon(node: IconNode, filled?: IconNode, panel?: IconNode) {
  return function AppIcon(props: IconProps) {
    return createElement(NodeIcon, {
      ...props,
      node: props.weight === "fill" ? (filled ?? node) : node,
      panel,
    });
  };
}

export function NodeIcon({
  node,
  panel,
  ...input
}: IconProps & { readonly node: IconNode; panel?: IconNode | undefined }) {
  const { size, weight, children, ...props } = iconDefaults(input);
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
    weight === "duotone" && panel ? createElement("path", { d: panel, opacity: 0.2 }) : null,
    createElement("path", {
      d: node,
      fillRule: "evenodd",
      ...(weight === "bold" && {
        stroke: "currentColor",
        strokeWidth: 0.65,
        strokeLinejoin: "round",
      }),
    }),
    children,
  );
}
