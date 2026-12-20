import { requireOptionalNativeModule } from "expo";
import { openOnWidgetTap } from "./androidWidgetTaps";
import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export async function publishUsageSpending(snapshot: UsageSpendingSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: spending }, { default: heatmap }] = await Promise.all([
    import("./Spending.android"),
    import("./UsageHeatmap.android"),
    openOnWidgetTap("Spending", snapshot.url),
    openOnWidgetTap("UsageHeatmap", snapshot.url),
  ]);
  const { heatmap: heatmapSummary, periods, ...shared } = snapshot;
  spending.updateSnapshot({ ...shared, periods });
  // Android lacks timelines; an alarm re-renders Spending at midnight so today's total goes stale.
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "SupatermWidgetExpiry",
  )?.schedule("Spending", [snapshot.expiresAt]);
  heatmap.updateSnapshot({ ...shared, heatmap: heatmapSummary });
}
