import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { connectionStatusTitle } from "@supaterm/client-runtime/connection";
import { isThreadWorking } from "@supaterm/client-runtime/state/thread-inbox";
import {
  type EnvironmentId,
  type HostPressure,
  type HostPressureLevel,
  resolveEnvironmentMachineKind,
} from "@supaterm/contracts";
import { ActivityIcon } from "@supaterm/icons";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import { useContext } from "react";

import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { formatBytes } from "../../lib/formatBytes";
import { loadPercent, processorPressureLevel } from "../../lib/hostLoad";
import { cn } from "../../lib/utils";
import { useQuietSidebarThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentHostPressureAtom } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { HOME_WIDGET_ROW_CLASS, HomeWidgetEmpty, HomeWidgetList } from "./HomeWidgetCard";

// A glance at load, not a monitor: six times slower than the machine load panel of an open thread.
const HOST_REFRESH_INTERVAL_MS = 30_000;

const TONE_CLASS = {
  none: "text-foreground",
  elevated: "text-warning-foreground",
  severe: "text-error-foreground",
} satisfies Record<HostPressureLevel, string>;

const hostResources = (environmentId: EnvironmentId) =>
  serverEnvironment.hostResources({ environmentId, input: {} });

function Reading({
  label,
  value,
  level,
  className,
}: {
  readonly label: string;
  readonly value: string;
  readonly level: HostPressureLevel | undefined;
  readonly className?: string;
}) {
  return (
    <span className={cn("shrink-0 text-xs text-muted-foreground tabular-nums", className)}>
      {label} <span className={cn("font-medium", TONE_CLASS[level ?? "none"])}>{value}</span>
    </span>
  );
}

function HostLoad({
  environmentId,
  pressure,
}: {
  readonly environmentId: EnvironmentId;
  readonly pressure: HostPressure | undefined;
}) {
  const gt = useGT();
  const { data: sample, error } = useEnvironmentQuery(hostResources(environmentId));
  if (sample === null) {
    return error === null ? null : (
      <span className="shrink-0 text-xs text-muted-foreground">{gt`Load unavailable`}</span>
    );
  }
  const diskFree = sample.diskFreeBytes ?? null;
  return (
    <>
      {sample.cpuUtilization === null ? null : (
        <Reading
          label={gt({ context: "machine load row label" })`CPU`}
          value={`${loadPercent(sample.cpuUtilization)}%`}
          level={pressure && processorPressureLevel(pressure)}
        />
      )}
      {sample.totalMemoryBytes > 0 ? (
        <Reading
          label={gt({ context: "machine load row label" })`Memory`}
          value={`${loadPercent(1 - sample.availableMemoryBytes / sample.totalMemoryBytes)}%`}
          level={pressure?.memory}
          className="hidden @sm/home-widget:inline"
        />
      ) : null}
      {diskFree === null ? null : (
        <Reading
          label={gt({ context: "machine load row label" })`Disk`}
          value={gt`${{ free: formatBytes(diskFree) }} free`}
          level={pressure?.disk}
          className="hidden @lg/home-widget:inline"
        />
      )}
    </>
  );
}

export function EnvironmentsWidget() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const { environments } = useEnvironments();
  const pressures = useAtomValue(environmentHostPressureAtom);
  // Every thread whose agent is running loads its host, snoozed and delegated ones included.
  const agentsAtWork = new Map<EnvironmentId, number>();
  for (const thread of useQuietSidebarThreadShells()) {
    if (!isThreadWorking(thread)) continue;
    agentsAtWork.set(thread.environmentId, (agentsAtWork.get(thread.environmentId) ?? 0) + 1);
  }
  const connected = environments.flatMap((environment) =>
    environment.connection.phase === "connected" ? [environment.environmentId] : [],
  );
  useLiveRefresh(
    () => {
      for (const environmentId of connected) registry.refresh(hostResources(environmentId));
    },
    { key: "home-environments", intervalMs: HOST_REFRESH_INTERVAL_MS },
  );

  if (environments.length === 0) {
    return <HomeWidgetEmpty title={gt`No environments yet`} />;
  }
  return (
    <HomeWidgetList count={environments.length}>
      {environments.map((environment) => {
        const { environmentId } = environment;
        const isConnected = connected.includes(environmentId);
        const agents = agentsAtWork.get(environmentId) ?? 0;
        return (
          <li key={environmentId}>
            <Link to="/settings/connections" className={HOME_WIDGET_ROW_CLASS}>
              <EnvironmentMachineIcon
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {environment.label}
              </span>
              {agents > 0 ? (
                <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
                  <ActivityIcon aria-hidden className="size-3 text-muted-foreground" />
                  <span aria-hidden>{agents}</span>
                  <span className="sr-only">
                    {gt`${plural(
                      { count: agents },
                      {
                        one: part`${{ count: agents }} agent at work`,
                        other: part`${{ count: agents }} agents at work`,
                      },
                    )}`}
                  </span>
                </span>
              ) : null}
              {isConnected ? (
                <HostLoad environmentId={environmentId} pressure={pressures.get(environmentId)} />
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {connectionStatusTitle(environment.connection, m)}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </HomeWidgetList>
  );
}
