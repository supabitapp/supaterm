import type { ClientSettings } from "@supaterm/contracts";
import { msg } from "gt-i18n";

// Ids are stored in client settings, so never rename one. Key order is the order widgets are offered in.
export const HOME_WIDGETS = {
  needsYou: {
    label: msg("Needs you"),
    description: msg("Threads waiting on an approval or an answer, or with a failed run."),
  },
  working: {
    label: msg("Working now"),
    description: msg("Threads with an agent at work."),
  },
  finished: {
    label: msg("Recently finished"),
    description: msg("Threads whose latest run ended, newest first."),
  },
  pullRequests: {
    label: msg("Pull requests"),
    description: msg("Open pull requests from your threads, with their checks."),
  },
  reviewRequests: {
    label: msg("Review requests"),
    description: msg("Open pull requests waiting on your review."),
  },
  myPullRequests: {
    label: msg("My pull requests"),
    description: msg("Open pull requests you opened, with their checks."),
  },
  assignedIssues: {
    label: msg("Assigned issues"),
    description: msg("Open issues assigned to you."),
  },
  environments: {
    label: msg("Environments"),
    description: msg("Each environment's connection, load, and agents at work."),
  },
  usageLimits: {
    label: msg("Usage limits"),
    description: msg("How much of each provider's limit is left, and when it resets."),
  },
  spend: {
    label: msg({ context: "money spent on agents" })`Spend`,
    description: msg("Estimated cost and tokens today and over the last seven days."),
  },
} as const;

export type HomeWidgetId = keyof typeof HOME_WIDGETS;

/** Cells of a four-column grid; narrower grids clamp the columns. */
export const HOME_WIDGET_SIZES = {
  small: { columns: 1, rows: 1, label: msg({ context: "widget size" })`Small` },
  medium: { columns: 2, rows: 1, label: msg({ context: "widget size" })`Medium` },
  tall: { columns: 1, rows: 2, label: msg({ context: "widget size" })`Tall` },
  large: { columns: 2, rows: 2, label: msg({ context: "widget size" })`Large` },
  wide: { columns: 4, rows: 1, label: msg({ context: "widget size" })`Wide` },
} as const;

export type HomeWidgetSize = keyof typeof HOME_WIDGET_SIZES;

export interface HomeWidgetPlacement {
  readonly id: HomeWidgetId;
  readonly size: HomeWidgetSize;
}

export type HomeLayout = ReadonlyArray<HomeWidgetPlacement>;

/** Null is the default layout, so a later default reaches everyone who never changed theirs. */
export type StoredHomeLayout = ClientSettings["homeLayout"];

const DEFAULT_SIZE: HomeWidgetSize = "medium";

export const DEFAULT_HOME_LAYOUT: HomeLayout = [
  { id: "myPullRequests", size: "medium" },
  { id: "assignedIssues", size: "medium" },
  { id: "environments", size: "medium" },
  { id: "usageLimits", size: "medium" },
  { id: "spend", size: "wide" },
];

const isWidgetId = (id: string): id is HomeWidgetId => Object.hasOwn(HOME_WIDGETS, id);

const isWidgetSize = (size: string): size is HomeWidgetSize =>
  Object.hasOwn(HOME_WIDGET_SIZES, size);

export const HOME_WIDGET_SIZE_IDS: ReadonlyArray<HomeWidgetSize> =
  Object.keys(HOME_WIDGET_SIZES).filter(isWidgetSize);

export function resolveHomeLayout(stored: StoredHomeLayout): HomeLayout {
  if (stored === null) return DEFAULT_HOME_LAYOUT;
  const placed = new Set<string>();
  return stored.flatMap(({ id, size }) => {
    if (!isWidgetId(id) || placed.has(id)) return [];
    placed.add(id);
    return [{ id, size: isWidgetSize(size) ? size : DEFAULT_SIZE }];
  });
}

export function isDefaultHomeLayout(layout: HomeLayout): boolean {
  return (
    layout.length === DEFAULT_HOME_LAYOUT.length &&
    layout.every((placement, index) => {
      const expected = DEFAULT_HOME_LAYOUT[index];
      return placement.id === expected?.id && placement.size === expected.size;
    })
  );
}

export function storedHomeLayout(layout: HomeLayout): StoredHomeLayout {
  return isDefaultHomeLayout(layout) ? null : layout;
}

export function availableHomeWidgets(layout: HomeLayout): ReadonlyArray<HomeWidgetId> {
  return Object.keys(HOME_WIDGETS)
    .filter(isWidgetId)
    .filter((id) => !layout.some((placement) => placement.id === id));
}

export function addHomeWidget(layout: HomeLayout, id: HomeWidgetId): HomeLayout {
  return layout.some((placement) => placement.id === id)
    ? layout
    : [...layout, { id, size: DEFAULT_SIZE }];
}

export function removeHomeWidget(layout: HomeLayout, id: HomeWidgetId): HomeLayout {
  return layout.filter((placement) => placement.id !== id);
}

export function resizeHomeWidget(
  layout: HomeLayout,
  id: HomeWidgetId,
  size: HomeWidgetSize,
): HomeLayout {
  return layout.map((placement) => (placement.id === id ? { ...placement, size } : placement));
}

/** Puts the widget at `index` of the result; the others keep their order. */
export function moveHomeWidget(layout: HomeLayout, id: HomeWidgetId, index: number): HomeLayout {
  const moved = layout.find((placement) => placement.id === id);
  if (moved === undefined) return layout;
  const next = layout.filter((placement) => placement.id !== id);
  next.splice(Math.max(0, Math.min(index, next.length)), 0, moved);
  return next;
}
