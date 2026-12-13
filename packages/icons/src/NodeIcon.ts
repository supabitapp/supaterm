import { createElement, type SVGProps } from "react";
import type { IconNode } from "./iconNode.ts";

export interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number | string;
  weight?: "regular" | "bold" | "fill";
}

export function NodeIcon({
  node,
  size = 24,
  weight,
  children,
  ...props
}: IconProps & { readonly node: IconNode }) {
  const labelled =
    props["aria-label"] !== undefined ||
    props["aria-labelledby"] !== undefined ||
    props.role !== undefined;
  return createElement(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      "aria-hidden": labelled ? undefined : true,
      fill: "currentColor",
      stroke: weight === "bold" ? "currentColor" : "none",
      strokeWidth: weight === "bold" ? 0.5 : undefined,
      ...props,
    },
    createElement("path", { d: node }),
    children,
  );
}

export function createIcon(node: IconNode, filled = node) {
  return function AppIcon(props: IconProps) {
    return createElement(NodeIcon, { ...props, node: props.weight === "fill" ? filled : node });
  };
}
