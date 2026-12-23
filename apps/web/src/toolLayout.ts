import {
  normalizeWorkspaceModel,
  type TabsetNode,
  type WorkspaceModel,
  type WorkspaceNode,
} from "react-resizable-panels";

export type ToolLayout = WorkspaceModel<null>;
export type ToolGroup = TabsetNode<null>;

export function toolGroups(node: WorkspaceNode<null>): ToolGroup[] {
  return node.type === "tabset" ? [node] : node.children.flatMap(toolGroups);
}

export function cornerGroup(node: WorkspaceNode<null>, right: boolean): string {
  if (node.type === "tabset") return node.id;
  const last = right && node.orientation === "horizontal";
  return cornerGroup(node.children[last ? node.children.length - 1 : 0]!, right);
}

export function groupForTab(model: ToolLayout, id: string | null) {
  return toolGroups(model.root).find((group) => group.tabs.some((tab) => tab.id === id));
}

const toolTab = (id: string) => ({ id, data: null });

export function toolLayout(
  surfaces: readonly { id: string }[],
  activeId: string | null,
  saved?: ToolLayout,
  previousId?: string | null,
): ToolLayout {
  const ids = surfaces.map((surface) => surface.id);
  if (!saved || saved.root.type === "tabset") {
    return {
      version: 1,
      root: {
        type: "tabset",
        id: "tools",
        tabs: ids.map(toolTab),
        selectedId: activeId ?? ids[0],
      },
    };
  }
  const groups = toolGroups(saved.root);

  const known = new Set(groups.flatMap((group) => group.tabs.map((tab) => tab.id)));
  const added = ids.flatMap((id) => (known.has(id) ? [] : [toolTab(id)]));
  const remaining = new Set(ids);
  const replaced =
    added.length === 1
      ? groups.find((group) => group.tabs.some((tab) => !remaining.has(tab.id)))
      : undefined;
  const destination = replaced ?? groupForTab(saved, previousId ?? activeId) ?? groups[0]!;
  function update(node: WorkspaceNode<null>): WorkspaceNode<null> {
    if (node.type === "split") return { ...node, children: node.children.map(update) };
    const tabs = node.tabs.filter((tab) => remaining.has(tab.id));
    if (node === destination) {
      const index = node.tabs.findIndex((tab) => !remaining.has(tab.id));
      tabs.splice(index < 0 ? tabs.length : index, 0, ...added);
    }
    const selectedId = tabs.find((tab) => tab.id === activeId)?.id ?? node.selectedId;
    return { ...node, tabs, selectedId };
  }
  return (
    normalizeWorkspaceModel<null>({ version: 1, root: update(saved.root) }) ??
    toolLayout(surfaces, activeId)
  );
}

export function groupTabs<T extends { id: string }>(
  surfaces: readonly T[],
  layout: ToolLayout | undefined,
  id: string | null,
): readonly T[] {
  const group = layout && groupForTab(layout, id);
  if (!group) return surfaces;
  const ids = new Set(group.tabs.map((tab) => tab.id));
  return surfaces.filter((surface) => ids.has(surface.id));
}

export function orderedTools<T extends { id: string }>(surfaces: T[], layout: ToolLayout) {
  const byId = new Map(surfaces.map((surface) => [surface.id, surface]));
  const ordered = toolGroups(layout.root).flatMap((group) =>
    group.tabs.flatMap((tab) => byId.get(tab.id) ?? []),
  );
  return {
    layout: layout.root.type === "split" ? { version: 1 as const, root: layout.root } : undefined,
    surfaces: ordered,
  };
}

export function topGroups(node: WorkspaceNode<null>): string[] {
  if (node.type === "tabset") return [node.id];
  return node.orientation === "horizontal"
    ? node.children.flatMap(topGroups)
    : topGroups(node.children[0]!);
}
