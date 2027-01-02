import {
  type ConnectionTarget,
  connectionAddressLabel,
  connectionRouteKind,
  routeForTarget,
  routeHttpBaseUrl,
  connectionRouteLabelText,
  connectionRoutes,
} from "@supaterm/client-runtime/connection";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import type { DesktopSshEnvironmentTarget } from "@supaterm/contracts/ipc";
import * as Option from "effect/Option";
import { relayName } from "@supaterm/shared/relay/name";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { EnvironmentPresentation } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { AppWindowIcon } from "@supaterm/icons";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { msg, useMessages, mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

export function formatDesktopSshTarget(target: DesktopSshEnvironmentTarget): string {
  const host =
    target.port && target.hostname.includes(":") ? `[${target.hostname}]` : target.hostname;
  const authority = target.username ? `${target.username}@${host}` : host;
  return target.port ? `${authority}:${target.port}` : authority;
}

export function thisMachineLabel(
  environment: EnvironmentPresentation,
  resolve: MessageResolver = mSource,
): string | null {
  return environment.entry.target._tag === "PrimaryConnectionTarget"
    ? resolve(msg("This machine"))
    : null;
}

/** The saved address of a machine whose name another listed machine shares. */
export function distinguishingAddress(
  environment: EnvironmentPresentation,
  environments: ReadonlyArray<EnvironmentPresentation>,
  resolve: MessageResolver = mSource,
): string | undefined {
  return thisMachineLabel(environment, resolve) === null &&
    environments.some((other) => other !== environment && other.label === environment.label)
    ? (relayName(environment.displayUrl ?? "") ??
        environmentTransportLabel(environment, null, resolve))
    : undefined;
}

/**
 * How this client reaches a machine, printed first in connection rows so SSH,
 * WSL, and plain remote links are told apart without a legend.
 */
export function environmentTransportLabel(
  environment: EnvironmentPresentation,
  activeTarget: ConnectionTarget | null = null,
  resolve: MessageResolver = mSource,
): string {
  const thisMachine = thisMachineLabel(environment, resolve);
  if (thisMachine !== null) return thisMachine;
  const { entry } = environment;
  const routes = connectionRoutes(entry);
  if (activeTarget !== null) {
    const active = routeForTarget(routes, activeTarget);
    if (active && connectionRouteKind(active) === "relay")
      return connectionRouteLabelText(active, resolve);
    if (active !== undefined && routes.length > 1) {
      const address = routeHttpBaseUrl(active);
      return address === null
        ? resolve(msg`via ${{ route: connectionRouteLabelText(active, resolve) }}`)
        : connectionAddressLabel(address);
    }
  }
  if (isDesktopLocalConnectionTarget(entry.target)) return "WSL";
  if (
    entry.target._tag === "SshConnectionTarget" &&
    Option.isSome(entry.profile) &&
    entry.profile.value._tag === "SshConnectionProfile"
  ) {
    return `SSH ${formatDesktopSshTarget(entry.profile.value.target)}`;
  }
  return environment.displayUrl === null
    ? resolve(msg("Remote link"))
    : connectionAddressLabel(environment.displayUrl);
}

export function EnvironmentTransportLabel({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  const messages = useMessages();
  const prepared = usePreparedConnection(environment.environmentId);
  return environmentTransportLabel(
    environment,
    environment.connection.phase === "connected" && prepared._tag === "Some"
      ? prepared.value.target
      : null,
    messages,
  );
}

export function EnvironmentRow({
  kind,
  label,
  status,
  subtitle,
  below,
  detail,
  dimmed = false,
  stackOnNarrow = false,
  className,
  children,
}: {
  readonly kind: EnvironmentMachineKind | "app";
  readonly label: string;
  /** Beside the name; plain text renders as a muted note. */
  readonly status?: ReactNode;
  readonly subtitle?: ReactNode;
  readonly below?: ReactNode;
  /** Optional full-width detail content rendered below the row. */
  readonly detail?: ReactNode;
  readonly dimmed?: boolean;
  readonly stackOnNarrow?: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const iconClassName = cn("size-4 text-muted-foreground", dimmed && "opacity-60");
  return (
    <div
      className={cn(
        "group/env-row grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2.5 sm:px-4",
        stackOnNarrow && "@container/env-row",
        className,
      )}
    >
      {kind === "app" ? (
        <AppWindowIcon aria-hidden className={iconClassName} />
      ) : (
        <EnvironmentMachineIcon aria-hidden kind={kind} className={iconClassName} />
      )}
      <div className={cn("min-w-0 @max-xl/env-row:col-span-2", dimmed && "opacity-60")}>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <p
            dir="auto"
            className="min-w-0 truncate text-sm font-medium text-foreground @max-xl/env-row:whitespace-normal @max-xl/env-row:wrap-anywhere"
          >
            {label}
          </p>
          {typeof status === "string" ? (
            <span className="text-xs text-muted-foreground">{status}</span>
          ) : (
            status
          )}
        </div>
        {subtitle === undefined ? null : (
          <div className="min-w-0 truncate text-xs text-muted-foreground">{subtitle}</div>
        )}
        {below}
      </div>
      <div className="flex shrink-0 items-center gap-1 @max-xl/env-row:col-span-full @max-xl/env-row:mt-1 @max-xl/env-row:justify-end">
        {children}
      </div>
      {detail ? <div className="col-span-3 min-w-0">{detail}</div> : null}
    </div>
  );
}
