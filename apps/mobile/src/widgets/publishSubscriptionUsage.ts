import { requireOptionalNativeModule } from "expo";
import { openOnWidgetTap } from "./androidWidgetTaps";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

export async function publishSubscriptionUsage(snapshot: SubscriptionUsageSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: widget }] = await Promise.all([
    import("./SubscriptionUsage.android"),
    openOnWidgetTap("SubscriptionUsage", snapshot.url),
  ]);
  widget.updateSnapshot(snapshot);
  // Android lacks timelines; alarms re-render snapshots at expiry to mark readings stale.
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "SupatermWidgetExpiry",
  )?.schedule(
    "SubscriptionUsage",
    snapshot.providers.map((provider) => provider.expiresAt).filter((at) => at > 0),
  );
}
