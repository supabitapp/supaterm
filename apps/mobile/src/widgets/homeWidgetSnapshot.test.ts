import { EnvironmentId, HomeWidgetId, ThreadId, type HomeWidget } from "@supaterm/contracts";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";
import {
  buildHomeWidgetEntries,
  homeWidgetTimeline,
  mergeWidgetCatalog,
  widgetSources,
  type WidgetCatalog,
} from "./homeWidgetSnapshot";

const first = EnvironmentId.make("a");
const second = EnvironmentId.make("b");
const widget: HomeWidget = {
  id: HomeWidgetId.make("home-widget:1"),
  threadId: ThreadId.make("mcp:original"),
  title: "Daily",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  elements: [
    {
      type: "row",
      items: [
        { type: "live", source: "sessionRemaining" },
        { type: "text", text: "OK" },
      ],
    },
    { type: "list", items: [{ text: "Build", done: true }] },
  ],
};
function entries(environmentId: EnvironmentId) {
  return buildHomeWidgetEntries({
    environmentId,
    environment: environmentId,
    locale: "en",
    resolve: mSource,
    home: "supaterm://",
    widgets: [widget],
    limits: {
      checkedAt: 1000,
      providers: [75, 25].map((remaining) => ({
        name: "Account",
        detail: "",
        windows: [{ kind: "session", label: "Session", remaining, reset: "" }],
        expiresAt: 9000,
        totalWindows: 1,
      })),
    },
  });
}
it("renders the tightest live window inside a row, retaining expiry and the original thread", () => {
  expect([...widgetSources([widget])]).toEqual(["sessionRemaining"]);
  const entry = Object.values(entries(first))[0];
  expect(entry?.url).toBe("supaterm://threads/a/mcp%3Aoriginal");
  expect(entry?.rows).toMatchObject([
    [{ fill: 0.25, detail: "25% left", expiresAt: 9000 }, { text: "OK" }],
    [{ text: "☑ Build" }],
  ]);
});
it("keeps identical widget ids isolated, preserves offline hosts and purges revoked and removed hosts", () => {
  const previous: WidgetCatalog = {
    url: "/",
    empty: "",
    choose: "",
    refresh: "",
    missing: "",
    widgets: { ...entries(first), ...entries(second) },
  };
  expect(Object.keys(previous.widgets)).toHaveLength(2);
  for (const change of [
    { remove: first },
    { ...previous, widgets: {}, enabled: [first, second], offline: [second] },
    { ...previous, widgets: {}, enabled: [second], offline: [first, second] },
  ]) {
    expect(mergeWidgetCatalog(previous, change)?.widgets).toEqual(entries(second));
  }
});

it("expires every live reading and bounds the number of full WidgetKit catalogs", () => {
  const catalog: WidgetCatalog = {
    url: "/",
    empty: "",
    choose: "",
    missing: "",
    refresh: "",
    widgets: entries(first),
  };
  const [item] = Object.values(catalog.widgets);
  if (!item) throw new Error("Missing fixture");
  item.rows = [[1, 11, 12, 12, 13, 14, 100].map((expiresAt) => ({ text: "quota", expiresAt }))];
  const full = homeWidgetTimeline(catalog, 10, false);
  const compact = homeWidgetTimeline(catalog, 10, true);
  expect(full.map((entry) => entry.date.getTime())).toEqual([10, 11, 12, 13, 14, 100]);
  expect(compact.map((entry) => entry.date.getTime())).toEqual([10, 11, 12, 100]);
  expect(compact[0]?.props).toBe(catalog);
  expect(
    Object.values(compact[2]?.props.widgets ?? {})[0]?.rows[0]?.map((cell) => cell.expiresAt),
  ).toEqual([1, 11, 12, 12, 12, 12, 100]);
});
