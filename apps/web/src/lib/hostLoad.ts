import { type HostPressure, worstHostPressureLevel } from "@supaterm/contracts";

/** A share of a whole as a percentage from 0 to 100. */
export const loadPercent = (fraction: number) =>
  Math.round(Math.max(0, Math.min(1, fraction)) * 100);

/** Pressure on the processor: work waiting for a free CPU or for the disk. */
export const processorPressureLevel = (pressure: HostPressure) =>
  worstHostPressureLevel({ ...pressure, memory: "none", disk: "none" });
