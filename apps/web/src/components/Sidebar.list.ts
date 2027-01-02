import { scopeThreadRef, scopedThreadKey } from "@supaterm/client-runtime/environment";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  collapseThreadGroups,
  groupInboxThreads,
  type InboxGrouping,
} from "@supaterm/client-runtime/state/thread-grouping";
import {
  adjacentGroupMembers,
  threadGroupCollapseKey,
} from "@supaterm/client-runtime/state/thread-groups";
import {
  captainsFirst,
  isThreadWorking,
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@supaterm/client-runtime/state/thread-inbox";
import { threadsAttention } from "@supaterm/client-runtime/state/thread-row-status";
import { ThreadId, type EnvironmentId, type ProjectId } from "@supaterm/contracts/baseSchemas";
import type { DraftId } from "../draftId";
import {
  applySidebarThreadDrop,
  draftRowKey,
  sidebarListItemId,
  threadGroupRowId,
  type SidebarListItem,
  type SidebarSection,
} from "./Sidebar.logic";
import { mSource } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

type ThreadIdentity = Pick<EnvironmentThreadShell, "environmentId" | "id">;
type ListedThread = ThreadIdentity & Pick<EnvironmentThreadShell, "captain" | "group">;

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

const captainRow = (thread: ListedThread) => (thread.captain ? { captain: true as const } : {});

function rowsOf(
  threads: readonly ListedThread[],
  section: SidebarSection,
  layout: SidebarThreadGroupLayout,
): SidebarListItem[] {
  if (!layout.sections.has(section)) {
    return threads.map((thread) => ({
      kind: "thread",
      key: threadShellKey(thread),
      section,
      ...captainRow(thread),
    }));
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
        ? { kind: "thread", key, section, ...captainRow(thread) }
        : {
            kind: "thread",
            key,
            section,
            threadGroup,
            ...(key !== layout.routeThreadKey &&
            layout.collapsed.has(threadGroupCollapseKey(section, threadGroup))
              ? { hidden: true as const }
              : {}),
            ...captainRow(thread),
          },
    );
  }
  return rows;
}

/** An unsent draft as the list places it. */
export interface SidebarListedDraft {
  readonly draftId: DraftId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly createdAt: string;
  /** Open in a pane, so a collapsed group still shows it. */
  readonly open: boolean;
}

interface SidebarInboxInput {
  readonly grouping: InboxGrouping | null;
  /** Newest first. */
  readonly drafts: readonly SidebarListedDraft[];
  readonly active: readonly EnvironmentThreadShell[];
  readonly working: readonly EnvironmentThreadShell[];
  readonly visibleWorking: readonly EnvironmentThreadShell[];
  readonly collapsedGroups: ReadonlySet<string>;
  readonly routeThreadKey: string | null;
  readonly threadGroupLayout: SidebarThreadGroupLayout;
}

const draftItem = ({ draftId }: SidebarListedDraft): SidebarListItem => ({
  kind: "draft",
  key: draftRowKey(draftId),
  draftId,
});

/** Each group's drafts and waiting threads, newest first. */
function groupedInboxItems(
  input: SidebarInboxInput,
  grouping: InboxGrouping,
  resolve: MessageResolver,
): SidebarListItem[] {
  const drafts = new Map(input.drafts.map((draft) => [draftRowKey(draft.draftId), draft]));
  const threads = new Map(input.active.map((thread) => [threadShellKey(thread), thread]));
  const keyOf = (row: SidebarListedDraft | EnvironmentThreadShell) =>
    "draftId" in row ? draftRowKey(row.draftId) : threadShellKey(row);
  const groups = groupInboxThreads(
    [
      ...input.drafts.map((draft) => ({
        key: keyOf(draft),
        id: ThreadId.make(draft.draftId),
        environmentId: draft.environmentId,
        projectId: draft.projectId,
        createdAt: draft.createdAt,
        reopenedAt: null,
        latestUserMessageAt: null,
        latestRun: null,
      })),
      ...input.active.map((thread) => ({ ...thread, key: keyOf(thread) })),
    ],
    grouping,
    resolve,
  );
  return collapseThreadGroups(
    groups,
    input.collapsedGroups,
    ({ key }) => key === input.routeThreadKey || drafts.get(key)?.open === true,
  ).flatMap((group, index): SidebarListItem[] => {
    const shown = new Set(group.threads.map(({ key }) => key));
    const hidden = groups[index]!.threads.filter(({ key }) => !shown.has(key));
    return [
      {
        kind: "group",
        key: group.key,
        label: group.label,
        projectKey: group.projectKey,
        environmentId: group.environmentId,
        count: group.count,
        collapsed: group.collapsed,
        attention: threadsAttention(hidden.flatMap(({ key }) => threads.get(key) ?? [])),
      },
      ...group.threads.map(({ key }): SidebarListItem => {
        const draft = drafts.get(key);
        return draft ? draftItem(draft) : { kind: "thread", key, section: "active" };
      }),
    ];
  });
}

/** What needs the user, in one list or in groups, then the Working shelf. */
export function buildSidebarInboxItems(
  input: SidebarInboxInput,
  resolve: MessageResolver = mSource,
): SidebarListItem[] {
  return [
    ...(input.grouping === null
      ? [...input.drafts.map(draftItem), ...rowsOf(input.active, "active", input.threadGroupLayout)]
      : // Someone made a thread group, so it stays whole above the automatic groups, and so does a
        // captain.
        [
          ...rowsOf(
            input.active.filter((thread) => thread.group || thread.captain),
            "active",
            input.threadGroupLayout,
          ),
          ...groupedInboxItems(
            { ...input, active: input.active.filter((thread) => !thread.group && !thread.captain) },
            input.grouping,
            resolve,
          ),
        ]),
    ...(input.working.length === 0
      ? []
      : [
          { kind: "marker", marker: "working-header" } as const,
          ...rowsOf(input.visibleWorking, "working", input.threadGroupLayout),
        ]),
  ];
}

export function buildSidebarListItems(input: {
  readonly hasThreads: boolean;
  readonly pinned: readonly ListedThread[];
  readonly snoozed: readonly ListedThread[];
  /** Every snoozed thread, also while the shelf is folded. */
  readonly snoozedCount: number;
  readonly done: readonly ListedThread[];
  readonly inboxItems: readonly SidebarListItem[];
  readonly threadGroupLayout: SidebarThreadGroupLayout;
}): readonly SidebarListItem[] {
  const layout = input.threadGroupLayout;
  const inbox: SidebarListItem[] = [
    { kind: "marker", marker: "active-header" },
    { kind: "marker", marker: "active-placeholder" },
    ...input.inboxItems,
  ];
  if (!input.hasThreads) return inbox;
  return [
    { kind: "marker", marker: "pinned-header" },
    ...rowsOf(input.pinned, "pinned", layout),
    ...inbox,
    ...(input.snoozedCount > 0
      ? [
          { kind: "marker", marker: "snoozed-header" } as const,
          ...rowsOf(input.snoozed, "snoozed", layout),
        ]
      : []),
    { kind: "marker", marker: "done-header" },
    { kind: "marker", marker: "done-placeholder" },
    ...rowsOf(input.done, "done", layout),
  ];
}

export function sidebarListLayoutKey(items: readonly SidebarListItem[]): string {
  return JSON.stringify(
    items.map((item) => [
      sidebarListItemId(item),
      item.kind === "thread"
        ? [item.section, item.threadGroup ?? null, item.hidden ?? false, item.captain ?? false]
        : item.kind === "thread-group"
          ? item.section
          : item.kind === "group"
            ? [item.label, item.collapsed, item.count, item.attention]
            : "",
    ]),
  );
}

export function previewDraggedInbox(
  input: SidebarInboxInput & {
    readonly drag: {
      readonly activeKey: string;
      readonly activeSection: SidebarSection;
      readonly occurredAt: string;
    } | null;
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
  const { activeSection } = input.drag;
  const returned = applySidebarThreadDrop(dragged, "active", input.drag.occurredAt);
  // Outside its group, a thread from Pinned or Active leaves it. One from a shelf keeps it.
  const returning =
    activeSection === "pinned" || activeSection === "active"
      ? { ...returned, group: null }
      : returned;
  const returningIsWorking = !returning.captain && isThreadWorking(returning);
  return {
    // Ungrouped, an idle thread lands among the Active rows where it is dropped.
    active:
      input.grouping === null && !returningIsWorking
        ? null
        : buildSidebarInboxItems(
            {
              ...input,
              active: returningIsWorking
                ? active
                : captainsFirst(
                    sortInboxThreadsByReturn([...active, returning], input.inboxReturnAt),
                    true,
                  ),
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
