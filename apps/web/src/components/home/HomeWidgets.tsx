import {
  isDefaultHomeLayout,
  resolveHomeLayout,
  storedHomeLayout,
  type HomeLayout,
} from "@supaterm/client-runtime/home-layout";
import { CheckIcon, PlusIcon, RotateCcwIcon, SlidersHorizontalIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import { lazy, Suspense, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { HOME_GRID_CLASS, homeWidgetSpanClassName } from "./homeGrid";
import { HomeWidgetCard } from "./HomeWidgetCard";

const HomeWidgetsContent = lazy(() => import("./HomeWidgetsContent"));

/** The grid's cards before its code arrives, so the grid takes its room at once and nothing moves. */
function HomeWidgetsPlaceholder({ layout }: { readonly layout: HomeLayout }) {
  return (
    <ul aria-hidden className={HOME_GRID_CLASS}>
      {layout.map(({ id, size }) => (
        <li key={id} className={homeWidgetSpanClassName(size)}>
          <HomeWidgetCard.Root />
        </li>
      ))}
    </ul>
  );
}

/**
 * The widgets under the composer of a new thread. `data-home-widgets` tells the hero what sits
 * under the composer: `grid` lets the hero scroll, since the composer stays in the middle and the
 * grid runs past the fold, and either value keeps a notice in flow so it cannot cover what is here.
 */
export function HomeWidgets() {
  const gt = useGT();
  const layout = resolveHomeLayout(useClientSettings((settings) => settings.homeLayout));
  const [editing, setEditing] = useState(false);
  const setLayout = (next: HomeLayout) =>
    void updateClientSettings({ homeLayout: storedHomeLayout(next) });

  if (layout.length === 0 && !editing) {
    return (
      <div
        data-home-widgets="add"
        className="pointer-events-auto flex shrink-0 justify-center [@media(max-height:34rem)]:hidden"
      >
        <Button variant="ghost-muted" size="xs" onClick={() => setEditing(true)}>
          <PlusIcon />
          <T>Add widgets</T>
        </Button>
      </div>
    );
  }
  return (
    <section
      data-home-widgets="grid"
      aria-label={gt`Widgets`}
      className="pointer-events-auto mx-auto w-full max-w-5xl shrink-0 px-4 pb-10 sm:px-6 [@media(max-height:34rem)]:hidden"
    >
      {/* A quiet button's label, not its padding, lines up with the grid's edge. */}
      <div className={cn("flex items-center justify-end gap-1 pb-1.5", !editing && "-mr-1.5")}>
        {editing ? (
          <>
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={isDefaultHomeLayout(layout)}
              onClick={() => void updateClientSettings({ homeLayout: null })}
            >
              <RotateCcwIcon />
              <T context="verb, restores the default widgets">Reset</T>
            </Button>
            <Button size="xs" onClick={() => setEditing(false)}>
              <CheckIcon />
              <T context="finishes customizing">Done</T>
            </Button>
          </>
        ) : (
          <Button variant="ghost-muted" size="xs" onClick={() => setEditing(true)}>
            <SlidersHorizontalIcon />
            <T>Customize widgets</T>
          </Button>
        )}
      </div>
      <div className="@container/home">
        <Suspense fallback={<HomeWidgetsPlaceholder layout={layout} />}>
          <HomeWidgetsContent layout={layout} editing={editing} onLayoutChange={setLayout} />
        </Suspense>
      </div>
    </section>
  );
}
