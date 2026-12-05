import {
  addHomeWidget,
  availableHomeWidgets,
  HOME_WIDGETS,
  isDefaultHomeLayout,
  resolveHomeLayout,
  storedHomeLayout,
  type HomeLayout,
} from "@supaterm/client-runtime/home-layout";
import { CheckIcon, PlusIcon, RotateCcwIcon, SlidersHorizontalIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { HomeThreadGroupsProvider } from "./HomeThreadGroups";
import { HomeWidgetEditor, HomeWidgetGrid } from "./HomeWidgetGrid";
import { HOME_WIDGET_VIEWS } from "./homeWidgetViews";

function AvailableHomeWidgets({
  layout,
  onLayoutChange,
}: {
  readonly layout: HomeLayout;
  readonly onLayoutChange: (layout: HomeLayout) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const available = availableHomeWidgets(layout);
  return (
    <section aria-labelledby="home-available-widgets" className="flex flex-col gap-2">
      <h2 id="home-available-widgets" className="text-sm font-medium">
        <T>Available widgets</T>
      </h2>
      {available.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Every widget is on Home. A widget you remove waits here.</T>
        </p>
      ) : (
        <ul className="grid gap-2 @xl/home:grid-cols-2">
          {available.map((id) => {
            const { Icon } = HOME_WIDGET_VIEWS[id];
            const name = m(HOME_WIDGETS[id].label);
            return (
              <li
                key={id}
                className="flex items-center gap-3 rounded-xl border border-dashed border-border/60 py-2.5 pr-2.5 pl-3"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">{m(HOME_WIDGETS[id].description)}</p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Add ${{ name }} to Home`}
                  onClick={() => onLayoutChange(addHomeWidget(layout, id))}
                >
                  <PlusIcon />
                  <T context="verb, adds a widget">Add</T>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function HomePage() {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  const layout = resolveHomeLayout(useClientSettings((settings) => settings.homeLayout));
  const [editing, setEditing] = useState(false);
  const setLayout = (next: HomeLayout) =>
    void updateClientSettings({ homeLayout: storedHomeLayout(next) });

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="isolate h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={gt`Home breadcrumb`} className="min-w-0 flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1>
                <T context="the home screen">Home</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {editing ? (
            <>
              <Button
                variant="ghost"
                disabled={isDefaultHomeLayout(layout)}
                onClick={() => void updateClientSettings({ homeLayout: null })}
              >
                <RotateCcwIcon />
                <T context="verb, restores the default widgets">Reset</T>
              </Button>
              <Button onClick={() => setEditing(false)}>
                <CheckIcon />
                <T context="finishes customizing">Done</T>
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setEditing(true)}>
              <SlidersHorizontalIcon />
              <T context="verb, starts arranging widgets">Customize</T>
            </Button>
          )}
        </WorkspacePageHeader>

        <div className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto">
          <WorkspacePageContainer width="expanded" className="@container/home">
            <HomeThreadGroupsProvider>
              {editing ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    <T>
                      Drag a widget by its title to move it. Changes are saved as you make them.
                    </T>
                  </p>
                  <HomeWidgetEditor layout={layout} onLayoutChange={setLayout} />
                  <AvailableHomeWidgets layout={layout} onLayoutChange={setLayout} />
                </>
              ) : layout.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>
                      <T>No widgets on Home</T>
                    </EmptyTitle>
                    <EmptyDescription>
                      <T>Add the widgets you want to see first when you open Home.</T>
                    </EmptyDescription>
                  </EmptyHeader>
                  <Button onClick={() => setEditing(true)}>
                    <PlusIcon />
                    <T>Add widgets</T>
                  </Button>
                </Empty>
              ) : (
                <HomeWidgetGrid layout={layout} />
              )}
            </HomeThreadGroupsProvider>
          </WorkspacePageContainer>
        </div>
      </div>
    </SidebarInset>
  );
}
