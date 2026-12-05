import {
  isDefaultHomeLayout,
  resolveHomeLayout,
  storedHomeLayout,
  type HomeLayout,
} from "@supaterm/client-runtime/home-layout";
import { CheckIcon, PlusIcon, RotateCcwIcon, SlidersHorizontalIcon } from "@supaterm/icons";
import { T, useGT } from "gt-react";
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
import { HomeWidgetEditor } from "./HomeWidgetEditor";
import { HomeWidgetGrid } from "./HomeWidgetGrid";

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
                      Drag a widget by its title onto another to take its place. Changes are saved
                      as you make them.
                    </T>
                  </p>
                  <HomeWidgetEditor layout={layout} onLayoutChange={setLayout} />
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
