import { type CSSProperties, memo, useId } from "react";

import {
  normalizeProviderAccentColor,
  providerAccentForegroundColor,
  providerInstanceInitials,
  providerInstanceTabMetrics,
} from "@supaterm/client-runtime/state/provider-instance-display";

import { ProviderDriverKind, type ProviderInstanceId } from "@supaterm/contracts";
import { AntigravityIcon, ClaudeAI, Icon, OpenAI } from "../Icons";

import { DEV_REPLAY_INSTANCE_ID } from "~/providerInstances";
import { SupatermIcon } from "../SupatermIcon";
import { cn } from "~/lib/utils";
import { CurrentColorFilter } from "../CurrentColorFilter";
import { providerClients } from "../settings/providerDriverMeta";
import { ProviderPackageIcon } from "./ProviderPackageIcon";
import {
  AcpRegistryAgentIcon,
  officialAcpRegistryIconUrlForAgentId,
  resolveOfficialAcpRegistryIconUrl,
} from "../settings/AcpRegistryIcon";

const PROVIDER_ICON_BY_PROVIDER = new Map<ProviderDriverKind, Icon>([
  [ProviderDriverKind.make("codex"), OpenAI],
  [ProviderDriverKind.make("claudeAgent"), ClaudeAI],
  [ProviderDriverKind.make("antigravity"), AntigravityIcon],
]);

const PROVIDER_TEXT_COLOR_BY_PROVIDER = new Map<ProviderDriverKind, string>([
  [ProviderDriverKind.make("codex"), "text-black dark:text-white"],
  [ProviderDriverKind.make("claudeAgent"), "text-[#d97757]"],
  [ProviderDriverKind.make("antigravity"), "text-[#5b87bf]"],
]);

export function providerTextColor(driverKind: ProviderDriverKind): {
  readonly className?: string;
  readonly style?: CSSProperties;
} {
  const icon = providerClients.get(driverKind)?.icon;
  if (icon) {
    return {
      className: "text-(--icon-light) dark:text-(--icon-dark)",
      style: { "--icon-light": icon.fill.light, "--icon-dark": icon.fill.dark } as CSSProperties,
    };
  }
  const className = PROVIDER_TEXT_COLOR_BY_PROVIDER.get(driverKind);
  return className ? { className } : {};
}

function resolveProviderInstanceAcpRegistryIconUrl(input: {
  readonly driverKind: ProviderDriverKind;
  readonly agentId?: string | undefined;
  readonly iconUrl?: string | undefined;
}): string | null {
  if (input.driverKind !== "acpRegistry") return null;
  return (
    resolveOfficialAcpRegistryIconUrl(input.iconUrl ?? null) ??
    officialAcpRegistryIconUrlForAgentId(input.agentId?.trim() || null)
  );
}

export const ProviderInstanceIcon = memo(function ProviderInstanceIcon(props: {
  instanceId?: ProviderInstanceId | undefined;
  driverKind: ProviderDriverKind;
  displayName: string;
  accentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  showBadge?: boolean;
  badgeText?: string | undefined;
  badgeContent?: "initials" | "none";
  /**
   * "overlap" sets the tab on the logo's corner and keeps the logo's slot; "corner" hangs it
   * outside, for round avatar slots; "inline" puts it beside the logo and takes its own room.
   * Compact logos default to "inline": a 12px tab on a 14-16px logo would cover most of it.
   */
  badgePlacement?: "overlap" | "corner" | "inline";
  size?: "default" | "compact";
  className?: string;
  iconClassName?: string;
  badgeClassName?: string;
  indicatorBackground?: string;
  monochrome?: boolean;
  handoffCount?: number;
}) {
  const tintFilterId = useId();
  const isAcpRegistry = props.driverKind === "acpRegistry";
  const Icon =
    isAcpRegistry && props.instanceId === DEV_REPLAY_INSTANCE_ID
      ? SupatermIcon
      : PROVIDER_ICON_BY_PROVIDER.get(props.driverKind);
  const packageIcon = providerClients.get(props.driverKind)?.icon;
  const indicatorBackground = props.indicatorBackground ?? "var(--card)";
  const accentColor = normalizeProviderAccentColor(props.accentColor);
  const accentStyle = accentColor
    ? ({
        "--provider-accent": accentColor,
        "--provider-accent-foreground": providerAccentForegroundColor(accentColor),
      } as CSSProperties)
    : undefined;
  const badgeContent = props.badgeContent ?? "initials";
  const iconClassName = cn(props.size === "compact" && "size-3.5", props.iconClassName);
  const acpRegistryIconUrl = resolveProviderInstanceAcpRegistryIconUrl({
    driverKind: props.driverKind,
    agentId: props.acpRegistryAgentId,
    iconUrl: props.acpRegistryIconUrl,
  });

  const compact = props.size === "compact";
  const tab = providerInstanceTabMetrics(compact ? 14 : 20);
  const rem = (px: number) => `${px / 16}rem`;
  const placement = props.badgePlacement ?? (compact ? "inline" : "overlap");
  const corner = placement === "corner";
  const inline = placement === "inline";
  const initialsTab =
    props.showBadge && badgeContent === "initials" ? (
      <span
        className={cn(
          "pointer-events-none z-30 flex shrink-0 items-center justify-center font-bold leading-none tracking-wide whitespace-nowrap",
          inline ? "relative self-end" : "absolute",
          accentColor
            ? "bg-(--provider-accent) text-(--provider-accent-foreground)"
            : "text-foreground",
        )}
        style={{
          height: rem(tab.height),
          ...(corner
            ? { width: rem(tab.cornerWidth) }
            : { padding: `0 ${rem(compact ? 2.5 : tab.paddingHorizontal)}` }),
          borderRadius: rem(tab.borderRadius),
          fontSize: rem(tab.fontSize),
          boxShadow: `0 0 0 ${rem(tab.ring)} ${indicatorBackground}`,
          ...(accentColor
            ? {}
            : {
                background:
                  "light-dark(color-mix(in srgb, var(--foreground) 10%, var(--background)), color-mix(in srgb, var(--foreground) 24%, var(--background)))",
              }),
          ...(inline
            ? { marginLeft: rem(-tab.overlap), marginBottom: rem(-tab.drop) }
            : corner
              ? { left: `calc(100% - ${rem(tab.overlap)})`, bottom: rem(-tab.drop) }
              : { right: rem(-2), bottom: rem(-4) }),
        }}
        aria-hidden
      >
        {props.badgeText ?? providerInstanceInitials(props.displayName)}
      </span>
    ) : null;

  return (
    <span
      className={cn(
        "relative isolate z-30 inline-flex shrink-0 items-center justify-center overflow-visible",
        props.className,
      )}
      style={accentStyle}
      data-provider-accent-color={accentColor}
    >
      {Icon ? (
        <>
          {props.monochrome ? <CurrentColorFilter id={tintFilterId} /> : null}
          <Icon
            className={cn("size-5 shrink-0", iconClassName)}
            style={props.monochrome ? { filter: `url(#${tintFilterId})` } : undefined}
            aria-hidden
          />
        </>
      ) : isAcpRegistry ? (
        <AcpRegistryAgentIcon
          className={cn(
            "size-5 rounded-none bg-transparent",
            props.monochrome && "text-current",
            iconClassName,
          )}
          fallbackClassName={cn("size-full", props.monochrome && "fill-current dark:fill-current")}
          icon={acpRegistryIconUrl}
        />
      ) : packageIcon ? (
        <ProviderPackageIcon
          icon={packageIcon}
          monochrome={props.monochrome}
          className={cn("size-5 shrink-0", iconClassName)}
          aria-hidden
        />
      ) : (
        <span
          className={cn(
            "inline-flex items-center justify-center text-3xs font-semibold leading-none",
            iconClassName,
          )}
        >
          {props.badgeText ?? providerInstanceInitials(props.displayName)}
        </span>
      )}
      {props.handoffCount ? (
        <span
          className="pointer-events-auto absolute -top-1 -right-1.25 z-40 flex h-2.5 min-w-2.5 items-center justify-center rounded-full border bg-card px-0.5 text-5xs font-semibold leading-none text-muted-foreground tabular-nums shadow-sm"
          style={{ borderColor: indicatorBackground }}
          aria-hidden
        >
          +{props.handoffCount}
        </span>
      ) : null}
      {initialsTab}
      {props.showBadge && badgeContent === "none" ? (
        <span
          className={cn(
            "pointer-events-none absolute right-0 bottom-0 z-10 flex h-3.5 min-w-3.5 rounded-full border shadow-sm",
            accentColor ? "bg-(--provider-accent)" : "bg-card",
            props.size === "compact" && "right-[-0.1875rem] bottom-[-0.1875rem] h-3 min-w-3",
            props.badgeClassName,
          )}
          style={{ borderColor: indicatorBackground }}
          aria-hidden
        />
      ) : null}
    </span>
  );
});
