import type { HomeLayout } from "@supaterm/client-runtime/home-layout";
import { T } from "gt-react";

import { HomeThreadGroupsProvider } from "./HomeThreadGroups";
import { HomeWidgetEditor } from "./HomeWidgetEditor";
import { HomeWidgetGrid } from "./HomeWidgetGrid";

export default function HomeWidgetsContent({
  layout,
  editing,
  onLayoutChange,
}: {
  readonly layout: HomeLayout;
  readonly editing: boolean;
  readonly onLayoutChange: (layout: HomeLayout) => void;
}) {
  return (
    <HomeThreadGroupsProvider>
      {editing ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            <T>
              Drag a widget by its title onto another to take its place. Changes are saved as you
              make them.
            </T>
          </p>
          <HomeWidgetEditor layout={layout} onLayoutChange={onLayoutChange} />
        </div>
      ) : (
        <HomeWidgetGrid layout={layout} />
      )}
    </HomeThreadGroupsProvider>
  );
}
