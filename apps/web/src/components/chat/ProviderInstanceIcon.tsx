import { type CSSProperties, memo, useId } from "react";

import {
  normalizeProviderAccentColor,
  providerAccentForegroundColor,
  providerInstanceInitials,
} from "@supaterm/client-runtime/state/provider-instance-display";

import { ProviderDriverKind } from "@supaterm/contracts";
import { AntigravityIcon, ClaudeAI, Icon, OpenAI } from "../Icons";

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

const BADGE_CLASS_NAME =
  "pointer-events-none absolute z-10 flex items-center justify-center rounded-full border px-0.5 font-semibold leading-none shadow-sm";

export const ProviderInstanceIcon = memo(function ProviderInstanceIcon(props: {
  driverKind: ProviderDriverKind;
  displayName: string;
  accentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  showBadge?: boolean;
  badgeContent?: "initials" | "none";
  size?: "default" | "compact";
  className?: string;
  iconClassName?: string;
  badgeClassName?: string;
  indicatorBackground?: string;
  monochrome?: boolean;
  handoffCount?: number;
}) {
  const tintFilterId = useId();
  const Icon = PROVIDER_ICON_BY_PROVIDER.get(props.driverKind) ?? null;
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
  const isAcpRegistry = props.driverKind === "acpRegistry";
  const acpRegistryIconUrl = resolveProviderInstanceAcpRegistryIconUrl({
    driverKind: props.driverKind,
    agentId: props.acpRegistryAgentId,
    iconUrl: props.acpRegistryIconUrl,
  });

  return (
    <span
      className={cn(
        "relative isolate z-30 inline-flex shrink-0 items-center justify-center overflow-visible",
        props.className,
      )}
      style={accentStyle}
      data-provider-accent-color={accentColor}
    >
      {isAcpRegistry ? (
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
      ) : Icon ? (
        <>
          {props.monochrome ? <CurrentColorFilter id={tintFilterId} /> : null}
          <Icon
            className={cn("size-5 shrink-0", iconClassName)}
            style={props.monochrome ? { filter: `url(#${tintFilterId})` } : undefined}
            aria-hidden
          />
        </>
      ) : (
        <span
          className={cn(
            "inline-flex items-center justify-center text-3xs font-semibold leading-none",
            iconClassName,
          )}
        >
          {providerInstanceInitials(props.displayName)}
        </span>
      )}
      {props.handoffCount ? (
        <span
          className={cn(
            BADGE_CLASS_NAME,
            "pointer-events-auto -top-1 -right-1.25 h-2.5 min-w-2.5 bg-card text-5xs text-muted-foreground tabular-nums",
          )}
          style={{ borderColor: indicatorBackground }}
          aria-hidden
        >
          +{props.handoffCount}
        </span>
      ) : null}
      {props.showBadge ? (
        <span
          className={cn(
            BADGE_CLASS_NAME,
            "right-0 bottom-0 h-3.5 min-w-3.5 text-4xs",
            accentColor
              ? "bg-(--provider-accent) text-(--provider-accent-foreground)"
              : "bg-card text-muted-foreground",
            props.size === "compact" &&
              "right-[-0.1875rem] bottom-[-0.1875rem] h-3 min-w-3 px-0.5 text-5xs",
            props.badgeClassName,
          )}
          style={{ borderColor: indicatorBackground }}
          aria-hidden
        >
          {badgeContent === "initials" ? providerInstanceInitials(props.displayName) : null}
        </span>
      ) : null}
    </span>
  );
});
