import type { HostPressureAgent } from "@supaterm/contracts";
import type { useGT } from "gt-react-native";

import { formatBytes } from "../../lib/formatBytes";

export function hostPressureAgentUsage(
  gt: ReturnType<typeof useGT>,
  agent: HostPressureAgent,
  rankedBy: "memory" | "cpu",
): string {
  return rankedBy === "memory" || agent.cpuCores === null
    ? formatBytes(agent.memoryBytes)
    : gt("{count, plural, one {{count} core} other {{count} cores}}", { count: agent.cpuCores });
}
