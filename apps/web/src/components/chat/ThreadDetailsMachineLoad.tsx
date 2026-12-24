import { useAtomValue } from "@effect/atom-react";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "@supaterm/client-runtime/host-storage";
import {
  type EnvironmentId,
  type HostPressureLevel,
  type HostResourcesSnapshot,
} from "@supaterm/contracts";
import { Atom } from "effect/reactivity";
import { useGT, plural, part } from "gt-react";
import { CpuIcon, HardDriveIcon, type IconComponent, MemoryStickIcon } from "@supaterm/icons";
import { use, useState, useSyncExternalStore } from "react";

import { formatBytes, formatBytesRatio } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { BackgroundThreadContext } from "./backgroundThread";
import {
  appendHostLoadSample,
  BRAILLE_GRAPH_SIZE,
  brailleGraphPaths,
  type HostLoadHistory,
  type HostLoadMetric,
  hostLoadSampleOf,
} from "./ThreadDetailsMachineLoad.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_TEXT_CLASS,
} from "./threadDetailsPanelStyles";
import type { ReactNode } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "../../lib/utils";

interface MachineLoad {
  readonly snapshot: HostResourcesSnapshot;
  readonly storage: HostStorageSummary | null;
  readonly history: HostLoadHistory;
}

const IDLE_MACHINE_LOAD_ATOM = Atom.make<MachineLoad | null>(null).pipe(
  Atom.withLabel("thread-details:machine-load:idle"),
);

const machineLoadHistoryAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make<HostLoadHistory>([]).pipe(
    Atom.keepAlive,
    Atom.withLabel(`thread-details:machine-load:history:${environmentId}`),
  ),
);

const liveMachineLoadAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): MachineLoad | null => {
    const result = get(serverEnvironment.liveHostResources({ environmentId, input: {} }));
    if (result._tag !== "Success") return null;
    const snapshot = result.value;
    const storage = summarizeHostStorage(snapshot);
    const historyAtom = machineLoadHistoryAtom(environmentId);
    const history = appendHostLoadSample(
      get.once(historyAtom),
      hostLoadSampleOf(snapshot, storage),
    );
    get.set(historyAtom, history);
    return { snapshot, storage, history };
  }).pipe(Atom.withLabel(`thread-details:machine-load:live:${environmentId}`)),
);

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

const readServerDocumentVisible = () => true;

const toneClassOf = (level: HostPressureLevel | undefined) =>
  level === "severe"
    ? "text-error-foreground"
    : level === "elevated"
      ? "text-warning-foreground"
      : null;

type ToneClass = ReturnType<typeof toneClassOf>;

function formatUsedOfTotal(usedBytes: number, totalBytes: number): string {
  const total = formatBytes(totalBytes);
  const unit = total.slice(total.lastIndexOf(" "));
  return `${formatBytesRatio(usedBytes, totalBytes).replace("/", " / ")}${unit}`;
}

function DiskTooltip({
  storage,
  diskPressure,
  pressureFreeBytes,
}: {
  readonly storage: HostStorageSummary;
  readonly diskPressure: HostPressureLevel | undefined;
  readonly pressureFreeBytes: number | null | undefined;
}) {
  const gt = useGT();
  const primaryFree = formatBytes(storage.primary.freeBytes);
  const primaryTotal = formatBytes(storage.primary.totalBytes);
  const diskCount = storage.disks.length;
  const hasWarning = diskPressure === "severe" || diskPressure === "elevated";
  const warningFreeBytes =
    storage.primarySource === "supaterm"
      ? pressureFreeBytes != null
        ? Math.min(storage.primary.freeBytes, pressureFreeBytes)
        : storage.primary.freeBytes
      : (pressureFreeBytes ?? null);
  const warningFree = warningFreeBytes === null ? null : formatBytes(warningFreeBytes);
  const singleDiskMatchesGauge =
    diskCount === 1 &&
    (storage.primarySource === "disks" ||
      (storage.disks[0]!.totalBytes === storage.primary.totalBytes &&
        storage.disks[0]!.freeBytes === storage.primary.freeBytes));
  const showDiskBreakdown = diskCount > 1 || (diskCount === 1 && !singleDiskMatchesGauge);

  let summaryHeadline: string;
  let summaryDetail: string;
  if (diskCount > 1 && storage.combined !== null) {
    const totalUsed = formatBytes(storage.combined.usedBytes);
    const totalCapacity = formatBytes(storage.combined.totalBytes);
    const totalFree = formatBytes(storage.combined.freeBytes);
    summaryHeadline = gt`${{ free: totalFree }} free across ${plural(
      { count: diskCount },
      {
        one: part`${{ count: diskCount }} disk`,
        other: part`${{ count: diskCount }} disks`,
      },
    )}`;
    summaryDetail = gt`${{ used: totalUsed }} / ${{ total: totalCapacity }} used (${{ percent: storage.combined.usedPercent }}%)`;
  } else if (singleDiskMatchesGauge) {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used · 1 disk · ${{ name: storage.disks[0]!.displayName }}`;
  } else {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used`;
  }

  return (
    <>
      {diskPressure === "severe" ? (
        <>
          <span className="text-error-foreground">
            {warningFree !== null
              ? gt`Almost out of disk space · ${{ free: warningFree }} free`
              : gt`Almost out of disk space`}
          </span>
          <span className="text-muted-foreground">
            {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
          </span>
        </>
      ) : diskPressure === "elevated" ? (
        <span className="text-warning-foreground">
          {warningFree !== null
            ? gt`Running low on disk space · ${{ free: warningFree }} free`
            : gt`Running low on disk space`}
        </span>
      ) : null}
      <div
        className={
          hasWarning
            ? "mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5"
            : "flex flex-col gap-0.5"
        }
      >
        <span className="text-foreground">{summaryHeadline}</span>
        <span className="text-muted-foreground">{summaryDetail}</span>
      </div>
      {showDiskBreakdown ? (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          {storage.disks.map((disk) => (
            <div key={disk.mount} className="col-span-3 grid grid-cols-subgrid items-baseline">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span
                  dir={disk.displayName === disk.mount ? "ltr" : "auto"}
                  className="truncate text-foreground"
                >
                  {disk.displayName}
                </span>
                {disk.isSupatermStorage ? (
                  <span className="shrink-0 text-3xs text-muted-foreground">Supaterm</span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-end text-foreground/80">
                {`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              </span>
              <span className="whitespace-nowrap text-end text-muted-foreground">
                {`${disk.usedPercent}%`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(BackgroundThreadContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    readDocumentVisible,
    readServerDocumentVisible,
  );
  const pollingActive = !hiddenThread && documentVisible;
  const sample = useAtomValue(
    pollingActive ? liveMachineLoadAtom(environmentId) : IDLE_MACHINE_LOAD_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  const [staleSnapshot, setStaleSnapshot] = useState<HostResourcesSnapshot | null>(null);
  if (!connected && sample !== null && sample.snapshot !== staleSnapshot) {
    setStaleSnapshot(sample.snapshot);
  }
  if (!connected || sample === null || sample.snapshot === staleSnapshot) return null;
  const { snapshot, storage, history } = sample;
  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const availableMemory = formatBytes(snapshot.availableMemoryBytes);
  const cpuToneClass = toneClassOf(pressure?.cpu);
  const ioToneClass = toneClassOf(pressure?.io);
  const memoryToneClass = toneClassOf(pressure?.memory);
  const cpus = gt`${plural({ count: snapshot.cpuCount }, { one: part`${{ count: snapshot.cpuCount }} CPU`, other: part`${{ count: snapshot.cpuCount }} CPUs` })}`;
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_auto_minmax(2rem,1fr)_auto] gap-x-2">
        <UsageRow
          icon={CpuIcon}
          label={gt({ context: "machine load row label" })`CPU`}
          history={snapshot.cpuUtilization === null ? null : historyOf(history, "cpu")}
          toneClass={cpuToneClass}
          value={
            snapshot.cpuUtilization === null
              ? gt`Unavailable`
              : `${percentOf(snapshot.cpuUtilization)}%`
          }
          tooltip={
            <span className={cpuToneClass ?? "text-foreground"}>
              {cpuToneClass === null ? cpus : gt`Some tasks are waiting for a free CPU.`}
            </span>
          }
        />
        <UsageRow
          icon={MemoryStickIcon}
          label={gt({ context: "machine load row label" })`Memory`}
          history={snapshot.totalMemoryBytes > 0 ? historyOf(history, "memory") : null}
          toneClass={memoryToneClass}
          value={formatUsedOfTotal(usedMemory, snapshot.totalMemoryBytes)}
          ariaValue={gt`${{ used: formatBytes(usedMemory) }} of ${{ total: formatBytes(snapshot.totalMemoryBytes) }} used, ${{ available: availableMemory }} available`}
          tooltip={
            <span className={memoryToneClass ?? "text-foreground"}>
              {memoryToneClass === null
                ? gt`${{ available: availableMemory }} available`
                : gt`Low on memory · ${{ available: availableMemory }} available`}
            </span>
          }
        />
        {storage !== null ? (
          <UsageRow
            icon={HardDriveIcon}
            label={gt({ context: "machine load row label" })`Disk`}
            history={historyOf(history, "disk")}
            toneClass={toneClassOf(pressure?.disk)}
            value={formatUsedOfTotal(storage.primary.usedBytes, storage.primary.totalBytes)}
            ariaValue={gt`${{ used: formatBytes(storage.primary.usedBytes) }} of ${{ total: formatBytes(storage.primary.totalBytes) }} used, ${{ free: formatBytes(storage.primary.freeBytes) }} free`}
            tooltip={
              <DiskTooltip
                storage={storage}
                diskPressure={pressure?.disk}
                pressureFreeBytes={pressure?.diskFreeBytes}
              />
            }
          />
        ) : null}
        {ioToneClass !== null ? (
          <UsageRow
            icon={HardDriveIcon}
            label={gt({ context: "machine load row label" })`Disk I/O`}
            history={null}
            toneClass={ioToneClass}
            value={
              pressure?.io === "severe"
                ? gt({ context: "disk I/O wait time" })`High wait time`
                : gt({ context: "disk I/O wait time" })`Elevated wait time`
            }
            tooltip={gt`Some tasks are waiting for disk reads or writes.`}
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

const historyOf = (history: HostLoadHistory, metric: HostLoadMetric) =>
  history.map((sample) => sample?.[metric] ?? null);

function BrailleGraph({
  values,
  toneClass,
}: {
  readonly values: ReadonlyArray<number | null>;
  readonly toneClass: ToneClass;
}) {
  const { width, height } = BRAILLE_GRAPH_SIZE;
  const { filled, empty } = brailleGraphPaths(values);
  return (
    <span aria-hidden className="flex min-w-0 justify-end overflow-hidden mask-l-from-80%">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="shrink-0 fill-current"
      >
        <path d={empty} className="text-muted-foreground opacity-20" />
        <path d={filled} className={toneClass ?? "text-muted-foreground"} />
      </svg>
    </span>
  );
}

function UsageRow({
  icon: Icon,
  label,
  history,
  toneClass,
  value,
  ariaValue = value,
  tooltip,
}: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly history: ReadonlyArray<number | null> | null;
  readonly toneClass: ToneClass;
  readonly value: string;
  readonly ariaValue?: string;
  readonly tooltip: ReactNode;
}) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            tabIndex={0}
            aria-label={gt`${{ label }}: ${{ value: ariaValue }}`}
            className={cn(
              THREAD_DETAILS_PANEL_GRID_ROW_CLASS,
              THREAD_DETAILS_PANEL_TEXT_CLASS,
              "rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            )}
          />
        }
      >
        <Icon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className="truncate">{label}</span>
        {history !== null ? <BrailleGraph values={history} toneClass={toneClass} /> : null}
        <span
          className={cn(
            "text-end font-normal whitespace-nowrap tabular-nums",
            history === null && "col-span-2",
            toneClass ?? "text-muted-foreground",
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
