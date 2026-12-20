import { AgentActivityCoordinator } from "./AgentActivityCoordinator";
import { SubscriptionUsageCoordinator } from "./SubscriptionUsageCoordinator";
import { UsageSpendingCoordinator } from "./UsageSpendingCoordinator";
import { installUsageSpendingRefresh } from "./usageSpendingRefresh";
import { installSubscriptionUsageRefresh } from "./useSubscriptionUsage";

export function installWidgetRefresh() {
  return [installSubscriptionUsageRefresh(), installUsageSpendingRefresh()];
}

export function HomeScreenWidgets() {
  return (
    <>
      <SubscriptionUsageCoordinator />
      <UsageSpendingCoordinator />
      <AgentActivityCoordinator />
    </>
  );
}
