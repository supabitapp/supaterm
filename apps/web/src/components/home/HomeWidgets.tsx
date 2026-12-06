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
import { Button } from "../ui/button";

const HomeWidgetsContent = lazy(() => import("./HomeWidgetsContent"));

/**
 * The widgets under the composer of a new thread. `data-home-widgets` tells the hero what sits
 * under the composer: `grid` moves the composer up to make room, and either value keeps a notice
 * in flow so it cannot cover what is here.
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
        className="pointer-events-auto flex justify-center [@media(max-height:34rem)]:hidden"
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
      className="pointer-events-auto mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col [@media(max-height:34rem)]:hidden"
    >
      <div className="flex shrink-0 items-center justify-end gap-1 px-4 pb-1.5 sm:px-6">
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
      <div data-home-scroller="" className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6">
        <div className="@container/home">
          <Suspense fallback={null}>
            <HomeWidgetsContent layout={layout} editing={editing} onLayoutChange={setLayout} />
          </Suspense>
        </div>
      </div>
    </section>
  );
}
