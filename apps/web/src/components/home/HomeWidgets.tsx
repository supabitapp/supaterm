import {
  resolveHomeLayout,
  storedHomeLayout,
  type HomeLayout,
} from "@supaterm/client-runtime/home-layout";
import { PlusIcon, SlidersHorizontalIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
import { lazy, Suspense, useRef, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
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
  const returnFocus = useRef(false);
  const setLayout = (next: HomeLayout) =>
    void updateClientSettings({ homeLayout: storedHomeLayout(next) });
  const focusOnReturn = (button: HTMLButtonElement | null) => {
    if (button === null || !returnFocus.current) return;
    returnFocus.current = false;
    button.focus();
  };

  if (layout.length === 0 && !editing) {
    return (
      <div
        data-home-widgets="add"
        data-draft-hero-exit="down"
        className="pointer-events-auto flex shrink-0 justify-center [@media(max-height:34rem)]:hidden"
      >
        <Button
          ref={focusOnReturn}
          variant="ghost-muted"
          size="xs"
          onClick={() => setEditing(true)}
        >
          <PlusIcon />
          <T>Add widgets</T>
        </Button>
      </div>
    );
  }
  return (
    <section
      data-home-widgets="grid"
      data-draft-hero-exit="down"
      aria-label={gt`Widgets`}
      className="pointer-events-auto mx-auto w-full max-w-5xl shrink-0 px-4 pb-10 sm:px-6 [@media(max-height:34rem)]:hidden"
    >
      {editing ? null : (
        // A quiet button's label, not its padding, lines up with the grid's edge.
        <div className="-mr-1.5 flex items-center justify-end pb-1.5">
          <Button
            ref={focusOnReturn}
            variant="ghost-muted"
            size="xs"
            onClick={() => setEditing(true)}
          >
            <SlidersHorizontalIcon />
            <T>Customize widgets</T>
          </Button>
        </div>
      )}
      <div className="@container/home">
        <Suspense fallback={<HomeWidgetsPlaceholder layout={layout} />}>
          <HomeWidgetsContent
            layout={layout}
            editing={editing}
            onLayoutChange={setLayout}
            onReset={() => void updateClientSettings({ homeLayout: null })}
            onDone={() => {
              returnFocus.current = true;
              setEditing(false);
            }}
          />
        </Suspense>
      </div>
    </section>
  );
}
