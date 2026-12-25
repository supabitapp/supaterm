import { createElement, type SVGProps } from "react";
import { iconPaths, type IconNode, type IconPath } from "./iconNode.ts";

export interface IconProps extends Omit<
  SVGProps<SVGSVGElement>,
  "strokeWidth" | "strokeLinecap" | "strokeLinejoin"
> {
  readonly size?: number | string | undefined;
}

function iconDefaults(props: IconProps): IconProps {
  const labelled =
    props["aria-label"] !== undefined ||
    props["aria-labelledby"] !== undefined ||
    props.role !== undefined;
  return { size: 24, "aria-hidden": labelled ? undefined : true, ...props };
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
    ...iconPaths(node).map((path) => createElement<IconPath>("path", path)),
    children,
  );
}
