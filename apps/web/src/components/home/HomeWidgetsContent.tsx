import type { HomeLayout } from "@supaterm/client-runtime/home-layout";

import { HomeThreadGroupsProvider } from "./HomeThreadGroups";
import { HomeWidgetEditor } from "./HomeWidgetEditor";
import { HomeWidgetGrid } from "./HomeWidgetGrid";

export default function HomeWidgetsContent({
  layout,
  editing,
  onLayoutChange,
  onReset,
  onDone,
}: {
  readonly layout: HomeLayout;
  readonly editing: boolean;
  readonly onLayoutChange: (layout: HomeLayout) => void;
  readonly onReset: () => void;
  readonly onDone: () => void;
}) {
  return (
    <HomeThreadGroupsProvider>
      {editing ? (
        <HomeWidgetEditor
          layout={layout}
          onLayoutChange={onLayoutChange}
          onReset={onReset}
          onDone={onDone}
        />
      ) : (
        <HomeWidgetGrid layout={layout} />
      )}
    </HomeThreadGroupsProvider>
  );
}
