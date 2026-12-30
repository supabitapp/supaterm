import type { SVGProps } from "react";
export type IconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
  weight?: "regular" | "bold" | "fill" | "duotone";
};

export function iconDefaults(props: IconProps): IconProps {
  const labelled =
    props["aria-label"] !== undefined ||
    props["aria-labelledby"] !== undefined ||
    props.role !== undefined;
  return { size: 24, "aria-hidden": labelled ? undefined : true, ...props };
}
