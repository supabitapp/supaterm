import { HOME_WIDGETS, type HomeLayout } from "@supaterm/client-runtime/home-layout";
import { useMessages } from "gt-react";

import { HOME_GRID_CLASS, homeWidgetSpanClassName } from "./homeGrid";
import { HomeWidgetBody } from "./HomeWidgetBody";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HOME_WIDGET_ICONS } from "./homeWidgetIcons";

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
