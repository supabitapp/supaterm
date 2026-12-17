import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  HomeWidgetId,
  IsoDateTime,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

const WidgetText = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

const HomeWidgetTone = Schema.Literals([
  "primary",
  "secondary",
  "accent",
  "success",
  "warning",
  "danger",
]);

const HomeWidgetText = Schema.Struct({
  type: Schema.Literal("text"),
  text: WidgetText,
  style: Schema.optionalKey(
    Schema.Literals(["title", "body", "caption", "metric"]).annotate({
      description: "`metric` is a large number or short value. Default `body`.",
    }),
  ),
  tone: Schema.optionalKey(HomeWidgetTone),
});

const HomeWidgetGauge = Schema.Struct({
  type: Schema.Literal("gauge"),
  label: WidgetText,
  value: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })).annotate({
    description: "Fill from 0 to 1.",
  }),
  valueText: Schema.optionalKey(
    WidgetText.annotate({ description: "Shown instead of a percent." }),
  ),
  tone: Schema.optionalKey(HomeWidgetTone),
});

const HomeWidgetListItem = Schema.Struct({
  text: WidgetText,
  detail: Schema.optionalKey(WidgetText),
  done: Schema.optionalKey(Schema.Boolean.annotate({ description: "Draws a checkbox." })),
});

const HomeWidgetList = Schema.Struct({
  type: Schema.Literal("list"),
  items: Schema.Array(HomeWidgetListItem).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  toggleable: Schema.optionalKey(Schema.Literal(false)),
});
const HomeWidgetBinding = Schema.Struct({
  type: Schema.Literal("live"),
  source: Schema.Literals([
    "spendingToday",
    "spendingWeek",
    "sessionRemaining",
    "weeklyRemaining",
    "activeAgents",
    "needsAttention",
  ]).annotate({
    description: "Read this environment's latest value on the phone. No scheduled rewrite needed.",
  }),
});
const HomeWidgetRow = Schema.Struct({
  type: Schema.Literal("row"),
  items: Schema.Array(Schema.Union([HomeWidgetText, HomeWidgetGauge, HomeWidgetBinding]))
    .check(Schema.isMinLength(1), Schema.isMaxLength(4))
    .annotate({ description: "Side by side, equal widths." }),
});

export const HomeWidgetElement = Schema.Union([
  HomeWidgetText,
  HomeWidgetGauge,
  HomeWidgetList,
  HomeWidgetRow,
  HomeWidgetBinding,
]);
export type HomeWidgetElement = typeof HomeWidgetElement.Type;

/** What an agent writes: the content, top to bottom. */
export const HomeWidgetContent = Schema.Struct({
  title: WidgetText.check(Schema.isMaxLength(60)),
  elements: Schema.Array(HomeWidgetElement).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type HomeWidgetContent = typeof HomeWidgetContent.Type;

export const HomeWidget = Schema.Struct({
  id: HomeWidgetId,
  title: TrimmedNonEmptyString,
  elements: ForwardCompatibleArray(HomeWidgetElement),
  /** The thread that created it; tapping the widget opens it. */
  threadId: Schema.optional(ThreadId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type HomeWidget = typeof HomeWidget.Type;

export const HomeWidgetListInput = Schema.Struct({});
export type HomeWidgetListInput = typeof HomeWidgetListInput.Type;

export const HomeWidgetListResult = Schema.Struct({
  widgets: ForwardCompatibleArray(HomeWidget),
});
export type HomeWidgetListResult = typeof HomeWidgetListResult.Type;

export class HomeWidgetError extends Schema.TaggedError<HomeWidgetError>()("HomeWidgetError", {
  message: Schema.String,
  widgetId: Schema.optional(HomeWidgetId),
  cause: Schema.optional(Schema.Defect()),
}) {}
