import type { HostDiskSnapshot, HostResourcesSnapshot } from "@supaterm/contracts";

export const percentOf = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

const percentUsed = (used: number, total: number) => (total > 0 ? percentOf(used / total) : 0);

const WINDOWS_DRIVE_ROOT = /^([A-Za-z]):\\?$/;

function formatHostDiskName(disk: Pick<HostDiskSnapshot, "mount" | "label">): string {
  const driveMatch = WINDOWS_DRIVE_ROOT.exec(disk.mount);
  if (driveMatch) {
    const drive = `${driveMatch[1]!.toUpperCase()}:`;
    return disk.label ? `${disk.label} (${drive})` : drive;
  }
  return disk.label ?? disk.mount;
}

interface HostDiskEntry {
  readonly mount: string;
  readonly displayName: string;
  readonly freeBytes: number;
  readonly usedBytes: number;
  readonly totalBytes: number;
  readonly usedPercent: number;
  readonly isSupatermStorage: boolean;
}

export interface HostStorageSummary {
  /** Volume shown by the card's Disk gauge: Supaterm's active volume, or local host totals if that path was unreadable. */
  readonly primary: {
    readonly freeBytes: number;
    readonly usedBytes: number;
    readonly totalBytes: number;
    readonly usedPercent: number;
  };
  readonly primarySource: "supaterm" | "disks";
  /** All mounted local disks reported by the server, sorted with Supaterm storage first. */
  readonly disks: ReadonlyArray<HostDiskEntry>;
  readonly totalAllBytes: number;
  readonly freeAllBytes: number;
  readonly usedAllBytes: number;
  readonly allUsedPercent: number;
}

export function summarizeHostStorage(
  snapshot: Pick<HostResourcesSnapshot, "diskFreeBytes" | "diskTotalBytes" | "disks">,
): HostStorageSummary | null {
  const disks: Array<HostDiskEntry> = [];
  let totalAllBytes = 0;
  let freeAllBytes = 0;
  for (const entry of snapshot.disks ?? []) {
    if (entry.totalBytes <= 0) continue;
    const freeBytes = Math.min(entry.totalBytes, Math.max(0, entry.freeBytes));
    const usedBytes = entry.totalBytes - freeBytes;
    totalAllBytes += entry.totalBytes;
    freeAllBytes += freeBytes;
    disks.push({
      mount: entry.mount,
      displayName: formatHostDiskName(entry),
      freeBytes,
      usedBytes,
      totalBytes: entry.totalBytes,
      usedPercent: percentUsed(usedBytes, entry.totalBytes),
      isSupatermStorage: entry.isSupatermStorage === true,
    });
  }
  const usedAllBytes = Math.max(0, totalAllBytes - freeAllBytes);
  const allUsedPercent = percentUsed(usedAllBytes, totalAllBytes);

  const diskFree = snapshot.diskFreeBytes ?? null;
  const diskTotal = snapshot.diskTotalBytes ?? null;
  if (diskFree !== null && diskTotal !== null && diskTotal > 0) {
    const primaryFree = Math.min(diskTotal, Math.max(0, diskFree));
    const primaryUsed = diskTotal - primaryFree;
    return {
      primary: {
        freeBytes: primaryFree,
        usedBytes: primaryUsed,
        totalBytes: diskTotal,
        usedPercent: percentUsed(primaryUsed, diskTotal),
      },
      primarySource: "supaterm",
      disks,
      totalAllBytes,
      freeAllBytes,
      usedAllBytes,
      allUsedPercent,
    };
  }

  if (disks.length > 0 && totalAllBytes > 0) {
    return {
      primary: {
        freeBytes: freeAllBytes,
        usedBytes: usedAllBytes,
        totalBytes: totalAllBytes,
        usedPercent: allUsedPercent,
      },
      primarySource: "disks",
      disks,
      totalAllBytes,
      freeAllBytes,
      usedAllBytes,
      allUsedPercent,
    };
  }

  return null;
}

export interface HostLoadSample {
  readonly sampledAt: number;
  readonly cpu: number | null;
  readonly memory: number | null;
  readonly disk: number | null;
}

export type HostLoadMetric = Exclude<keyof HostLoadSample, "sampledAt">;

/** A `null` column marks a pause in sampling, so the graph never joins samples across it. */
export type HostLoadHistory = ReadonlyArray<HostLoadSample | null>;

export const HOST_LOAD_HISTORY_COLUMNS = 32;
const HOST_LOAD_GAP_MS = 30_000;

export function hostLoadSampleOf(
  snapshot: HostResourcesSnapshot,
  storage: HostStorageSummary | null,
): HostLoadSample {
  return {
    sampledAt: snapshot.sampledAt,
    cpu: snapshot.cpuUtilization,
    memory:
      snapshot.totalMemoryBytes > 0
        ? 1 - snapshot.availableMemoryBytes / snapshot.totalMemoryBytes
        : null,
    disk: storage === null ? null : storage.primary.usedBytes / storage.primary.totalBytes,
  };
}

export function appendHostLoadSample(
  history: HostLoadHistory,
  sample: HostLoadSample,
): HostLoadHistory {
  const last = history.at(-1) ?? null;
  if (last !== null && sample.sampledAt === last.sampledAt) return history;
  if (last !== null && sample.sampledAt < last.sampledAt) return [sample];
  const paused = last !== null && sample.sampledAt - last.sampledAt > HOST_LOAD_GAP_MS;
  return [...history, ...(paused ? [null] : []), sample].slice(-HOST_LOAD_HISTORY_COLUMNS);
}

const BRAILLE_GRAPH_ROWS = 4;
const BRAILLE_DOT_PITCH = 3;
const BRAILLE_CELL_PITCH = 7;
const BRAILLE_DOT_RADIUS = 1;

const brailleDotX = (column: number) =>
  Math.floor(column / 2) * BRAILLE_CELL_PITCH + (column % 2) * BRAILLE_DOT_PITCH + 1;

export const BRAILLE_GRAPH_SIZE = {
  width: brailleDotX(HOST_LOAD_HISTORY_COLUMNS - 1) + 1,
  height: BRAILLE_GRAPH_ROWS * BRAILLE_DOT_PITCH - 1,
};

const brailleDot = (column: number, row: number) => {
  const r = BRAILLE_DOT_RADIUS;
  const x = brailleDotX(column) - r;
  const y = (BRAILLE_GRAPH_ROWS - 1 - row) * BRAILLE_DOT_PITCH + 1;
  return `M${x} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
};

/** The newest value fills the rightmost column from the bottom. */
export function brailleGraphPaths(values: ReadonlyArray<number | null>): {
  readonly filled: string;
  readonly empty: string;
} {
  let filled = "";
  let empty = "";
  const offset = HOST_LOAD_HISTORY_COLUMNS - values.length;
  for (let column = 0; column < HOST_LOAD_HISTORY_COLUMNS; column++) {
    const value = column < offset ? null : (values[column - offset] ?? null);
    const lit =
      value === null || value <= 0 ? 0 : Math.max(1, Math.round(value * BRAILLE_GRAPH_ROWS));
    for (let row = 0; row < BRAILLE_GRAPH_ROWS; row++) {
      if (row < lit) filled += brailleDot(column, row);
      else empty += brailleDot(column, row);
    }
  }
  return { filled, empty };
}
