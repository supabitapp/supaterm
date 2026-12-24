import type { HostPressureAgent } from "@supaterm/contracts/resourceTelemetry";
import { part, plural, type useGT } from "gt-react-native";

import { formatBytes } from "../../lib/formatBytes";

export function hostPressureAgentUsage(
  gt: ReturnType<typeof useGT>,
  agent: HostPressureAgent,
  rankedBy: "memory" | "cpu",
): string {
  return rankedBy === "memory" || agent.cpuCores === null
    ? formatBytes(agent.memoryBytes)
    : gt`${plural(
        { count: agent.cpuCores },
        {
          one: part`${{ count: agent.cpuCores }} core`,
          other: part`${{ count: agent.cpuCores }} cores`,
        },
      )}`;
}
