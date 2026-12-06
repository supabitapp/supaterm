import {
  HOME_WIDGET_SIZES,
  HOME_WIDGETS,
  type HomeLayout,
  type HomeWidgetSize,
} from "@supaterm/client-runtime/home-layout";
import { useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { HomeWidgetBody } from "./HomeWidgetBody";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HOME_WIDGET_ICONS } from "./homeWidgetIcons";

// Rows fill in order, never densely: a widget that jumped ahead to fill a gap would sit
// somewhere its place in the layout, and so its move buttons and tab order, does not say.
export const HOME_GRID_CLASS =
  "grid auto-rows-[11rem] grid-cols-1 gap-3 @xl/home:grid-cols-2 @4xl/home:grid-cols-4";

type SizeCells = (typeof HOME_WIDGET_SIZES)[HomeWidgetSize];

const COLUMN_SPAN_CLASS = {
  1: "",
  2: "@xl/home:col-span-2",
  4: "@xl/home:col-span-2 @4xl/home:col-span-4",
} satisfies Record<SizeCells["columns"], string>;

const ROW_SPAN_CLASS = { 1: "", 2: "row-span-2" } satisfies Record<SizeCells["rows"], string>;

export function homeWidgetSpanClassName(size: HomeWidgetSize) {
  const { columns, rows } = HOME_WIDGET_SIZES[size];
  return cn("min-w-0", COLUMN_SPAN_CLASS[columns], ROW_SPAN_CLASS[rows]);
}

export function HomeWidgetGrid({ layout }: { readonly layout: HomeLayout }) {
  const m = useMessages();
  return (
    <ul className={HOME_GRID_CLASS}>
      {layout.map(({ id, size }) => {
        const titleId = `home-widget-${id}`;
        return (
          <li key={id} className={homeWidgetSpanClassName(size)}>
            <HomeWidgetCard.Root aria-labelledby={titleId}>
              <HomeWidgetCard.Header>
                <HomeWidgetCard.Title id={titleId} icon={HOME_WIDGET_ICONS[id]}>
                  {m(HOME_WIDGETS[id].label)}
                </HomeWidgetCard.Title>
                <HomeWidgetCard.CountSlot />
              </HomeWidgetCard.Header>
              <HomeWidgetCard.Body>
                <HomeWidgetBody id={id} />
              </HomeWidgetCard.Body>
            </HomeWidgetCard.Root>
          </li>
        );
      })}
    </ul>
  );
}
