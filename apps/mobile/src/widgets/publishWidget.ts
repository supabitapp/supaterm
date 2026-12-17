import { requireOptionalNativeModule } from "expo";
import type { Widget } from "expo-widgets";
import { getMessages } from "gt-react-native";
import { Platform } from "react-native";
import { agentActivityTimeline, type AgentActivitySnapshot } from "./agentActivitySnapshot";
import {
  subscriptionUsageTimeline,
  type SubscriptionUsageSnapshot,
} from "./subscriptionUsageSnapshot";
import { usageSpendingTimeline, type UsageSpendingSnapshot } from "./usageSpendingSnapshot";
import {
  homeWidgetTimeline,
  mergeWidgetCatalog,
  type WidgetCatalog,
  type WidgetUpdate,
} from "./homeWidgetSnapshot";

const expiry = () =>
  requireOptionalNativeModule<{
    schedule(name: string, deadlines: number[]): void;
    homeWidgetSnapshot?(): string | null;
  }>("SupatermWidgetExpiry");

function publish<Props extends object>(
  name: string,
  widget: Pick<Widget<Props>, "updateSnapshot" | "updateTimeline">,
  snapshot: Props,
  timeline: { date: Date; props: Props }[],
) {
  if (Platform.OS === "ios") widget.updateTimeline(timeline);
  else {
    widget.updateSnapshot(snapshot);
    expiry()?.schedule(
      name,
      timeline.slice(1).map(({ date }) => date.getTime()),
    );
  }
}

export async function publishAgentActivity(
  props: Omit<AgentActivitySnapshot, "checkedAt">,
  now: number,
) {
  const snapshot = { ...props, checkedAt: now };
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivity");
  publish("AgentActivity", widget, snapshot, agentActivityTimeline(snapshot, snapshot.checkedAt));
}

export async function publishSubscriptionUsage(snapshot: SubscriptionUsageSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: widget }, resolve] = await Promise.all([
    import("./SubscriptionUsage"),
    getMessages(),
  ]);
  publish(
    "SubscriptionUsage",
    widget,
    snapshot,
    subscriptionUsageTimeline(snapshot, Date.now(), resolve),
  );
}

export async function publishUsageSpending(snapshot: UsageSpendingSnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const [{ default: spending }, { default: heatmap }] = await Promise.all([
    import("./Spending"),
    import("./UsageHeatmap"),
  ]);
  const { heatmap: summary, periods, ...shared } = snapshot;
  const totals = { ...shared, periods };
  const history = { ...shared, heatmap: summary };
  publish("Spending", spending, totals, usageSpendingTimeline(totals, Date.now()));
  publish("UsageHeatmap", heatmap, history, [{ date: new Date(), props: history }]);
}

let pending = Promise.resolve();
let cached: Partial<WidgetCatalog> | undefined;
async function applyWidgetUpdate(update: WidgetUpdate) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./HomeWidget");
  if (!cached) {
    const raw = Platform.OS === "android" ? expiry()?.homeWidgetSnapshot?.() : null;
    cached =
      Platform.OS === "ios"
        ? ((await widget.getTimeline())[0]?.props ?? {})
        : raw
          ? (JSON.parse(raw) as WidgetCatalog)
          : {};
  }
  const next = mergeWidgetCatalog(cached, update);
  if (!next || JSON.stringify(next) === JSON.stringify(cached)) return;
  const options = (catalog: Partial<WidgetCatalog>) =>
    Object.entries(catalog.widgets ?? {}).map(([value, w]) => ({
      value,
      name: w.title,
      subtitle: w.environment,
    }));
  if (Platform.OS === "ios" && JSON.stringify(options(cached)) !== JSON.stringify(options(next))) {
    widget.setConfigurationParameterEnum("selection", options(next));
  }
  publish("HomeWidget", widget, next, homeWidgetTimeline(next, Date.now(), Platform.OS === "ios"));
  cached = next;
}

export function publishHomeWidgets(update: WidgetUpdate) {
  const run = () => applyWidgetUpdate(update);
  pending = pending.then(run, run);
  return pending;
}
