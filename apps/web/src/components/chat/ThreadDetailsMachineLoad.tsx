import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type HostPressureLevel,
  worstHostPressureLevel,
} from "@supaterm/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { useServerConfigs } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import type { ReactNode } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "../../lib/utils";
type UsageTone = "error" | "warning" | null;

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

const percent = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const result = useAtomValue(serverEnvironment.liveHostResources({ environmentId, input: {} }));
  const pressure = useServerConfigs().get(environmentId)?.hostPressure;
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const diskFree = snapshot.diskFreeBytes ?? null;
  const diskTotal = snapshot.diskTotalBytes ?? null;
  const cpuTone =
    pressure === undefined
      ? null
      : toneOf(worstHostPressureLevel({ ...pressure, memory: "none", disk: "none" }));
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt("Machine load")}
      showHeading={false}
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt("CPU", { $context: "machine load row label" })}
          fill={snapshot.cpuUtilization === null ? null : percent(snapshot.cpuUtilization)}
          tone={cpuTone}
          value={
            snapshot.cpuUtilization === null
              ? gt("Unavailable")
              : `${percent(snapshot.cpuUtilization)}%`
          }
          tooltip={
            <span className="text-foreground">
              {cpuTone === null
                ? gt("{count, plural, one {{count} CPU} other {{count} CPUs}}", {
                    count: snapshot.cpuCount,
                  })
                : gt("Work waits for a free CPU or for the disk, so agents run slowly.")}
            </span>
          }
        />
        <UsageRow
          label={gt("Memory", { $context: "machine load row label" })}
          fill={
            snapshot.totalMemoryBytes > 0 ? percent(usedMemory / snapshot.totalMemoryBytes) : null
          }
          tone={toneOf(pressure?.memory)}
          value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
          tooltip={
            <span className="text-foreground">
              {pressure?.memory === undefined || pressure.memory === "none"
                ? gt("{available} available", {
                    available: formatBytes(snapshot.availableMemoryBytes),
                  })
                : gt("Agents keep waiting while the system frees up memory.")}
            </span>
          }
        />
        {diskFree !== null && diskTotal !== null && diskTotal > 0 ? (
          <UsageRow
            label={gt("Disk", { $context: "machine load row label" })}
            fill={percent((diskTotal - diskFree) / diskTotal)}
            tone={toneOf(pressure?.disk)}
            value={gt("{free} free", { free: formatBytes(diskFree) })}
            tooltip={
              <span className="text-foreground">
                {gt("Where Supaterm keeps its data and worktrees")}
              </span>
            }
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

function UsageRow({
  label,
  fill,
  tone,
  value,
  tooltip,
}: {
  readonly label: string;
  readonly fill: number | null;
  readonly tone: UsageTone;
  readonly value: string;
  readonly tooltip: ReactNode;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            tabIndex={0}
            aria-label={gt("{label}: {value}", { label, value })}
            className="col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 focus-visible:outline-ring"
          />
        }
      >
        <span className="truncate text-muted-foreground">{label}</span>
        {fill !== null ? (
          <span className="h-[3px] rounded-full bg-muted-foreground/30">
            <span
              className={cn(
                "block h-full rounded-full",
                tone === "error"
                  ? "bg-error"
                  : tone === "warning"
                    ? "bg-warning"
                    : "bg-muted-foreground",
              )}
              style={{ width: `${fill}%` }}
            />
          </span>
        ) : null}
        <span
          className={cn(
            "text-end font-medium tabular-nums",
            fill === null && "col-span-2",
            tone === "error" && "text-error-foreground",
            tone === "warning" && "text-warning-foreground",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        {tooltip}
      </TooltipPopup>
    </Tooltip>
  );
}
