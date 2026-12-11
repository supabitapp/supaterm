import { useId, type CSSProperties, type SVGProps } from "react";

import type { ProviderIcon } from "@supaterm/provider-core/client";

import { cn } from "~/lib/utils";

export function ProviderPackageIcon({
  icon,
  monochrome = false,
  className,
  ...props
}: {
  readonly icon: ProviderIcon;
  readonly monochrome?: boolean | undefined;
} & SVGProps<SVGSVGElement>) {
  const gradientId = useId();
  const paths = monochrome ? icon.paths.filter((path) => !path.fill) : icon.paths;
  const showGradients = !monochrome && paths.some((path) => path.gradient);
  return (
    <svg
      {...props}
      viewBox={icon.viewBox}
      fill="none"
      data-provider-package-icon
      className={cn(
        monochrome ? "fill-current" : "fill-(--icon-light) dark:fill-(--icon-dark)",
        className,
      )}
      style={
        monochrome
          ? undefined
          : ({ "--icon-light": icon.fill.light, "--icon-dark": icon.fill.dark } as CSSProperties)
      }
    >
      {showGradients ? (
        <defs>
          {paths.map((path, index) =>
            path.gradient ? (
              <linearGradient
                key={path.d}
                id={`${gradientId}-${index}`}
                x1={path.gradient.x1}
                y1={path.gradient.y1}
                x2={path.gradient.x2}
                y2={path.gradient.y2}
                gradientUnits="userSpaceOnUse"
              >
                {path.gradient.stops.map((stop) => (
                  <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
                ))}
              </linearGradient>
            ) : null,
          )}
        </defs>
      ) : null}
      {paths.map((path, index) => (
        <path
          key={path.d}
          d={path.d}
          fillRule={path.fillRule}
          fill={showGradients && path.gradient ? `url(#${gradientId}-${index})` : undefined}
          data-icon-detail={path.fill ? true : undefined}
          className={path.fill ? "fill-(--path-light) dark:fill-(--path-dark)" : undefined}
          style={
            path.fill
              ? ({
                  "--path-light": path.fill.light,
                  "--path-dark": path.fill.dark,
                } as CSSProperties)
              : undefined
          }
        />
      ))}
    </svg>
  );
}
