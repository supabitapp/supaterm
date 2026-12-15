import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  collapseThreadGroups,
  groupInboxThreadsByProject,
  type ThreadGroupingProject,
} from "@supaterm/client-runtime/state/thread-grouping";
import {
  adjacentGroupMembers,
  threadGroupCollapseKey,
} from "@supaterm/client-runtime/state/thread-groups";
import {
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import type { SidebarThreadGrouping } from "@supaterm/contracts/settings";
import {
  applySidebarThreadDrop,
  sidebarListItemId,
  threadGroupRowId,
  type SidebarListItem,
  type SidebarSection,
} from "./Sidebar.logic";
import { mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

type ThreadIdentity = Pick<EnvironmentThreadShell, "environmentId" | "id">;
type ListedThread = ThreadIdentity & Pick<EnvironmentThreadShell, "group">;

export function threadShellKey(thread: ThreadIdentity) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** Which sections list their threads under thread group headings, and which groups are folded. */
export interface SidebarThreadGroupLayout {
  readonly sections: ReadonlySet<SidebarSection>;
  /** Collapse keys of the groups whose rows hide under their heading. */
  readonly collapsed: ReadonlySet<string>;
  /** The open thread, whose row a collapsed group still shows. */
  readonly routeThreadKey: string | null;
}

function rowsOf(
  threads: readonly ListedThread[],
  section: SidebarSection,
  layout: SidebarThreadGroupLayout,
): SidebarListItem[] {
  if (!layout.sections.has(section)) {
    return threads.map((thread) => ({ kind: "thread", key: threadShellKey(thread), section }));
  }
  const rows: SidebarListItem[] = [];
  let current: string | undefined;
  for (const thread of adjacentGroupMembers(threads)) {
    const key = threadShellKey(thread);
    const threadGroup = thread.group?.id;
    if (threadGroup !== undefined && threadGroup !== current) {
      rows.push({
        kind: "thread-group",
        key: threadGroupRowId(section, threadGroup),
        section,
        threadGroup,
      });
    }
    current = threadGroup;
    rows.push(
      threadGroup === undefined
        ? { kind: "thread", key, section }
        : {
            kind: "thread",
            key,
            section,
            threadGroup,
            ...(key !== layout.routeThreadKey &&
            layout.collapsed.has(threadGroupCollapseKey(section, threadGroup))
              ? { hidden: true as const }
              : {}),
          },
    );
  }
  return rows;
}

interface SidebarInboxInput {
  readonly mode: SidebarThreadGrouping;
  readonly active: readonly EnvironmentThreadShell[];
  readonly working: readonly EnvironmentThreadShell[];
  readonly visibleWorking: readonly EnvironmentThreadShell[];
  readonly projects: readonly ThreadGroupingProject[];
  readonly collapsedGroups: ReadonlySet<string>;
  readonly routeThreadKey: string | null;
  readonly threadGroupLayout: SidebarThreadGroupLayout;
}

export function buildSidebarInboxItems(
  input: SidebarInboxInput,
  resolve: MessageResolver = mSource,
): SidebarListItem[] {
  if (input.mode === "status") {
    return [
      ...rowsOf(input.active, "active", input.threadGroupLayout),
      ...(input.working.length === 0
        ? []
        : [
            { kind: "marker", marker: "working-header" } as const,
            ...rowsOf(input.visibleWorking, "working", input.threadGroupLayout),
          ]),
    ];
  }
  const workingKeys = new Set(input.working.map(threadShellKey));
  const groups = groupInboxThreadsByProject(
    {
      threads: [...input.active, ...input.working],
      projects: input.projects,
    },
    resolve,
  );
  return collapseThreadGroups(
    groups,
    input.collapsedGroups,
    (thread) => threadShellKey(thread) === input.routeThreadKey,
  ).flatMap((group): SidebarListItem[] => [
    {
      kind: "group",
      key: group.key,
      label: group.label,
      projectKey: group.projectKey,
      count: group.count,
      collapsed: group.collapsed,
    },
    ...group.threads.map((thread): SidebarListItem => {
      const key = threadShellKey(thread);
      return { kind: "thread", key, section: workingKeys.has(key) ? "working" : "active" };
    }),
  ]);
}

export function buildSidebarListItems(input: {
  readonly hasThreads: boolean;
  readonly pinned: readonly ListedThread[];
  readonly snoozed: readonly ListedThread[];
  readonly done: readonly ListedThread[];
  readonly showSnoozed: boolean;
  readonly inboxItems: readonly SidebarListItem[];
  readonly threadGroupLayout: SidebarThreadGroupLayout;
}): readonly SidebarListItem[] {
  if (!input.hasThreads) return [{ kind: "marker", marker: "drafts-block" }];
  const layout = input.threadGroupLayout;
  const items: SidebarListItem[] = [
    { kind: "marker", marker: "pinned-header" },
    ...rowsOf(input.pinned, "pinned", layout),
    { kind: "marker", marker: "drafts-block" },
    { kind: "marker", marker: "pinned-divider" },
    { kind: "marker", marker: "active-placeholder" },
  ];
  items.push(...input.inboxItems);
  if (input.showSnoozed) {
    items.push(
      { kind: "marker", marker: "snoozed-header" },
      ...rowsOf(input.snoozed, "snoozed", layout),
    );
  }
  items.push(
    { kind: "marker", marker: "done-header" },
    { kind: "marker", marker: "done-placeholder" },
    ...rowsOf(input.done, "done", layout),
  );
  return items;
}

export function sidebarListLayoutKey(items: readonly SidebarListItem[]): string {
  return JSON.stringify(
    items.map((item) => [
      sidebarListItemId(item),
      item.kind === "thread"
        ? [item.section, item.threadGroup ?? null, item.hidden ?? false]
        : item.kind === "thread-group"
          ? item.section
          : item.kind === "group"
            ? [item.label, item.collapsed, item.count]
            : "",
    ]),
  );
}

export function previewDraggedInbox(
  input: SidebarInboxInput & {
    readonly drag: { readonly activeKey: string; readonly occurredAt: string } | null;
    readonly threadByKey: ReadonlyMap<string, EnvironmentThreadShell>;
    readonly inboxReturnAt: (thread: EnvironmentThreadShell) => number | undefined;
    readonly workingShelfExpanded: boolean;
  },
  resolve: MessageResolver = mSource,
) {
  if (input.drag === null) return undefined;
  const dragged = input.threadByKey.get(input.drag.activeKey);
  if (dragged === undefined) return undefined;
  const activeKey = input.drag.activeKey;
  const withoutDragged = (threads: readonly EnvironmentThreadShell[]) =>
    threads.filter((thread) => threadShellKey(thread) !== activeKey);
  const active = withoutDragged(input.active);
  const working = withoutDragged(input.working);
  const visibleWorking = withoutDragged(input.visibleWorking);
  const returning = applySidebarThreadDrop(dragged, "active", input.drag.occurredAt);
  const returningIsWorking = !returning.group && isThreadWorking(returning);
  return {
    // Ungrouped, an idle thread lands among the Active rows where it is dropped.
    active:
      input.mode === "status" && !returningIsWorking
        ? null
        : buildSidebarInboxItems(
            {
              ...input,
              active: returningIsWorking
                ? active
                : sortInboxThreadsByReturn([...active, returning], input.inboxReturnAt),
              working: returningIsWorking
                ? sortWorkingThreadsBySend([...working, returning])
                : working,
              visibleWorking:
                returningIsWorking &&
                (input.workingShelfExpanded || input.routeThreadKey === activeKey)
                  ? sortWorkingThreadsBySend([...visibleWorking, returning])
                  : visibleWorking,
            },
            resolve,
          ),
    other: buildSidebarInboxItems({ ...input, active, working, visibleWorking }, resolve),
  };
}
