import type { IconProps } from "./NodeIcon.ts";

export function iconDefaults(props: IconProps): IconProps {
  const labelled =
    props["aria-label"] !== undefined ||
    props["aria-labelledby"] !== undefined ||
    props.role !== undefined;
  return { size: 24, "aria-hidden": labelled ? undefined : true, ...props };
}
