import { requireOptionalNativeModule } from "expo";
import { usageSpendingTimeline, type UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export async function publishUsageSpending(snapshot: UsageSpendingSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: spending }, { default: heatmap }] = await Promise.all([
    import("./Spending"),
    import("./UsageHeatmap"),
  ]);
  const timeline = usageSpendingTimeline(snapshot, Date.now());
  spending.updateTimeline(timeline);
  heatmap.updateTimeline(timeline.slice(0, 1));
}
