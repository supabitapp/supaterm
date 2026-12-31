import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Workspace,
  useParentTabState,
  type TabRenderProps,
  type WorkspaceImperativeHandle,
} from "react-resizable-panels";

import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import { type RightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import {
  cornerGroup,
  groupForTab,
  toolGroups,
  topGroups,
  toolLayout,
  type ToolLayout,
} from "../../toolLayout";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { ResizableHandle } from "../ui/resizable";
import { ExplorerSelectionContext, type ExplorerSelection } from "../files/explorerSelection";
import { PanelTabScroll } from "./PanelTabScroll";
import { RightPanelMaximizeControl } from "./PanelLayoutControls";
import { keptDocumentSurfaceIds } from "./rightPanelKeptDocuments.logic";

export interface ToolWorkspaceOptions {
  threadKey: string;
  layout: ToolLayout | undefined;
  onToggleMaximized: () => void;
  maximizeShortcut: string | null;
  renderContent: (surface: RightPanelSurface, visible: boolean) => ReactNode;
}

function ToolContent({
  surface,
  active,
  options,
}: {
  surface: RightPanelSurface;
  active: boolean;
  options: ToolWorkspaceOptions;
}) {
  const tab = useParentTabState();
  return (
    <div
      className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      data-right-panel-surface-content={
        tab?.isVisible ? (active ? "active" : "visible") : undefined
      }
    >
      {options.renderContent(surface, tab?.isVisible === true)}
    </div>
  );
}

export function ToolWorkspace({
  options,
  workspaceRef,
  surfaces,
  activeId,
  open,
  maximized,
  toggle,
  renderTab,
  renderAdd,
  tabTitle,
  hasSelection,
  onClearSelection,
  onActivate,
  onClose,
  empty,
}: {
  options: ToolWorkspaceOptions;
  workspaceRef: RefObject<WorkspaceImperativeHandle<null> | null>;
  surfaces: readonly RightPanelSurface[];
  activeId: string | null;
  open: boolean;
  maximized: boolean;
  toggle: ReactNode;
  renderTab: (surface: RightPanelSurface, props: TabRenderProps) => ReactNode;
  renderAdd: (active: boolean) => ReactNode;
  tabTitle: (surface: RightPanelSurface) => ReactNode;
  hasSelection: boolean;
  onClearSelection: () => void;
  onActivate: (surface: RightPanelSurface) => void;
  onClose: (surface: RightPanelSurface) => void;
  empty: ReactNode;
}) {
  const gt = useGT();
  const model = options.layout ?? toolLayout(surfaces, activeId);
  const active = groupForTab(model, activeId)?.id ?? cornerGroup(model.root, false);
  const top = topGroups(model.root);
  const topRight = maximized ? active : cornerGroup(model.root, true);
  const [selections] = useState(() => new Map<string, ExplorerSelection>());
  const [kept, setKept] = useState<ReadonlyArray<string>>([]);
  const documents = keptDocumentSurfaceIds(kept, surfaces, activeId);
  if (documents !== kept) setKept(documents);
  const byId = new Map<string, RightPanelSurface>(surfaces.map((surface) => [surface.id, surface]));
  const applied = useRef(model.root);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- syncs external opens, guarded closes and keyboard commands into the uncontrolled workspace
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const current = workspace.getModel();
    if (applied.current !== model.root) {
      applied.current = model.root;
      workspace.setModel(model);
    }
    if (maximized && model.root.type === "split") workspace.maximizeTabset(active);
    else if (current.maximizedTabsetId) workspace.restoreTabset();
  }, [active, maximized, model, workspaceRef]);

  function activateGroup(target: EventTarget) {
    if (!(target instanceof Element) || target.closest("[data-tab]")) return;
    const id = target.closest<HTMLElement>("[data-tabset-id]")?.dataset.tabsetId;
    if (!id || id === active) return;
    const selected = toolGroups(model.root).find((group) => group.id === id)?.selectedId;
    const surface = selected && byId.get(selected);
    if (surface) onActivate(surface);
  }

  return (
    <ExplorerSelectionContext value={selections}>
      <Workspace<null>
        workspaceRef={workspaceRef}
        defaultModel={model}
        disableDragBetweenApps
        className="h-full min-h-0 flex-1 overflow-hidden"
        tabsetMinWidth="180px"
        tabsetMinHeight="140px"
        lazyTabContent
        hiddenTabBehavior={(tab) => (documents.includes(tab.id) ? "keep-mounted" : "unmount")}
        classNames={{
          tabset: "flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background",
          header: (group) =>
            cn(
              "flex h-(--workspace-topbar-height) shrink-0 items-center gap-1 px-2",
              isElectron && (maximized || top.includes(group.id)) && "drag-region",
              group.id === topRight &&
                "pr-(--workspace-controls-right) wco:mb-[calc(var(--workspace-inset)+1px)]",
              maximized && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            ),
          tabList:
            "flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [-webkit-app-region:no-drag]",
          toolbar: "flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]",
          tabPanels: "relative min-h-0 min-w-0 flex-1 overflow-hidden",
          tabContent: "h-full min-h-0 min-w-0 overflow-hidden",
          dropIndicator: "rounded-md border border-primary/50 bg-primary/10",
          dragPreview:
            "rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md",
        }}
        renderSeparator={() => <ResizableHandle divider aria-label={gt`Resize panel`} />}
        onKeyDownCapture={(event) => {
          if (
            hasSelection &&
            event.key === "Escape" &&
            (event.target as Element).closest("[data-tab-list]")
          ) {
            event.stopPropagation();
            event.preventDefault();
            onClearSelection();
          }
        }}
        renderDragPreview={(tab) => {
          const surface = byId.get(tab.id);
          return surface && tabTitle(surface);
        }}
        renderTab={(tab, props) => {
          const surface = byId.get(tab.id);
          return surface ? renderTab(surface, props) : null;
        }}
        renderTabContent={(tab) => {
          const surface = byId.get(tab.id);
          return surface ? (
            <ToolContent surface={surface} active={surface.id === activeId} options={options} />
          ) : null;
        }}
        renderEmptyTabset={() => empty}
        onPointerDownCapture={(event) => activateGroup(event.target)}
        onFocusCapture={(event) => activateGroup(event.target)}
        renderTabsetToolbar={(group) => (
          <>
            <PanelTabScroll activeId={group.selectedId} tabCount={group.tabs.length} />
            {renderAdd(group.id === active)}
            <RightPanelMaximizeControl
              maximized={maximized}
              shortcutLabel={options.maximizeShortcut}
              onToggle={() => {
                const surface = group.selectedId && byId.get(group.selectedId);
                if (surface && group.id !== active) onActivate(surface);
                options.onToggleMaximized();
              }}
            />
            {group.id === topRight ? toggle : null}
          </>
        )}
        onBeforeModelChange={({ removedTabs }) => {
          if (!removedTabs.length) return;
          for (const tab of removedTabs) {
            const surface = byId.get(tab.id);
            if (surface) onClose(surface);
          }
          return false;
        }}
        onModelChanged={(next, { reason }) => {
          if (!open || (reason !== "move" && reason !== "resize" && reason !== "select")) return;
          applied.current = next.root;
          const activeGroup = workspaceRef.current?.getActiveTabsetId();
          const selected = toolGroups(next.root).find(
            (group) => group.id === activeGroup,
          )?.selectedId;
          useRightPanelStore
            .getState()
            .setToolLayout(options.threadKey, next, reason === "resize" ? undefined : selected);
        }}
      />
    </ExplorerSelectionContext>
  );
}
