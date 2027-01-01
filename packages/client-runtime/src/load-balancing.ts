import type { HostResourcesSnapshot } from "@supaterm/contracts/resourceTelemetry";

/** Callers supply only connected machines hosting the project and selected provider. */
export function chooseLoadBalancedEnvironment(
  candidates: ReadonlyArray<{
    environmentId: string;
    resources: HostResourcesSnapshot | null;
    /** Client receipt time avoids comparing clocks on different machines. */
    receivedAt?: number;
    weight: number;
    alwaysOn?: boolean | undefined;
  }>,
  now: number,
): string | null {
  let selected: string | null = null;
  let bestRank = -1;
  let bestScore = 0;
  let bestWeight = 0;
  for (const { environmentId, resources, receivedAt, weight, alwaysOn } of candidates) {
    if (!Number.isFinite(weight) || weight <= 0) continue;

    const sampledAt = receivedAt ?? resources?.sampledAt ?? 0;
    let capacityRank = 0;
    let score = 0;
    if (
      resources &&
      now - sampledAt <= 15_000 &&
      sampledAt <= now + 5_000 &&
      resources.cpuUtilization !== null &&
      resources.totalMemoryBytes > 0 &&
      resources.cpuCount > 0
    ) {
      const hasMemory = resources.availableMemoryBytes > resources.totalMemoryBytes * 0.05;
      capacityRank = resources.cpuUtilization < 0.95 && hasMemory ? 2 : 1;
      // Free memory in GiB, on a log scale so a large machine's memory cannot outweigh a busy CPU.
      const memoryAvailable = Math.log1p(resources.availableMemoryBytes / 1024 ** 3);
      // Above linear so a preferred machine keeps winning over a larger idle one.
      score = weight ** 1.5 * resources.cpuCount * (1 - resources.cpuUtilization) * memoryAvailable;
    }
    const rank = capacityRank * 2 + (alwaysOn === false ? 0 : 1);
    if (rank < bestRank) continue;
    if (rank === bestRank && (score < bestScore || (score === bestScore && weight <= bestWeight)))
      continue;

    selected = environmentId;
    bestRank = rank;
    bestScore = score;
    bestWeight = weight;
  }
  return selected;
}
