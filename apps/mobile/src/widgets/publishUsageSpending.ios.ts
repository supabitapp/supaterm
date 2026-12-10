import { requireOptionalNativeModule } from "expo";
import { usageSpendingTimeline, type UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export async function publishUsageSpending(snapshot: UsageSpendingSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: spending }, { default: heatmap }] = await Promise.all([
    import("./Spending"),
    import("./UsageHeatmap"),
  ]);
  const { heatmap: heatmapSummary, periods, ...shared } = snapshot;
  spending.updateTimeline(usageSpendingTimeline({ ...shared, periods }, Date.now()));
  heatmap.updateTimeline([{ date: new Date(), props: { ...shared, heatmap: heatmapSummary } }]);
}
