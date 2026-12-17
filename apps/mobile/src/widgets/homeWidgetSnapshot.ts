import type { EnvironmentId, HomeWidget, HomeWidgetElement } from "@supaterm/contracts";
import { msg } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { threadURL } from "../lib/appLinking";
import type { WidgetTheme } from "./widgetTheme";
import { agentActivityStaleMs, type AgentActivitySnapshot } from "./agentActivitySnapshot";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";
import type { UsageSpendingSnapshot } from "./usageSpendingSnapshot";

export type WidgetSelection = { selection?: string };
export type WidgetCell = {
  key?: string;
  text: string;
  detail?: string;
  style?: string;
  tone?: string;
  fill?: number;
  expiresAt?: number;
};
interface CatalogEntry {
  title: string;
  url: string;
  environmentId: EnvironmentId;
  environment: string;
  updated: string;
  rows: WidgetCell[][];
}
export interface WidgetCatalog {
  theme?: WidgetTheme;
  widgets: Record<string, CatalogEntry>;
  choose: string;
  empty: string;
  missing: string;
  refresh: string;
  url: string;
}
export type WidgetUpdate =
  | ({ enabled: EnvironmentId[]; offline: EnvironmentId[] } & WidgetCatalog)
  | { remove: EnvironmentId };
export function mergeWidgetCatalog(
  previous: Partial<WidgetCatalog>,
  update: WidgetUpdate,
): WidgetCatalog | undefined {
  const kept = Object.entries(previous.widgets ?? {}).filter(([, widget]) =>
    "remove" in update
      ? widget.environmentId !== update.remove
      : update.enabled.includes(widget.environmentId) &&
        update.offline.includes(widget.environmentId),
  );
  if ("remove" in update) {
    if (kept.length === Object.keys(previous.widgets ?? {}).length) return;
    return { ...previous, widgets: Object.fromEntries(kept) } as WidgetCatalog;
  }
  const { offline: _, enabled: __, ...current } = update;
  return { ...current, widgets: { ...Object.fromEntries(kept), ...current.widgets } };
}

export function homeWidgetTimeline(catalog: WidgetCatalog, now: number, compact: boolean) {
  const expiries = new Set<number>();
  for (const widget of Object.values(catalog.widgets)) {
    for (const row of widget.rows) {
      for (const { expiresAt } of row) {
        if (expiresAt !== undefined && expiresAt > now) expiries.add(expiresAt);
      }
    }
  }
  const dates = [...expiries].sort((a, b) => a - b);
  const timeline = [{ date: new Date(now), props: catalog }];
  // WidgetKit stores a full catalog per entry. Group nearby expiries early and keep midnight separate.
  const last = dates.at(-1);
  const batch = dates[1];
  if (compact && dates.length > 3 && batch !== undefined && last !== undefined) {
    const widgets = Object.fromEntries(
      Object.entries(catalog.widgets).map(([id, widget]) => [
        id,
        {
          ...widget,
          rows: widget.rows.map((row) =>
            row.map((cell) =>
              cell.expiresAt !== undefined && cell.expiresAt > batch && cell.expiresAt < last
                ? { ...cell, expiresAt: batch }
                : cell,
            ),
          ),
        },
      ]),
    );
    dates.splice(2, dates.length - 3);
    catalog = { ...catalog, widgets };
  }
  for (const date of dates) timeline.push({ date: new Date(date), props: catalog });
  return timeline;
}

type LiveSource = Extract<HomeWidgetElement, { type: "live" }>["source"];
type CellElement = Exclude<HomeWidgetElement, { type: "row" | "list" }>;
export function widgetSources(widgets: readonly HomeWidget[]) {
  const sources = new Set<LiveSource>();
  for (const { elements } of widgets)
    for (const element of elements) {
      for (const item of element.type === "row" ? element.items : [element])
        if (item.type === "live") sources.add(item.source);
    }
  return sources;
}

export function buildHomeWidgetEntries(input: {
  widgets: readonly HomeWidget[];
  environmentId: EnvironmentId;
  environment: string;
  locale: string;
  resolve: MessageResolver;
  home: string;
  activity?: AgentActivitySnapshot;
  limits?: SubscriptionUsageSnapshot;
  spending?: UsageSpendingSnapshot;
  spentAt?: number;
}) {
  const { widgets, environmentId, environment, resolve, limits, activity, spending } = input;
  const entries: WidgetCatalog["widgets"] = {};
  for (const widget of widgets) {
    const readings: number[] = [];
    const live = (source: LiveSource): WidgetCell => {
      switch (source) {
        case "activeAgents":
        case "needsAttention": {
          const text =
            source === "activeAgents"
              ? resolve(msg("Active agents"))
              : resolve(msg("Needs attention"));
          if (!activity || activity.state === "unavailable")
            return { text, detail: resolve(msg("Unavailable")) };
          readings.push(activity.checkedAt);
          return {
            text,
            detail: String(source === "activeAgents" ? activity.working : activity.waiting),
            expiresAt: activity.checkedAt + agentActivityStaleMs,
          };
        }
        case "spendingToday":
        case "spendingWeek": {
          const period = source === "spendingToday" ? "today" : "week";
          const data = spending?.periods?.[period];
          if (!data || !spending || !input.spentAt)
            return {
              text: resolve(msg({ context: "widget title, money spent on agents" })`Spending`),
              detail: resolve(msg("Unavailable")),
            };
          readings.push(input.spentAt);
          return { text: data.label, detail: data.total, expiresAt: spending.expiresAt };
        }
        case "sessionRemaining":
        case "weeklyRemaining": {
          const kind = source === "sessionRemaining" ? "session" : "weekly";
          const tightest = limits?.providers
            .flatMap((provider) =>
              provider.windows.filter((w) => w.kind === kind).map((w) => ({ provider, window: w })),
            )
            .sort((a, b) => a.window.remaining - b.window.remaining)[0];
          if (!tightest || !limits)
            return {
              text:
                kind === "weekly"
                  ? resolve(msg("No weekly limit reported"))
                  : resolve(msg("No session limit reported")),
              detail: resolve(msg("Unavailable")),
            };
          readings.push(limits.checkedAt);
          const { provider, window } = tightest;
          return {
            text: `${provider.name} · ${window.label}`,
            detail: resolve(msg`${{ remaining: window.remaining }}% left`),
            fill: window.remaining / 100,
            expiresAt: provider.expiresAt,
          };
        }
      }
    };
    const cell = (element: CellElement): WidgetCell => {
      switch (element.type) {
        case "live":
          return live(element.source);
        case "text":
          return { ...element };
        case "gauge":
          return {
            text: element.label,
            detail: element.valueText ?? `${Math.round(element.value * 100)}%`,
            fill: element.value,
            ...(element.tone ? { tone: element.tone } : {}),
          };
      }
    };
    const rows = widget.elements
      .flatMap((element): WidgetCell[][] => {
        switch (element.type) {
          case "row":
            return [element.items.map(cell)];
          case "list":
            return element.items.map(({ text, detail, done }) => [
              {
                text: done === undefined ? text : `${done ? "☑" : "☐"} ${text}`,
                ...(detail ? { detail } : {}),
              },
            ]);
          default:
            return [[cell(element)]];
        }
      })
      .slice(0, 12)
      .map((row, i) => row.map((value, j) => ({ ...value, key: `${i}.${j}` })));
    const date = new Date(readings.length ? Math.min(...readings) : widget.updatedAt);
    const updated = resolve(
      msg`As of ${{ time: date.toLocaleString(input.locale, { hour: "numeric", minute: "2-digit", month: "short", day: "numeric" }) }}`,
    );
    entries[JSON.stringify([environmentId, widget.id])] = {
      title: widget.title,
      environmentId,
      environment,
      url: widget.threadId ? threadURL(input.home, environmentId, widget.threadId) : input.home,
      rows,
      updated,
    };
  }
  return entries;
}
