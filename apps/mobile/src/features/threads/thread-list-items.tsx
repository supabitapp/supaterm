import * as Atom from "effect/reactivity/Atom";
import { scopedProjectKey } from "@supaterm/client-runtime/environment";
import { addMessageReference } from "../../state/messageReference";
import { deliveryNotice } from "@supaterm/client-runtime/thread-outbox";
import { useNavigation } from "@react-navigation/native";
import {
  threadCanChangeProject,
  threadCanStartHandoff,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  threadGroupPinnable,
  threadGroupProjectIcons,
  type ThreadGroupDestination,
} from "@supaterm/client-runtime/state/thread-groups";

import * as Dialog from "../../components/ui/Dialog";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_GROUP_INSETS,
  THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY,
  THREAD_LIST_SIDEBAR_ROW_STYLE,
  THREAD_LIST_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_SCREEN_INSET_CLASS_NAME,
  THREAD_LIST_SIDEBAR_INSET_CLASS_NAME,
  selectedThreadRowColors,
  getThreadListNewBranchMenuTitle,
  getThreadListRowAppearance,
} from "./thread-list-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import {
  captainRequestThreadsAtom,
  environmentThreadShells,
  staleThreadRowEnvironmentIdsAtom,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { isEnvironmentConnected } from "@supaterm/client-runtime/connection";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@supaterm/client-runtime/state/thread-search";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind, ScopedProjectRef } from "@supaterm/contracts/environment";
import type { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import {
  isThreadStarting,
  resolveThreadListDurationStartedAt,
} from "@supaterm/client-runtime/state/thread-timing";
import {
  hasUnseenCompletion,
  isThreadRowConnectionStatus,
  resolveThreadRowShownStatus,
  threadRowStandsOut,
  type ThreadAttention,
  type ThreadRowStatus as ThreadStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import {
  canSnooze,
  resolveSnoozePresets,
  type SnoozePreset,
} from "@supaterm/client-runtime/state/thread-snooze";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  sameProjects,
  type ProjectDisplayLookups,
} from "@supaterm/client-runtime/state/project-grouping";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type { SnoozePresetSetting } from "@supaterm/contracts/settings";
import { canMarkThreadUnread } from "@supaterm/client-runtime/state/thread-selection";
import { threadChipCopyTarget } from "@supaterm/client-runtime/thread-reference";
import type { MenuAction } from "@react-native-menu/menu";
import {
  COMPACT_THREAD_ROW_LAYOUT,
  resolveSidebarRowLines,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@supaterm/client-runtime/thread-row-layout";
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type TextLayoutEvent,
} from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { environmentPresentations } from "../../state/presentation";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/environmentMachineSymbols";
import { STATUS_ICON_SIZE, ThreadStatusGlyph } from "./ThreadStatusGlyph";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ThreadGroupIcon } from "./ThreadGroupEditSheet";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ProviderInstanceIcon, providerInstanceNameLabel } from "../../components/ProviderIcon";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useControlTheme } from "../../components/ui/useControlTheme";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  pendingDraftBranchNeedsRefs,
  resolvePendingDraftBranch,
} from "../../state/pending-new-tasks-model";
import { useBranches } from "../../state/queries";
import { useNewTaskProjectDefaults } from "./use-new-task-project-defaults";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useLaunchFresh } from "../../state/launch-fresh";
import { useThreadPr } from "../../state/use-thread-pr";
import { useThreadHasUnsentDraft } from "../../state/use-thread-has-unsent-draft";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { ThreadSwipeable, type ThreadSwipeAccessibility } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { useCanMoveThreadWorkspace } from "./useThreadWorkspace";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import {
  addThreadToNewGroup,
  joinThreadGroup,
  removeThreadFromGroup,
  runThreadGroupHeadingAction,
  ungroupThreadGroup,
  type ThreadGroupHeadingActions,
  type ThreadGroupHeadingChoice,
} from "./threadGroupActions";
import { resolveThreadPreviousProviders } from "@supaterm/client-runtime/state/models";
import {
  captainMenuState,
  captainMoveMenu,
  captainOfMenu,
  captainRowLine,
  captainRowStatus,
  captainsFor,
  captainWork,
  type CaptainWorker,
  linkedCaptainOf,
  withCaptainRequests,
} from "@supaterm/client-runtime/state/captain";
import {
  availableCaptainsAtom,
  captainClaimEnvironmentsAtom,
  moveGroupToCaptain,
  moveThreadToCaptain,
  setThreadCaptain,
  useGroupCaptains,
} from "./threadCaptainActions";
import { threadCanArchive } from "../home/threadArchive";
import {
  type ThreadListGroupHeading,
  threadListShowMoreAccessibilityLabel,
  resolveThreadListSnoozeGateExpiryMs,
  resolveThreadListSnoozeMenuSelection,
  resolveThreadListSwipeActions,
  resolveThreadSwipeButtons,
  layoutThreadListRowMenuActions,
  threadListMinute,
  threadListRowAccessibilityLabel,
} from "./threadList";
import type { ThreadSwipePreferences } from "../../lib/threadSwipePreferences";
import { QueuedMessageIcon } from "./queued-message-icon";
import { UnsentDraftIcon } from "./unsent-draft-icon";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import {
  ThreadHostPressureIcon,
  showThreadHostPressureNote,
  useThreadHostPressureNote,
} from "./ThreadHostPressureIcon";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { THREAD_LIST_MOTION_DURATION } from "./thread-list-motion";
import { ThreadListWorkingDuration } from "./thread-list-working-status";
import { resolveThreadListRowStatusLabel } from "./thread-list-row-status";
import { msg, useGT, useMessages, plural, part, type Msg } from "gt-react-native";

/**
 * Thread List v2 renders one flat native list: rich edge-to-edge rows for
 * active work and a receded done tail, all with native swipe and
 * long-press actions. State reads through colored status labels and text
 * hierarchy rather than card fills.
 */

/** A row whose environment is checking in, so its content can be out of date. */
const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;

const NO_REQUEST_THREADS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);
const NO_CAPTAIN_WORKERS_ATOM = Atom.make<ReadonlyArray<CaptainWorker>>([]);

type UnresolvedMenuAction = Omit<MenuAction, "title"> & { readonly title: string | Msg };

const MARK_DONE_MENU_ACTION: UnresolvedMenuAction = {
  id: "mark-done",
  title: msg("Mark as Done"),
  image: "checkmark",
};

const CARD_MENU_ACTIONS: UnresolvedMenuAction[] = [
  MARK_DONE_MENU_ACTION,
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SLIM_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "reopen",
    title: msg({ context: "verb, thread action" })`Reopen`,
    image: "arrow.uturn.backward",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SNOOZED_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "unsnooze", title: msg("Wake thread"), image: "clock" },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

// Archive is available before the environment config loads.
const LEGACY_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "archive",
    title: msg({ context: "verb, thread action" })`Archive`,
    image: "archivebox",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SIDEBAR_ROW_RADIUS = 12;
const ONE_LINE_ROW_CLASS_NAME = "min-h-[44px] justify-center android:min-h-[48px]";

const isOneLineLayout = (layout: SidebarRowLayout) =>
  layout.middle.length === 0 && layout.bottom.length === 0;

export type ThreadRowStatusValue =
  | { readonly kind: "woke"; readonly onDismiss: () => void }
  | {
      readonly kind: "status";
      readonly status: ThreadStatus | "snoozed";
      /** Shown before the icon, such as when a snoozed thread wakes. */
      readonly label?: string | undefined;
      /** When the timer before the icon started, or null for no timer. */
      readonly timerStartedAt?: string | null;
    };

/** What ends a thread row in its time's place, shared by the list and the Thread rows preview. */
export function ThreadRowStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly selected: boolean;
  readonly textClassName: string;
  readonly value: ThreadRowStatusValue;
}) {
  const gt = useGT();
  const { selected, value } = props;
  if (value.kind === "woke") {
    return (
      <Pressable
        className="-m-3.5 p-3.5"
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss Woke notification`}
        onPress={value.onDismiss}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <ThreadStatusGlyph status="woke" selected={selected} />
      </Pressable>
    );
  }
  const textClassName = cn("text-xs tabular-nums", props.textClassName);
  return (
    <View className="flex-row items-center gap-1.5">
      {value.label ? (
        <Text className={textClassName} numberOfLines={1}>
          {value.label}
        </Text>
      ) : null}
      {value.timerStartedAt ? (
        <ThreadListWorkingDuration
          className={textClassName}
          environmentId={props.environmentId}
          startedAt={value.timerStartedAt}
        />
      ) : null}
      <ThreadStatusGlyph status={value.status} selected={selected} />
    </View>
  );
}

function ThreadListSection(props: {
  readonly label: string;
  readonly count: number;
  readonly icon?: ReactNode;
  /** Shown before the chevron. */
  readonly accessory?: ReactNode;
  readonly pane: "screen" | "sidebar";
  /** For a label that recedes behind the rows under it. */
  readonly quiet?: boolean;
  readonly shelf?: boolean;
  readonly expanded: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly accessibilityLabel: string;
  readonly accessibilityHint: string;
}) {
  const sidebarPane = props.pane === "sidebar";
  return (
    <Pressable
      accessibilityHint={props.accessibilityHint}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, expanded: props.expanded }}
      className={cn(
        "min-h-[44px] flex-row items-center gap-2 android:min-h-[48px]",
        props.shelf && "pt-3",
        sidebarPane ? THREAD_LIST_SIDEBAR_INSET_CLASS_NAME : THREAD_LIST_SCREEN_INSET_CLASS_NAME,
        sidebarPane && "ios:pr-[10px]",
      )}
      disabled={props.disabled}
      onPress={props.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {props.icon}
      <Text
        className={cn(
          "shrink text-xs",
          !props.quiet && "font-supaterm-medium",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary",
        )}
        numberOfLines={1}
      >
        {props.label}
      </Text>
      <Text
        className={cn(
          "flex-1 text-xs tabular-nums",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-tertiary",
        )}
      >
        {props.count.toLocaleString()}
      </Text>
      {props.accessory}
      <DisclosureChevron
        expanded={props.expanded}
        collapsedDirection="right"
        duration={THREAD_LIST_MOTION_DURATION}
        size={12}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
      />
    </Pressable>
  );
}

type ThreadListShelfHeaderProps = {
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane: "screen" | "sidebar";
};

const TRIAGE_MENU_ACTION_IDS = new Set(["select", "mark-done", "snooze", "reopen", "unsnooze"]);

const SHELF_COPY = {
  active: {
    label: msg({
      context: "thread list section: threads that finished, failed, or wait for the user",
    })`Needs you`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} thread needs you`, other: part`${{ count }} threads need you` })}`,
    collapse: msg("Collapses the threads that need you."),
    expand: msg("Expands the threads that need you."),
  },
  pinned: {
    label: msg({ context: "thread list section" })`Pinned`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} pinned thread`, other: part`${{ count }} pinned threads` })}`,
    collapse: msg("Collapses the pinned threads."),
    expand: msg("Expands the pinned threads."),
  },
  working: {
    label: msg({ context: "thread list section" })`Working`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} working thread`, other: part`${{ count }} working threads` })}`,
    collapse: msg("Collapses the working threads."),
    expand: msg("Expands the working threads."),
  },
  snoozed: {
    label: msg({ context: "thread list section" })`Snoozed`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} snoozed thread`, other: part`${{ count }} snoozed threads` })}`,
    collapse: msg("Collapses the snoozed threads."),
    expand: msg("Expands the snoozed threads."),
  },
  done: {
    label: msg({ context: "thread list section" })`Done`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} done thread`, other: part`${{ count }} done threads` })}`,
    collapse: msg("Collapses the done threads."),
    expand: msg("Expands the done threads."),
  },
} as const;

function ThreadListShelfHeader(
  props: ThreadListShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  return (
    <ThreadListSection
      label={label}
      count={props.count}
      pane={props.pane}
      shelf
      quiet={props.kind !== "active"}
      expanded={props.expanded}
      disabled={props.disabled}
      onToggle={props.onToggle}
      accessibilityLabel={m(copy.count({ count: props.count }))}
      accessibilityHint={m(props.expanded ? copy.collapse : copy.expand)}
    />
  );
}

/** Ends the Pinned section where no Needs you heading follows it. */
export function ThreadListDivider(props: { readonly pane: "screen" | "sidebar" }) {
  const sidebarPane = props.pane === "sidebar";
  return (
    <View
      className={cn(
        "my-1.5",
        sidebarPane ? THREAD_LIST_SIDEBAR_INSET_CLASS_NAME : THREAD_LIST_SCREEN_INSET_CLASS_NAME,
      )}
    >
      <View className={cn("h-px", sidebarPane ? "bg-drawer-foreground/10" : "bg-foreground/10")} />
    </View>
  );
}

export const ThreadListGroupHeader = memo(function ThreadListGroupHeader(props: {
  readonly groupKey: string;
  readonly label: string;
  readonly project: EnvironmentProject | null;
  readonly machine: EnvironmentMachineKind | null;
  readonly count: number;
  /** What the threads it hides want from the user. */
  readonly attention: readonly ThreadAttention[];
  readonly expanded: boolean;
  readonly disabled?: boolean;
  readonly onToggle: (groupKey: string) => void;
  readonly pane: "screen" | "sidebar";
}) {
  const gt = useGT();
  const m = useMessages();
  const { projectIconSize } = useThreadRowMetrics();
  const { attention, groupKey, machine, onToggle, project } = props;
  return (
    <ThreadListSection
      label={props.label}
      count={props.count}
      icon={
        project ? (
          <ProjectFavicon
            environmentId={project.environmentId}
            faviconPath={project.faviconPath}
            projectIcon={project.projectIcon}
            size={projectIconSize}
            projectTitle={project.title}
            workspaceRoot={project.workspaceRoot}
          />
        ) : machine ? (
          <SymbolView
            name={ENVIRONMENT_MACHINE_SYMBOLS[machine]}
            size={projectIconSize}
            tintColorClassName={
              props.pane === "sidebar"
                ? "accent-drawer-foreground-muted"
                : "accent-foreground-muted"
            }
            type="monochrome"
          />
        ) : undefined
      }
      pane={props.pane}
      accessory={attention.map((status) => (
        <ThreadStatusGlyph key={status} status={status} />
      ))}
      expanded={props.expanded}
      disabled={props.disabled}
      onToggle={() => onToggle(groupKey)}
      accessibilityLabel={[
        gt`${{ label: props.label }}, ${plural({ count: props.count }, { one: part`${{ count: props.count }} thread`, other: part`${{ count: props.count }} threads` })}`,
        ...attention.map((status) =>
          resolveThreadListRowStatusLabel({ status, isUnread: true, goalActive: false }, m),
        ),
      ].join(", ")}
      accessibilityHint={
        props.expanded
          ? gt`Collapses the ${{ label: props.label }} threads.`
          : gt`Expands the ${{ label: props.label }} threads.`
      }
    />
  );
});

const GROUP_RAIL_OVERHANG = 24;
const GROUP_RAIL_RADIUS = 5;
const SELECTION_CHECKBOX_SIZE = 22;

interface ThreadGroupRailStyle {
  readonly active: boolean;
  readonly sidebarPane: boolean;
}

function ThreadGroupRail(
  props: ThreadGroupRailStyle & {
    readonly metrics: ThreadRowMetrics;
    readonly segment: "heading" | "through" | "branch" | "end";
    readonly first?: boolean;
    readonly last?: boolean;
  },
) {
  const color = props.sidebarPane ? "border-drawer-foreground" : "border-foreground";
  const opacity =
    useControlTheme().colorScheme === "dark"
      ? { idle: 0.2, active: 0.4 }
      : THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY;
  const heading = props.segment === "heading";
  const overhang = props.first ? GROUP_RAIL_OVERHANG : 0;
  const elbowHeight = overhang + (props.metrics.titleLineHeight + 1) / 2;
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      className={cn(
        "absolute w-[12px]",
        heading ? "mt-[10px]" : "left-0",
        heading && !props.sidebarPane && THREAD_LIST_GROUP_INSETS.railClassName,
      )}
      style={{
        ...(heading && props.sidebarPane
          ? { left: THREAD_LIST_SIDEBAR_ROW_STYLE.paddingHorizontal }
          : {}),
        marginLeft: (props.metrics.projectIconSize - 1) / 2,
        top: heading ? "50%" : -overhang,
        bottom: props.last ? -GROUP_RAIL_OVERHANG : 0,
        opacity: props.active ? opacity.active : opacity.idle,
      }}
    >
      {props.segment !== "end" ? (
        <View
          className={cn("absolute bottom-0 left-0 border-l", color)}
          style={{ top: props.segment === "branch" ? elbowHeight - GROUP_RAIL_RADIUS : 0 }}
        />
      ) : null}
      {props.segment === "branch" || props.segment === "end" ? (
        <View
          className={cn("border-b border-l", color)}
          style={{ height: elbowHeight, borderBottomLeftRadius: GROUP_RAIL_RADIUS }}
        />
      ) : null}
    </View>
  );
}

const GROUP_MENU_ACTION_IDS = {
  newThread: "group:new-thread",
  edit: "group:edit",
  ungroup: "group:ungroup",
  pin: "group:pin",
  done: "group:done",
  wake: "group:wake",
  snooze: "group:snooze",
} as const;

export const ThreadListThreadGroupHeader = memo(function ThreadListThreadGroupHeader(props: {
  readonly heading: ThreadListGroupHeading;
  readonly rowLayout: SidebarRowLayout;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly projectDisplay: ProjectDisplayLookups;
  readonly projectIconFallbacksByKey: ReadonlyMap<string, readonly EnvironmentProject[]>;
  readonly sharedWakeLabelText: string | undefined;
  readonly canEdit: boolean;
  /** Every machine under the heading supports pinning and lets this connection change threads. */
  readonly canPin: boolean;
  /** Every machine under the heading supports Done and snoozing and lets this connection triage. */
  readonly canTriage: boolean;
  /** The snooze choices of the heading's first machine. */
  readonly snoozePresets: ReadonlyArray<SnoozePreset> | undefined;
  readonly snoozePresetSettings: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly actions: ThreadGroupHeadingActions;
  /** The projects and machines a new thread in the group can start in. */
  readonly newThreadDestinations: ReadonlyArray<ThreadGroupDestination>;
  readonly onNewThreadInGroup: (group: ThreadGroup, projectRef: ScopedProjectRef) => void;
  readonly pane?: "screen" | "sidebar";
  readonly onToggle: (heading: ThreadListGroupHeading) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { heading } = props;
  const navigation = useNavigation();
  const metrics = useThreadRowMetrics();
  const [headingWidth, setHeadingWidth] = useState(0);
  const headingWidthInIcons = headingWidth / metrics.projectIconSize;
  const projectIcons =
    props.rowLayout === COMPACT_THREAD_ROW_LAYOUT
      ? threadGroupProjectIcons(
          heading,
          props.projectByKey,
          props.projectIconFallbacksByKey,
          props.projectDisplay,
          headingWidthInIcons < 7 ? 1 : undefined,
        )
      : null;
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const sidebarPane = props.pane === "sidebar";
  const stackBackground = sidebarPane ? "bg-drawer" : "bg-screen";
  const iconOverlap = Math.round(metrics.projectIconSize / 5);
  const mutedText = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const mutedTint = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";
  const standsOut =
    heading.active ||
    (heading.status !== null && heading.status !== "working" && heading.status !== "waiting");
  const showsMembers = !heading.collapsed || heading.active;
  const countLabel = `${heading.count}${heading.partial ? "+" : ""}`;
  const pullRequestLabel = `${heading.pullRequestCount}${heading.partial ? "+" : ""}`;
  const done = heading.section === "done";
  const snoozed = heading.section === "snoozed";
  const pinned = heading.section === "pinned";
  const destinations = props.newThreadDestinations;
  const newThreadTitle = gt`New thread in group`;
  const captains = useGroupCaptains(heading.threadKeys);
  const captainMove = props.canEdit ? captainMoveMenu(captains, m) : null;
  const menuActions: MenuAction[] = [
    destinations.length > 1
      ? {
          id: GROUP_MENU_ACTION_IDS.newThread,
          title: newThreadTitle,
          image: "square.and.pencil",
          subactions: destinations.map(({ projectRef, projectLabel, environmentLabel }) => ({
            id: `${GROUP_MENU_ACTION_IDS.newThread}:${scopedProjectKey(projectRef)}`,
            title: projectLabel,
            ...(environmentLabel ? { subtitle: environmentLabel } : {}),
          })),
        }
      : {
          id: `${GROUP_MENU_ACTION_IDS.newThread}:${destinations[0] ? scopedProjectKey(destinations[0].projectRef) : ""}`,
          title: newThreadTitle,
          image: "square.and.pencil",
          attributes: { disabled: destinations.length === 0 },
        },
    ...(threadGroupPinnable(heading.section)
      ? [
          {
            id: GROUP_MENU_ACTION_IDS.pin,
            title: pinned ? gt`Unpin group` : gt`Pin group`,
            image: pinned ? "pin.slash" : "pin",
            attributes: { disabled: !props.canPin },
          } satisfies MenuAction,
        ]
      : []),
    {
      id: GROUP_MENU_ACTION_IDS.done,
      title: done ? gt`Reopen group` : gt`Mark group as Done`,
      image: done ? "arrow.uturn.backward" : "checkmark",
      attributes: { disabled: !props.canTriage },
    },
    snoozed
      ? {
          id: GROUP_MENU_ACTION_IDS.wake,
          title: gt`Wake group`,
          image: "clock",
          attributes: { disabled: !props.canTriage },
        }
      : {
          id: GROUP_MENU_ACTION_IDS.snooze,
          title: gt`Snooze group`,
          image: "clock",
          attributes: { disabled: !props.canTriage },
          // Native submenus do not inherit the parent's disabled state.
          subactions: [
            ...(props.snoozePresets ?? []).map((preset) => ({
              id: `snooze:${preset.id}`,
              title: preset.label,
              subtitle: preset.whenLabel,
              attributes: { disabled: !props.canTriage },
            })),
            {
              id: "snooze:custom",
              title: gt({ context: "custom snooze time" })`Custom…`,
              attributes: { disabled: !props.canTriage },
            },
          ],
        },
    ...(captainMove === null
      ? []
      : [
          {
            id: captainMove.id,
            title: captainMove.title,
            image: "square.stack.3d.up",
            ...(captainMove.choices.length === 0 ? {} : { subactions: [...captainMove.choices] }),
          } satisfies MenuAction,
        ]),
    {
      id: GROUP_MENU_ACTION_IDS.edit,
      title: gt`Edit group`,
      image: "pencil",
      attributes: { disabled: !props.canEdit },
    },
    {
      id: GROUP_MENU_ACTION_IDS.ungroup,
      title: gt`Ungroup threads`,
      image: "list.bullet.indent",
      attributes: { disabled: !props.canEdit, destructive: true },
    },
  ];
  const run = (choice: ThreadGroupHeadingChoice) =>
    runThreadGroupHeadingAction(heading, choice, props.actions, m);
  const onMenuAction = ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
    const { event } = nativeEvent;
    if (event.startsWith(`${GROUP_MENU_ACTION_IDS.newThread}:`)) {
      // A queued selection can arrive after the destinations change: look the project up, not a row.
      const key = event.slice(GROUP_MENU_ACTION_IDS.newThread.length + 1);
      const destination = destinations.find((entry) => scopedProjectKey(entry.projectRef) === key);
      if (destination) props.onNewThreadInGroup(heading.group, destination.projectRef);
      return;
    }
    const captain = captainOfMenu(event, captains);
    if (captain && props.canEdit) {
      moveGroupToCaptain(heading.threadKeys, captain, m);
      return;
    }
    if (event === GROUP_MENU_ACTION_IDS.edit && props.canEdit)
      navigation.navigate("ThreadGroupEdit", heading.group);
    if (event === GROUP_MENU_ACTION_IDS.ungroup && props.canEdit)
      ungroupThreadGroup(heading.group, m);
    if (event === GROUP_MENU_ACTION_IDS.pin && props.canPin) run("pin");
    if (!props.canTriage) return;
    if (event === GROUP_MENU_ACTION_IDS.done) run("mark-done");
    if (event === GROUP_MENU_ACTION_IDS.wake) run("wake");
    if (event === "snooze:custom") {
      setCustomSnoozeOpen(true);
      return;
    }
    const selection = resolveThreadListSnoozeMenuSelection(
      {
        event,
        displayedPresets: props.snoozePresets ?? [],
        now: new Date(),
        presets: props.snoozePresetSettings,
      },
      m,
    );
    if (selection._tag === "selected") run({ snoozedUntil: selection.preset.snoozedUntil });
    else if (selection._tag === "expired") {
      Dialog.alert(
        gt`Could not snooze group`,
        gt`That snooze time has passed. Choose another time.`,
      );
    }
  };
  const accessibilityLabel = [
    heading.group.name,
    ...(projectIcons ? [projectIcons.label] : []),
    gt`${plural(
      { count: heading.count },
      {
        one: part`${{ shown: countLabel }} thread`,
        other: part`${{ shown: countLabel }} threads`,
      },
    )}`,
    ...(heading.status
      ? [
          resolveThreadListRowStatusLabel(
            { status: heading.status, isUnread: true, goalActive: false },
            m,
          ),
        ]
      : []),
    ...(props.sharedWakeLabelText ? [props.sharedWakeLabelText] : []),
    ...(heading.pullRequestCount > 0 ? [gt`Pull requests: ${{ count: pullRequestLabel }}`] : []),
  ].join(", ");
  return (
    <View
      className={cn(
        "flex-row items-center",
        !sidebarPane && THREAD_LIST_GROUP_INSETS.headingClassName,
      )}
      style={{
        marginLeft: THREAD_LIST_GROUP_INSETS.marginLeft,
        ...(sidebarPane ? { paddingLeft: THREAD_LIST_SIDEBAR_ROW_STYLE.paddingHorizontal } : {}),
      }}
    >
      {showsMembers ? (
        <ThreadGroupRail
          segment="heading"
          active={heading.active}
          sidebarPane={sidebarPane}
          metrics={metrics}
        />
      ) : null}
      <Menu
        accessibilityLabel={accessibilityLabel}
        actions={menuActions}
        style={{ minWidth: 0, flex: 1 }}
        onPressAction={onMenuAction}
        shouldOpenOnLongPress
      >
        <Pressable
          accessibilityHint={
            heading.collapsed ? gt`Shows the group's threads.` : gt`Hides the group's threads.`
          }
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          accessibilityState={{ expanded: !heading.collapsed }}
          className="min-h-[44px] flex-row items-center gap-2 pr-1 android:min-h-[48px]"
          onPress={() => props.onToggle(heading)}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <View style={{ width: metrics.projectIconSize, alignItems: "center" }}>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName={mutedTint}
              type="monochrome"
              style={{ transform: [{ rotate: heading.collapsed ? "-90deg" : "0deg" }] }}
            />
          </View>
          {heading.group.icon ? (
            <ThreadGroupIcon icon={heading.group.icon} size={metrics.projectIconSize} />
          ) : null}
          <View
            className="min-w-0 flex-1 flex-row items-center gap-2"
            onLayout={(event) => setHeadingWidth(event.nativeEvent.layout.width)}
          >
            {projectIcons && headingWidthInIcons >= 4 ? (
              <View className="flex-row items-center">
                {projectIcons.icons.map(({ key, project, fallbackProjects }, index) => (
                  <View
                    key={key}
                    className={index > 0 ? stackBackground : undefined}
                    style={
                      index > 0
                        ? {
                            marginStart: -iconOverlap,
                            borderRadius: metrics.projectIconSize / 4 + 1,
                            padding: 1,
                          }
                        : undefined
                    }
                  >
                    <ProjectFavicon
                      environmentId={project.environmentId}
                      faviconPath={project.faviconPath}
                      projectIcon={project.projectIcon}
                      size={metrics.projectIconSize}
                      projectTitle={project.title}
                      workspaceRoot={project.workspaceRoot}
                      fallbackProjects={fallbackProjects}
                    />
                  </View>
                ))}
                {projectIcons.remaining > 0 ? (
                  <Text className={cn("ms-1 text-xs tabular-nums", mutedText)}>
                    +{projectIcons.remaining}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <Text
              className={cn(
                "min-w-0 flex-1 text-sm font-supaterm-medium",
                standsOut ? "text-foreground" : mutedText,
              )}
              numberOfLines={1}
            >
              {heading.group.name}
            </Text>
          </View>
          {heading.status ? <ThreadStatusGlyph status={heading.status} /> : null}
          {props.sharedWakeLabelText ? (
            <View className="shrink-0 flex-row items-center gap-1">
              <SymbolView
                name="clock"
                size={11}
                tintColorClassName="accent-adaptive-sky-600-400"
                type="monochrome"
              />
              <Text className="text-xs text-adaptive-sky-600-400" numberOfLines={1}>
                {props.sharedWakeLabelText}
              </Text>
            </View>
          ) : null}
          {heading.pullRequestCount > 0 ? (
            <View className="shrink-0 flex-row items-center gap-0.5">
              <SymbolView
                name={PullRequestGlyph.pullRequest}
                size={11}
                tintColorClassName={mutedTint}
              />
              <Text className={cn("text-xs tabular-nums", mutedText)}>{pullRequestLabel}</Text>
            </View>
          ) : null}
          <Text className={cn("min-w-3 text-center text-xs tabular-nums", mutedText)}>
            {countLabel}
          </Text>
        </Pressable>
      </Menu>
      <Menu
        accessible
        accessibilityLabel={gt`Group actions for ${{ name: heading.group.name }}`}
        accessibilityRole="button"
        actions={menuActions}
        style={{ marginRight: THREAD_LIST_GROUP_INSETS.menuMarginRight[props.pane ?? "screen"] }}
        onPressAction={onMenuAction}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="size-[44px] items-center justify-center android:size-[48px]"
        >
          <SymbolView name="ellipsis" size={14} tintColorClassName={mutedTint} type="monochrome" />
        </View>
      </Menu>
      {customSnoozeOpen ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeOpen(false)}
          onSnooze={(snoozedUntil) => run({ snoozedUntil })}
        />
      ) : null}
    </View>
  );
});

export const ThreadListPinnedShelfHeader = memo(function ThreadListPinnedShelfHeader(
  props: ThreadListShelfHeaderProps,
) {
  return <ThreadListShelfHeader {...props} kind="pinned" />;
});

export const ThreadListActiveShelfHeader = memo(function ThreadListActiveShelfHeader(
  props: ThreadListShelfHeaderProps,
) {
  return <ThreadListShelfHeader {...props} kind="active" />;
});

export const ThreadListWorkingShelfHeader = memo(function ThreadListWorkingShelfHeader(
  props: ThreadListShelfHeaderProps,
) {
  return <ThreadListShelfHeader {...props} kind="working" />;
});

export const ThreadListSnoozedShelfHeader = memo(function ThreadListSnoozedShelfHeader(
  props: ThreadListShelfHeaderProps,
) {
  return <ThreadListShelfHeader {...props} kind="snoozed" />;
});

export const ThreadListDoneShelfHeader = memo(function ThreadListDoneShelfHeader(
  props: ThreadListShelfHeaderProps,
) {
  return <ThreadListShelfHeader {...props} kind="done" />;
});

export const ThreadListShowMoreRow = memo(function ThreadListShowMoreRow(props: {
  readonly pane: "screen" | "sidebar";
  readonly hiddenCount: number;
  /** Older done threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const label =
    props.state === "loading"
      ? gt({ context: "older threads are loading" })`Loading`
      : props.state === "failed"
        ? gt`Could not load older threads. Retry`
        : gt`${plural(
            { count: props.hiddenCount },
            {
              one: part`Show more (${{ count: props.hiddenCount }} Done hidden)`,
              other: part`Show more (${{ count: props.hiddenCount }} Done hidden)`,
            },
          )}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.state === undefined
          ? threadListShowMoreAccessibilityLabel(props.hiddenCount, messages)
          : label
      }
      disabled={props.state === "loading"}
      onPress={props.onPress}
      className="mx-4 mt-2 items-center rounded-lg border border-dashed border-border py-2.5"
      style={({ pressed }) => ({ minHeight: 44, opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        className={
          props.pane === "sidebar"
            ? "text-xs font-supaterm-medium text-drawer-foreground-muted"
            : "text-xs font-supaterm-medium text-foreground-muted"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
});

const PENDING_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const DRAFT_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, discards the draft" })`Discard`,
    image: "trash",
    attributes: { destructive: true },
  },
];

// Fallback lists are rebuilt whenever any project changes; their projects are not.
function rowPropsEqual<
  TProps extends { readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined },
>(left: TProps, right: TProps) {
  const keys = Object.keys(left) as Array<keyof TProps>;
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.hasOwn(right, key) &&
        (key === "projectIconFallbacks"
          ? sameProjects(left.projectIconFallbacks, right.projectIconFallbacks)
          : Object.is(left[key], right[key])),
    )
  );
}

/**
 * Unsent work reads like the thread row it will become. "Sends on reconnect" stays uncolored
 * because nothing is asked of the user; red "Not sent" and the amber pen of a draft both mark
 * work waiting on the user.
 */
export const ThreadListPendingRow = memo(function ThreadListPendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly rowLayout: SidebarRowLayout;
  readonly selected?: boolean;
  readonly project: EnvironmentProject | null;
  readonly projectDisplayName: string | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane: "screen" | "sidebar";
  /** Off under a project, whose heading already shows the icon. */
  readonly showProjectIcon: boolean;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly fullSwipeWidth?: number;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { pendingTask, rowLayout, onSelectPendingTask, onDeletePendingTask } = props;
  const { width: windowWidth } = useWindowDimensions();
  const metrics = useThreadRowMetrics();
  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected ?? false;
  const rowAppearance = getThreadListRowAppearance(theme, sidebarPane, selected);
  const isDraft = pendingTask.kind === "draft";
  const projectCwd = props.project?.workspaceRoot || null;
  // Drafts only; the reads are shared per-project atoms, and queued rows skip them.
  const fresh = useLaunchFresh(isDraft);
  const projectDefaults = useNewTaskProjectDefaults(isDraft ? props.project : null, fresh);
  const draftDefaults = {
    canChooseWorkspace: !projectDefaults.isScratch,
    defaultMode: projectDefaults.defaultWorkspaceMode,
    defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
  };
  const draftBranchRefs = useBranches({
    environmentId: pendingTask.environmentId,
    cwd:
      isDraft && fresh && pendingDraftBranchNeedsRefs(pendingTask.draft, draftDefaults)
        ? projectCwd
        : null,
  });
  const branch = isDraft
    ? resolvePendingDraftBranch({
        draft: pendingTask.draft,
        defaults: draftDefaults,
        isGitRepo: draftBranchRefs.data?.isRepo ?? true,
        branches: draftBranchRefs.data?.refs ?? [],
        projectCwd,
      })
    : pendingTask.branch;
  const handleDelete = useCallback(
    () => onDeletePendingTask(pendingTask),
    [onDeletePendingTask, pendingTask],
  );

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") handleDelete();
    },
    [handleDelete],
  );

  const failed = !isDraft && pendingTask.message.failure !== undefined;
  const rowItemContent: ThreadRowItemContent = {
    environmentId: pendingTask.environmentId,
    title: pendingTask.title,
    titleClassName: cn(
      "text-base",
      failed && "font-supaterm-medium",
      selected
        ? selectedThreadRowColors.foregroundClassName
        : failed
          ? "text-foreground"
          : rowAppearance.mutedForegroundClassName,
    ),
    project: props.showProjectIcon ? props.project : null,
    keepsIconSpace: !props.showProjectIcon,
    projectIconClassName: selected || failed ? undefined : "opacity-60",
    projectDisplayName: props.projectDisplayName,
    projectIconFallbacks: props.projectIconFallbacks,
    branch: branch ?? null,
    issues: undefined,
    pr: null,
    environmentLabel: props.environmentLabel,
    environmentMachine: props.environmentMachine,
    agents: null,
    subagents: 0,
    timeLabel: "",
    metrics,
    tone: {
      text: selected
        ? selectedThreadRowColors.mutedForegroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      icon: selected
        ? selectedThreadRowColors.mutedIconTintClassName
        : rowAppearance.tertiaryIconTintClassName,
      mutedIcon: rowAppearance.mutedIconTintClassName,
      time: selected
        ? selectedThreadRowColors.foregroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      providerSurfaceColor: rowAppearance.providerIconSurfaceColor,
    },
  };
  const oneLine = isOneLineLayout(rowLayout);
  const pendingLabel = isDraft
    ? m(msg("unsent draft"))
    : failed
      ? m(pendingTask.message.unconfirmed ? deliveryNotice.unconfirmed.label : msg("Not sent"))
      : gt`Sends on reconnect`;
  const rowContent = (
    <ThreadRowLines
      content={rowItemContent}
      layout={rowLayout}
      status={
        isDraft ? (
          <SymbolView
            name="square.and.pencil"
            size={STATUS_ICON_SIZE}
            tintColorClassName={
              selected ? selectedThreadRowColors.iconTintClassName : "accent-adaptive-amber-700-300"
            }
            type="monochrome"
          />
        ) : failed ? (
          <ThreadStatusGlyph status="failed" selected={selected} />
        ) : (
          <QueuedMessageIcon selected={selected} />
        )
      }
      belowTitle={
        isDraft || oneLine ? null : (
          <Text
            className={cn(
              "text-xs",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : failed
                  ? "text-danger-foreground"
                  : rowAppearance.tertiaryForegroundClassName,
            )}
          >
            {pendingLabel}
          </Text>
        )
      }
    />
  );

  const accessibilityLabel = `${pendingTask.title}, ${pendingLabel}`;
  const renderRow = (close: () => void, swipe: ThreadSwipeAccessibility) => (
    <Menu
      {...swipe}
      accessibilityLabel={accessibilityLabel}
      actions={(isDraft ? DRAFT_TASK_MENU_ACTIONS : PENDING_TASK_MENU_ACTIONS).map((action) => ({
        ...action,
        title: m(action.title),
      }))}
      onPressAction={(event) => {
        close();
        handleMenuAction(event);
      }}
      shouldOpenOnLongPress
    >
      <RowPressable
        {...swipe}
        accessibilityHint={
          isDraft
            ? gt`Opens the draft in the new task composer.`
            : pendingTask.message.failure !== undefined
              ? pendingTask.message.unconfirmed
                ? m(deliveryNotice.unconfirmed.detail)
                : gt`Not sent. Opens the task to retry.`
              : gt`Sends when the environment reconnects. Opens the task for editing.`
        }
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected ?? false }}
        key={pendingTask.key}
        className={cn(rowAppearance.className, oneLine && ONE_LINE_ROW_CLASS_NAME)}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        onPress={() => {
          close();
          onSelectPendingTask(pendingTask);
        }}
        style={rowAppearance.cardStyle}
      >
        {sidebarPane ? (
          rowContent
        ) : (
          <View>
            <View className={THREAD_LIST_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
          </View>
        )}
      </RowPressable>
    </Menu>
  );
  return (
    <View key={pendingTask.key}>
      <ThreadSwipeable
        activationKey={props.activationKey}
        threadKey={pendingTask.key}
        backgroundColor={theme[sidebarPane ? "--color-drawer" : "--color-screen"]}
        containerStyle={
          sidebarPane ? { borderRadius: SIDEBAR_ROW_RADIUS, overflow: "hidden" } : undefined
        }
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={{
          accessibilityLabel: isDraft
            ? gt`Discard ${{ title: pendingTask.title }}`
            : gt`Delete ${{ title: pendingTask.title }}`,
          icon: "trash",
          label: isDraft
            ? gt({ context: "verb, discards the draft" })`Discard`
            : gt({ context: "verb, thread action" })`Delete`,
          tone: "danger",
          onPress: handleDelete,
        }}
        secondaryAction={null}
        resetKey={pendingTask.key}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={pendingTask.title}
      >
        {renderRow}
      </ThreadSwipeable>
    </View>
  );
}, rowPropsEqual);

export const ThreadListRow = memo(function ThreadListRow(props: {
  readonly messageDraftKey?: string | null;
  /** The row lists under a thread group heading. */
  readonly grouped?: boolean | undefined;
  readonly groupEnd?: boolean | undefined;
  readonly groupActive?: boolean | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: "card" | "slim";
  readonly hasQueuedMessages?: boolean;
  readonly snoozed?: boolean;
  readonly pinned?: boolean;
  readonly wokeAt: string | null;
  readonly snoozeWakeLabelText?: string;
  /** Precomputed per row, not via the list's extraData, so the minute tick re-renders only rows
      whose text moved. Blank while a status label or the wake countdown owns the slot. */
  readonly rowLayout: SidebarRowLayout;
  readonly timeLabel: string;
  /** The list's minute when this row last rendered; the row resolves later minutes itself. */
  readonly snoozePresetMinute: string | undefined;
  /** The thread's machine snooze presets resolved at `snoozePresetMinute`. */
  readonly resolvedSnoozePresets: ReadonlyArray<SnoozePreset> | undefined;
  readonly project: EnvironmentProject | null;
  readonly projectDisplayName: string | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly showProjectIcon?: boolean;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly threadSwipes?: ThreadSwipePreferences;
  readonly pane: "screen" | "sidebar";
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly multiSelected?: boolean;
  readonly onStartMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly onToggleMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly fullSwipeWidth?: number;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onMarkThreadDone: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onReopenThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoMarkDone: (thread: EnvironmentThreadShell, enabled: boolean) => void;
  /** False on environments whose server predates thread.mark-done/reopen:
      swipe + menu fall back to Archive instead of failing on use. */
  readonly markDoneSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly pinningSupported: boolean;
  /** False on servers that predate thread.auto-mark-done.set. */
  readonly autoMarkDoneOptOutSupported: boolean;
  readonly titleRegenerationSupported: boolean;
  readonly canOperateThread: boolean;
  readonly triageOnly: boolean;
  readonly canShareWithGuest: boolean;
  readonly canMoveThreads: boolean;
  readonly canGroupThreads?: boolean;
  readonly captainsEnabled?: boolean;
  readonly threadGroups?: ReadonlyArray<ThreadGroup>;
  /** Server supports the Arrange threads sheet (pin reordering). */
  readonly arrangeSupported?: boolean;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly isSearching: boolean;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { width: windowWidth } = useWindowDimensions();
  const metrics = useThreadRowMetrics();
  const { projectIconSize } = metrics;
  const {
    thread,
    variant,
    onSelectThread,
    onOpenThreadPullRequests,
    onDeleteThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onNewThreadOnBranch,
    onMarkThreadDone,
    onSnoozeThread,
    onUnsnoozeThread,
    onReopenThread,
    onArchiveThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoMarkDone,
    onStartMultiSelect,
    onToggleMultiSelect,
  } = props;
  const snoozedRow = props.snoozed === true;
  const pinnedRow = props.pinned === true;
  const iconProject =
    props.showProjectIcon === false ||
    (props.grouped && props.rowLayout === COMPACT_THREAD_ROW_LAYOUT)
      ? null
      : props.project;
  const environmentConnected = useAtomValue(
    environmentPresentations.presentationAtom(thread.environmentId),
    isEnvironmentConnected,
  );
  const selectionMode = props.selectionMode === true;
  const multiSelected = selectionMode && props.multiSelected === true;

  const providerIconUrl = useMemo(
    () =>
      props.providers?.find(
        (candidate) =>
          candidate.instanceId ===
          (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
      )?.iconUrl,
    [thread, props.providers],
  );

  const providerInstance = props.providerInstance;
  const providerNameLabel = providerInstance
    ? providerInstanceNameLabel({
        provider: providerInstance.driverKind,
        iconUrl: providerIconUrl,
        displayName: providerInstance.displayName,
        showBadge: providerInstance.showBadge,
      })
    : null;
  const pr = useThreadPr(thread);
  const prBadgeLabel = pr ? resolveThreadPrBadgeAction(pr, m).accessibilityLabel : null;
  const handleOpenPullRequests = useCallback(() => {
    if (pr) onOpenThreadPullRequests(thread, pr);
  }, [onOpenThreadPullRequests, pr, thread]);

  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected === true;
  const rowAppearance = getThreadListRowAppearance(theme, sidebarPane, selected);
  const grouped = props.grouped === true;
  const swipeContainerStyle =
    grouped && rowAppearance.swipeContainerStyle
      ? { ...rowAppearance.swipeContainerStyle, marginVertical: 0 }
      : rowAppearance.swipeContainerStyle;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  // The selected thread shows its own composer in the detail pane.
  const hasUnsentDraft = useThreadHasUnsentDraft(threadKey) && !selected;
  const isRegeneratingTitle = thread.titleRegeneration != null;

  const captainNeeds = useAtomValue(
    thread.captain
      ? captainRequestThreadsAtom({ environmentId: thread.environmentId, threadId: thread.id })
      : NO_REQUEST_THREADS_ATOM,
  );
  const captainWorkers = useAtomValue(
    thread.captain
      ? environmentThreadShells.captainWorkersAtom({
          environmentId: thread.environmentId,
          threadId: thread.id,
        })
      : NO_CAPTAIN_WORKERS_ATOM,
  );
  const ownStatus = resolveThreadRowShownStatus(withCaptainRequests(thread, captainNeeds));
  const { status, workingSince } = thread.captain
    ? captainRowStatus(ownStatus, thread, captainWork(captainWorkers, captainNeeds))
    : { status: ownStatus, workingSince: null };
  // Done and snoozed rows always take one line.
  const captainLine = variant === "card" ? captainRowLine(thread, captainNeeds, m) : null;
  const showsConnection = isThreadRowConnectionStatus(status);
  const isUnread = status === "ready" && hasUnseenCompletion(thread);
  const showsWoke = status === "ready" && props.wokeAt !== null;
  const syncing = useAtomValue(staleThreadRowEnvironmentIdsAtom, (ids) =>
    ids.has(thread.environmentId),
  );
  // A completion read from rows that are still checking in can be old news.
  const showsUnread = isUnread && !syncing;
  const running = status === "working" || status === "waiting";
  const standsOut =
    variant === "card" &&
    // A captain's line is there to be read while its threads work.
    (thread.captain != null ||
      threadRowStandsOut({ status, isUnread: showsUnread, isWoke: showsWoke }));
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  const syncDimmed = syncing && status === "ready" && !pendingSync;
  // The timestamp is precomputed on the list item (same stamps the done
  // tail sorts by) so a minute tick only re-renders rows that draw it.
  // List items keep marked text so they stay the same objects across a language switch.
  const timeLabel = pendingSync ? gt`Waiting to sync` : props.timeLabel && m(props.timeLabel);
  const snoozeWakeLabelText =
    props.snoozeWakeLabelText === undefined ? undefined : m(props.snoozeWakeLabelText);
  // A parked thread's own status is old news: only a lost connection still shows.
  const shownStatus = pendingSync
    ? null
    : showsConnection || (variant === "card" && (status !== "ready" || showsUnread))
      ? status
      : null;
  const hostPressure = useThreadHostPressureNote(thread.environmentId, thread.id);
  const baseAccessibilityLabel = threadListRowAccessibilityLabel(
    {
      title: thread.title,
      woke: showsWoke,
      statusLabel:
        shownStatus === null
          ? undefined
          : resolveThreadListRowStatusLabel(
              {
                status: shownStatus,
                isUnread: showsUnread,
                starting: isThreadStarting(thread),
                goalActive: thread.goal?.status === "active",
              },
              m,
            ),
      timeLabel,
      snoozed: snoozedRow && !pendingSync,
      snoozeWakeLabel: snoozeWakeLabelText,
      providerNameLabel,
      hasUnsentDraft,
      hasQueuedMessages: props.hasQueuedMessages === true,
      regeneratingTitle: isRegeneratingTitle,
    },
    m,
  );
  const rowAccessibilityLabel = [
    baseAccessibilityLabel,
    thread.captain ? gt`Captain` : null,
    captainLine?.text,
    hostPressure?.title,
  ]
    .filter(Boolean)
    .join(", ");

  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const handleAcknowledgeWoke = useCallback(() => {
    if (selectionMode) {
      onToggleMultiSelect?.(thread);
      return;
    }
    if (props.wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: props.wokeAt },
    });
  }, [onToggleMultiSelect, props.wokeAt, selectionMode, thread, visitThread]);
  // VoiceOver cannot focus buttons inside the accessible row.
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel ? [{ name: "openPullRequests", label: prBadgeLabel }] : []),
      ...(showsWoke ? [{ name: "dismissWoke", label: gt`Dismiss Woke notification` }] : []),
      ...(hostPressure ? [{ name: "hostPressure", label: hostPressure.title }] : []),
    ],
    [gt, hostPressure, prBadgeLabel, showsWoke],
  );

  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleRename = useCallback(() => onRenameThread(thread), [onRenameThread, thread]);
  const { canOperateThread, triageOnly, canShareWithGuest } = props;
  const handleRegenerateTitle = useCallback(
    () => onRegenerateThreadTitle(thread),
    [onRegenerateThreadTitle, thread],
  );
  const handleMarkDone = useCallback(() => onMarkThreadDone(thread), [onMarkThreadDone, thread]);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  // A recycled cell reassigns this row to another thread without remounting, so row-local UI
  // state is dismissed when the identity changes; otherwise an open custom snooze sheet would
  // snooze whichever thread the cell was reassigned to.
  const [boundIdentity, setBoundIdentity] = useState(threadKey);
  if (boundIdentity !== threadKey) {
    setBoundIdentity(threadKey);
    setCustomSnoozeOpen(false);
  }
  const handleSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );
  const handleUnsnooze = useCallback(() => onUnsnoozeThread(thread), [onUnsnoozeThread, thread]);
  const handleReopen = useCallback(() => onReopenThread(thread), [onReopenThread, thread]);
  const handlePin = useCallback(() => onPinThread(thread), [onPinThread, thread]);
  const handleUnpin = useCallback(() => onUnpinThread(thread), [onUnpinThread, thread]);
  const handleSetAutoMarkDone = useCallback(
    (enabled: boolean) => onSetThreadAutoMarkDone(thread, enabled),
    [onSetThreadAutoMarkDone, thread],
  );
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  // Swipe: the v2 primary action is the lifecycle transition. Reopening a
  // done row keeps it active until new activity clears the user override.
  const canReopen = variant === "slim";
  // The gate's only time-dependent edge is the queued-turn grace window, so its
  // expiry is known without a clock: evaluate at the message's own timestamp.
  // A gate held by runtime status has no expiry, and no clock tick opens it.
  const snoozeGateExpiryMs = props.snoozeSupported
    ? resolveThreadListSnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListSwipeActions({
    variant,
    markDoneSupported: props.markDoneSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  // List minute ticks skip unchanged rows, so a touch or swipe brings the snooze times up to date.
  const [touchedSnoozeMinute, setTouchedSnoozeMinute] = useState<string | null>(null);
  const listSnoozeMinute = props.snoozePresetMinute;
  const snoozeMinute =
    touchedSnoozeMinute !== null &&
    (listSnoozeMinute === undefined || touchedSnoozeMinute > listSnoozeMinute)
      ? touchedSnoozeMinute
      : (listSnoozeMinute ?? snoozeGateNow);
  const snoozeSecondary = swipeActions.secondary;
  const sharedSnoozePresets =
    snoozeMinute === listSnoozeMinute ? props.resolvedSnoozePresets : undefined;
  const snoozePresetSettings = props.snoozePresets;
  const snoozePresets = useMemo(
    () =>
      snoozeSecondary !== "snooze"
        ? ([] as const)
        : (sharedSnoozePresets ??
          resolveSnoozePresets(new Date(snoozeMinute), {
            ...(snoozePresetSettings ? { presets: snoozePresetSettings } : {}),
            resolve: m,
          })),
    [m, sharedSnoozePresets, snoozeMinute, snoozePresetSettings, snoozeSecondary],
  );
  const refreshSnoozeMinute = () => {
    if (snoozeSecondary !== "snooze") return;
    const minute = threadListMinute(new Date().toISOString());
    if (minute > snoozeMinute) setTouchedSnoozeMinute(minute);
  };
  const snoozeMenuItems = useCallback(
    (presets: typeof snoozePresets) => [
      ...presets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…`, subtitle: "" },
    ],
    [gt],
  );
  const snoozePresetActions = useMemo(
    () => snoozeMenuItems(snoozePresets),
    [snoozeMenuItems, snoozePresets],
  );
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      props.arrangeSupported === true
        ? [{ id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" }]
        : [],
    [gt, props.arrangeSupported],
  );
  const pinMenuItems = useMemo<MenuAction[]>(
    () =>
      props.pinningSupported
        ? [
            thread.pinnedAt != null
              ? {
                  id: "unpin",
                  title: gt({ context: "verb, thread action" })`Unpin`,
                  image: "pin.slash",
                }
              : { id: "pin", title: gt({ context: "verb, thread action" })`Pin`, image: "pin" },
          ]
        : [],
    [gt, props.pinningSupported, thread.pinnedAt],
  );
  const autoMarkDoneMenuItems = useMemo<MenuAction[]>(
    () =>
      props.autoMarkDoneOptOutSupported
        ? [
            {
              id: "auto-mark-done",
              title: gt`Automatic completion`,
              image: "timer",
              subactions: [
                {
                  id: "auto-mark-done:enabled",
                  title: gt`Follow settings`,
                  state: thread.autoMarkDoneDisabledAt == null ? "on" : "off",
                },
                {
                  id: "auto-mark-done:disabled",
                  title: gt({ context: "never auto-mark-done this thread" })`Never`,
                  state: thread.autoMarkDoneDisabledAt == null ? "off" : "on",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [gt, props.autoMarkDoneOptOutSupported, thread.autoMarkDoneDisabledAt],
  );
  const navigation = useNavigation();
  const canContinueElsewhere = props.canMoveThreads && threadCanStartHandoff(thread.handoff);
  const canMoveWorkspace =
    useCanMoveThreadWorkspace(thread.environmentId) &&
    threadCanChangeProject(thread) &&
    thread.archivedAt === null;
  const canTurnIntoProject = canTurnThreadIntoProject(thread);
  const groupMenuItems = useMemo<MenuAction[]>(() => {
    if (props.canGroupThreads !== true) return [];
    const joinable = (props.threadGroups ?? []).filter((group) => group.id !== thread.group?.id);
    const hasGroup = thread.group != null;
    const destinations = [
      ...joinable.map((group) => ({ id: `group:join:${group.id}`, title: group.name })),
      { id: "group:new", title: gt`New group…`, image: "plus" },
    ];
    const remove = { id: "group:remove", title: gt`Remove from group`, image: "minus" };
    if (hasGroup && Platform.OS === "ios") {
      return [
        {
          id: "group-menu",
          title: gt({ context: "submenu, a thread's group actions" })`Group`,
          image: "list.bullet.indent",
          subactions: [...destinations, remove],
        },
      ];
    }
    const title = hasGroup
      ? gt({ context: "submenu, moves a thread into another thread group" })`Move to group`
      : gt({ context: "submenu, adds a thread to a thread group" })`Add to group`;
    return [
      joinable.length === 0
        ? { id: "group:new", title: `${title}…`, image: "list.bullet.indent" }
        : {
            id: "group-menu",
            title,
            image: "list.bullet.indent",
            subactions: destinations,
          },
      ...(hasGroup ? [remove] : []),
    ];
  }, [gt, props.canGroupThreads, props.threadGroups, thread.group]);
  const captain = captainMenuState(thread, props.captainsEnabled === true);
  const listedCaptains = useAtomValue(availableCaptainsAtom);
  const captainClaims = useAtomValue(captainClaimEnvironmentsAtom);
  const linkedCaptain = linkedCaptainOf(thread);
  const captainMove = useMemo(
    () =>
      props.captainsEnabled === true
        ? captainMoveMenu(captainsFor([thread], listedCaptains, captainClaims), m)
        : null,
    [captainClaims, listedCaptains, m, props.captainsEnabled, thread],
  );
  const canMarkUnread = canMarkThreadUnread(thread);
  const secondaryMetaItems = useMemo<MenuAction[]>(
    () => [
      ...(canMarkUnread
        ? [{ id: "mark-unread", title: gt`Mark unread`, image: "envelope.badge" }]
        : []),
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: props.titleRegenerationSupported,
          isRegenerating: isRegeneratingTitle,
        },
        m,
      ),
      ...(captainMove === null
        ? []
        : [
            {
              id: captainMove.id,
              title: captainMove.title,
              image: "square.stack.3d.up",
              ...(captainMove.choices.length === 0 ? {} : { subactions: [...captainMove.choices] }),
            },
          ]),
      // Listed here only when its captain on another machine is gone.
      ...(linkedCaptain === null
        ? []
        : [{ id: "leave-captain", title: gt`Remove from captain`, image: "square.stack.3d.up" }]),
      ...(captain === undefined
        ? []
        : [
            {
              id: captain ? "end-captain" : "make-captain",
              title: captain ? gt`Stop being captain` : gt`Make captain`,
              image: "square.stack.3d.up",
            },
          ]),
    ],
    [
      canMarkUnread,
      captain,
      captainMove,
      linkedCaptain,
      gt,
      m,
      props.titleRegenerationSupported,
      isRegeneratingTitle,
    ],
  );
  const menuActions = useMemo<MenuAction[]>(() => {
    const localized = (action: UnresolvedMenuAction): MenuAction => ({
      ...action,
      title: m(action.title),
    });
    const quickTail: MenuAction[] = [
      ...(onStartMultiSelect
        ? [
            {
              id: "select",
              title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
              image: "checkmark.circle",
            },
          ]
        : []),
      {
        id: "rename",
        title: gt({ context: "verb, thread action" })`Rename`,
        image: "square.and.pencil",
      },
    ];
    const groupsUnderMore = Platform.OS === "ios";
    const secondary = groupsUnderMore
      ? [...secondaryMetaItems, ...groupMenuItems]
      : secondaryMetaItems;
    const organizeBase: MenuAction[] = [
      ...(groupsUnderMore ? [] : groupMenuItems),
      ...(canMoveWorkspace
        ? [
            {
              id: "move-workspace",
              title: gt`Move to project…`,
              image: "folder",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(canTurnIntoProject
        ? [
            {
              id: "turn-into-project",
              title: gt`Turn into project`,
              image: "folder.badge.plus",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(thread.branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListNewBranchMenuTitle(thread.branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
    ];
    const trailingActions: MenuAction[] = [
      ...(props.messageDraftKey && props.messageDraftKey !== threadKey
        ? [{ id: "add-to-message", title: gt`Add to message`, image: "plus.bubble" }]
        : []),
      ...(canContinueElsewhere
        ? [
            {
              id: "continue-elsewhere",
              title: gt`Continue on another machine`,
              image: "arrow.up.right",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(canShareWithGuest
        ? [{ id: "share-guest", title: gt`Open on another device`, image: "iphone" }]
        : []),
      { id: "copy-thread", title: gt`Copy thread`, image: "text.bubble" },
      { id: "copy-thread-id", title: gt`Copy thread ID`, image: "doc.on.doc" },
    ];
    const archiveAction = localized(LEGACY_MENU_ACTIONS[0]!);
    const trailingWithArchive = [...trailingActions, ...autoMarkDoneMenuItems, archiveAction];
    if (snoozedRow) {
      return layoutThreadListRowMenuActions(
        {
          secondary,
          direct: [
            localized(SNOOZED_MENU_ACTIONS[0]!),
            ...(props.markDoneSupported ? [localized(MARK_DONE_MENU_ACTION)] : []),
            ...quickTail,
          ],
          organize: organizeBase,
          trailing: trailingWithArchive,
          destructive: [localized(SNOOZED_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (!props.markDoneSupported) {
      return layoutThreadListRowMenuActions(
        {
          secondary,
          direct: [archiveAction, ...pinMenuItems, ...quickTail],
          organize: [...organizeBase, ...reorderMenuItems],
          trailing: trailingActions,
          destructive: [localized(LEGACY_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (canReopen) {
      return layoutThreadListRowMenuActions(
        {
          secondary,
          direct: [localized(SLIM_MENU_ACTIONS[0]!), ...pinMenuItems, ...quickTail],
          organize: [...organizeBase, ...reorderMenuItems],
          trailing: trailingWithArchive,
          destructive: [localized(SLIM_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    return layoutThreadListRowMenuActions(
      {
        secondary,
        direct: [
          localized(CARD_MENU_ACTIONS[0]!),
          ...(swipeActions.secondary === "snooze"
            ? [
                {
                  id: "snooze",
                  title: gt({ context: "verb, thread action" })`Snooze`,
                  image: "clock",
                  subactions: snoozePresetActions,
                },
              ]
            : []),
          ...pinMenuItems,
          ...quickTail,
        ],
        organize: [...organizeBase, ...reorderMenuItems],
        trailing: trailingWithArchive,
        destructive: [localized(CARD_MENU_ACTIONS[1]!)],
      },
      m,
    );
  }, [
    autoMarkDoneMenuItems,
    props.messageDraftKey,
    threadKey,
    canReopen,
    canShareWithGuest,
    canContinueElsewhere,
    canMoveWorkspace,
    canTurnIntoProject,
    groupMenuItems,
    onStartMultiSelect,
    thread.runtime,
    pinMenuItems,
    props.markDoneSupported,
    reorderMenuItems,
    secondaryMetaItems,
    snoozePresetActions,
    snoozedRow,
    swipeActions.secondary,
    thread.branch,
    gt,
    m,
  ]);
  const handleMenuAction = useCallback(
    (
      { nativeEvent }: { readonly nativeEvent: { readonly event: string } },
      displayedPresets = snoozePresets,
    ) => {
      if (nativeEvent.event === "select") {
        onStartMultiSelect?.(thread);
        return;
      }
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "group:new") addThreadToNewGroup(thread, m);
      if (nativeEvent.event === "group:remove") removeThreadFromGroup(thread);
      if (nativeEvent.event.startsWith("group:join:")) {
        const id = nativeEvent.event.slice("group:join:".length);
        joinThreadGroup(thread, id, m);
      }
      if (nativeEvent.event === "mark-done") handleMarkDone();
      if (nativeEvent.event === "reopen") handleReopen();
      if (nativeEvent.event === "unsnooze") handleUnsnooze();
      if (nativeEvent.event === "pin") handlePin();
      if (nativeEvent.event === "unpin") handleUnpin();
      if (nativeEvent.event === "auto-mark-done:enabled") handleSetAutoMarkDone(true);
      if (nativeEvent.event === "auto-mark-done:disabled") handleSetAutoMarkDone(false);
      if (nativeEvent.event === "arrange") appAtomRegistry.set(threadArrangementOpenAtom, true);
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "rename") handleRename();
      if (nativeEvent.event === "regenerate-title") handleRegenerateTitle();
      if (nativeEvent.event === "turn-into-project") void turnThreadIntoProject(thread);
      if (nativeEvent.event === "move-workspace") {
        navigation.navigate("ThreadWorkspace", {
          environmentId: thread.environmentId,
          threadId: thread.id,
          mode: "project",
        });
      }
      if (nativeEvent.event === "continue-elsewhere") {
        navigation.navigate("ThreadHandoff", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "make-captain" || nativeEvent.event === "end-captain") {
        void setThreadCaptain(thread, nativeEvent.event === "make-captain", m);
        return;
      }
      const target = captainOfMenu(nativeEvent.event, appAtomRegistry.get(availableCaptainsAtom));
      if (target) {
        void moveThreadToCaptain(
          thread,
          { to: { environmentId: target.environmentId, threadId: target.id } },
          m,
        );
        return;
      }
      if (nativeEvent.event === "leave-captain") {
        const from = linkedCaptainOf(thread);
        if (from) void moveThreadToCaptain(thread, { from }, m);
        return;
      }
      if (nativeEvent.event === "mark-unread") {
        void markThreadUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        }).then((result) => {
          if (result._tag === "Success") return;
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            m(msg("Could not mark thread unread")),
            (error instanceof Error ? errorDisplayMessage(error, m) : null) ??
              m(msg("The thread could not be marked unread.")),
          );
        });
      }
      if (nativeEvent.event === "add-to-message" && props.messageDraftKey) {
        addMessageReference(props.messageDraftKey, {
          type: "thread",
          ref: { environmentId: thread.environmentId, threadId: thread.id },
          title: thread.title,
        });
        return;
      }
      if (nativeEvent.event === "copy-thread") {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
          m,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt`Try copying this thread again.`);
        });
      }
      if (nativeEvent.event === "copy-thread-id") {
        copyTextWithHaptic(thread.id, { target: "thread-id" });
      }
      if (nativeEvent.event === "share-guest") {
        navigation.navigate("ThreadGuestShare", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListSnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets,
        now: new Date(),
        presets: props.snoozePresets,
      });
      if (snoozeSelection._tag === "selected") {
        handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          gt`Could not snooze thread`,
          gt`That snooze time has passed. Choose another time.`,
        );
      }
    },
    [
      navigation,
      props.messageDraftKey,
      onNewThreadOnBranch,
      onStartMultiSelect,
      thread,
      handleArchive,
      handleDelete,
      handleRegenerateTitle,
      handleRename,
      handlePin,
      handleMarkDone,
      handleSnooze,
      handleSetAutoMarkDone,
      handleUnpin,
      handleReopen,
      handleUnsnooze,
      markThreadUnread,
      setCustomSnoozeOpen,
      snoozePresets,
      props.snoozePresets,

      gt,
      m,
    ],
  );
  const defaultAction = useMemo(() => {
    // Until the environment config loads, archive is the swipe action. (Slim
    // rows cannot occur here — unsupported environments never classify as
    // done.)
    if (swipeActions.primary === "archive") {
      return {
        accessibilityLabel: gt`Archive ${{ title: thread.title }}`,
        icon: "archivebox" as const,
        label: gt({ context: "verb, thread action" })`Archive`,
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt`Wake ${{ title: thread.title }} now`,
        icon: "clock" as const,
        label: gt({ context: "verb, thread action" })`Wake`,
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "reopen"
      ? {
          accessibilityLabel: gt`Reopen ${{ title: thread.title }}`,
          icon: "arrow.uturn.backward" as const,
          label: gt({ context: "verb, thread action" })`Reopen`,
          onPress: handleReopen,
        }
      : {
          accessibilityLabel: gt`Mark as Done ${{ title: thread.title }}`,
          icon: "checkmark" as const,
          label: gt({ context: "verb, marks the thread as Done" })`Done`,
          onPress: handleMarkDone,
        };
  }, [
    gt,
    handleArchive,
    handleMarkDone,
    handleReopen,
    handleUnsnooze,
    swipeActions.primary,
    thread.title,
  ]);
  const buttons = resolveThreadSwipeButtons(
    swipeActions,
    props.threadSwipes,
    thread,
    canOperateThread,
    props.pinningSupported,
  );
  function swipeButton(id: typeof buttons.primary) {
    if (id === null) return null;
    if (id === swipeActions.primary) return defaultAction;
    if (id === "mark-done") {
      return {
        accessibilityLabel: gt`Mark as Done ${{ title: thread.title }}`,
        icon: "checkmark" as const,
        label: gt({ context: "verb, marks the thread as Done" })`Done`,
        onPress: handleMarkDone,
      };
    }
    if (id === "snooze") {
      const title = gt`Snooze until`;
      return {
        accessibilityLabel: gt`Choose when to snooze ${{ title: thread.title }}`,
        icon: "clock" as const,
        label: gt({ context: "verb, thread action" })`Snooze`,
        menu: { actions: snoozePresetActions, onPressAction: handleMenuAction, title },
        onPress: () => {
          // A screen reader gets here without the touch that brings the row's snooze times up to date.
          const presets = resolveSnoozePresets(
            new Date(threadListMinute(new Date().toISOString())),
            {
              ...(snoozePresetSettings ? { presets: snoozePresetSettings } : {}),
              resolve: m,
            },
          );
          return Dialog.choose(
            title,
            snoozeMenuItems(presets).map((item) => ({
              text: [item.title, item.subtitle].filter(Boolean).join(" · "),
              onPress: () => handleMenuAction({ nativeEvent: { event: item.id } }, presets),
            })),
          );
        },
      };
    }
    const [label, icon] =
      id === "pin"
        ? ([gt({ context: "verb, thread action" })`Pin`, "pin"] as const)
        : id === "unpin"
          ? ([gt({ context: "verb, thread action" })`Unpin`, "pin.slash"] as const)
          : id === "copy-thread"
            ? ([gt`Copy`, "text.bubble"] as const)
            : ([
                gt({ context: "short swipe button to mark a thread unread" })`Unread`,
                "envelope.badge",
              ] as const);
    const name =
      id === "copy-thread" ? gt`Copy thread` : id === "mark-unread" ? gt`Mark unread` : label;
    return {
      label,
      icon,
      accessibilityLabel: `${name}, ${thread.title}`,
      onPress: () => handleMenuAction({ nativeEvent: { event: id } }),
    };
  }
  const primaryAction = swipeButton(buttons.primary ?? buttons.secondary);
  const secondaryAction = buttons.primary === null ? null : swipeButton(buttons.secondary);
  const canUseMenu =
    canOperateThread || (triageOnly && TRIAGE_MENU_ACTION_IDS.has(swipeActions.primary));
  const projectIconFallbacks = props.projectIconFallbacks ?? [];
  // Done and snoozed rows always take one line.
  const layout = variant === "slim" ? COMPACT_THREAD_ROW_LAYOUT : props.rowLayout;
  const oneLine = isOneLineLayout(layout);
  const hidesProjectIcon = props.rowLayout.hidden.some((token) => token.id === "projectIcon");
  const keepsIconSpace = props.showProjectIcon === false && !hidesProjectIcon;
  const rowItemContent: ThreadRowItemContent = {
    environmentId: thread.environmentId,
    title: thread.title,
    titleClassName: cn(
      "text-base",
      selected
        ? selectedThreadRowColors.foregroundClassName
        : standsOut
          ? "text-foreground"
          : rowAppearance.mutedForegroundClassName,
      isRegeneratingTitle && "opacity-55",
    ),
    project: variant === "slim" && hidesProjectIcon ? null : iconProject,
    keepsIconSpace,
    projectIconClassName:
      selected || standsOut
        ? undefined
        : variant === "slim" || !environmentConnected
          ? "opacity-40"
          : "opacity-60",
    projectDisplayName: props.projectDisplayName,
    projectIconFallbacks,
    branch:
      thread.branch ||
      (!props.project?.isScratch && thread.worktreePath?.trim() ? gt`Detached HEAD` : null),
    issues: thread.issues,
    pr,
    pullRequestAction:
      !selectionMode && prBadgeLabel
        ? { label: prBadgeLabel, onPress: handleOpenPullRequests }
        : null,
    environmentLabel: props.environmentLabel,
    environmentMachine: props.environmentMachine,
    agents: providerInstance
      ? {
          instance: providerInstance,
          iconUrl: providerIconUrl,
          nameLabel: providerNameLabel,
          handoffCount: resolveThreadPreviousProviders(thread).length,
        }
      : null,
    // A captain's own line counts its threads.
    subagents: thread.captain ? 0 : (thread.runningSubagentCount ?? 0),
    timeLabel,
    metrics,
    tone: {
      text: selected
        ? selectedThreadRowColors.mutedForegroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      icon: selected
        ? selectedThreadRowColors.mutedIconTintClassName
        : rowAppearance.tertiaryIconTintClassName,
      mutedIcon: rowAppearance.mutedIconTintClassName,
      time: selected
        ? selectedThreadRowColors.foregroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      providerSurfaceColor: rowAppearance.providerIconSurfaceColor,
    },
  };
  const showsError =
    layout !== COMPACT_THREAD_ROW_LAYOUT &&
    (status === "failed" || status === "limited") &&
    Boolean(thread.runtime?.lastError);
  const replacesProjectIcon =
    selectionMode &&
    (rowItemContent.project !== null || keepsIconSpace) &&
    VISIBLE_ROW_LINES.some((line) => layout[line].some((token) => token.id === "projectIcon"));
  const checkboxSize = replacesProjectIcon ? Math.round(projectIconSize) : SELECTION_CHECKBOX_SIZE;
  const selectionCheckbox = selectionMode ? (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      className="justify-center"
      style={replacesProjectIcon ? undefined : { height: metrics.titleLineHeight }}
    >
      <View
        className={cn(
          "items-center justify-center",
          multiSelected ? "border-primary bg-primary" : "border-foreground/55 bg-transparent",
        )}
        style={{
          width: checkboxSize,
          height: checkboxSize,
          borderRadius: checkboxSize / 2,
          borderWidth: 1.75,
        }}
      >
        {multiSelected ? (
          <SymbolView
            name="checkmark"
            size={12}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
            weight="bold"
          />
        ) : null}
      </View>
    </View>
  ) : null;
  const badges = [
    hasUnsentDraft && <UnsentDraftIcon key="draft" />,
    props.hasQueuedMessages && <QueuedMessageIcon key="queued" selected={selected} />,
    // Search mixes the sections, so there a pin says where the thread lists.
    pinnedRow && props.isSearching && (
      <SymbolView
        key="pin"
        name="pin"
        size={11}
        tintColorClassName={rowAppearance.mutedIconTintClassName}
        type="monochrome"
      />
    ),
    hostPressure && (
      <ThreadHostPressureIcon
        key="pressure"
        note={hostPressure}
        tintColorClassName={
          selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
        }
      />
    ),
  ].filter(Boolean);
  const cardContent = (
    <ThreadRowLines
      content={rowItemContent}
      layout={layout}
      groupRail={
        grouped
          ? { active: props.groupActive === true, sidebarPane, end: props.groupEnd === true }
          : undefined
      }
      projectIconReplacement={replacesProjectIcon ? selectionCheckbox : undefined}
      titleLeading={grouped && !replacesProjectIcon ? selectionCheckbox : null}
      error={
        showsError
          ? {
              text: thread.runtime?.lastError ?? "",
              className: selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : status === "limited"
                  ? "text-warning-foreground"
                  : "text-danger-foreground",
            }
          : null
      }
      topTrailing={badges.length > 0 ? badges : null}
      status={
        showsWoke ? (
          <ThreadRowStatus
            selected={selected}
            textClassName={rowItemContent.tone.text}
            environmentId={thread.environmentId}
            value={{ kind: "woke", onDismiss: handleAcknowledgeWoke }}
          />
        ) : shownStatus !== null ? (
          <ThreadRowStatus
            selected={selected}
            textClassName={rowItemContent.tone.text}
            environmentId={thread.environmentId}
            value={{
              kind: "status",
              status: shownStatus,
              timerStartedAt: running
                ? (workingSince ?? resolveThreadListDurationStartedAt(thread))
                : null,
            }}
          />
        ) : snoozedRow && !pendingSync ? (
          <ThreadRowStatus
            selected={selected}
            textClassName={rowItemContent.tone.text}
            environmentId={thread.environmentId}
            value={{ kind: "status", status: "snoozed", label: snoozeWakeLabelText }}
          />
        ) : undefined
      }
      belowTitle={
        props.searchMatch ? (
          <ThreadSearchMatchExcerpt
            sidebar={sidebarPane}
            match={props.searchMatch}
            query={props.searchQuery ?? ""}
            selected={selected}
          />
        ) : captainLine ? (
          <View className="flex-row items-center gap-1">
            <SymbolView
              name="square.stack.3d.up"
              size={12}
              tintColorClassName={rowItemContent.tone.icon}
            />
            <Text
              className={cn("min-w-0 flex-1 text-xs", rowItemContent.tone.time)}
              numberOfLines={1}
            >
              {captainLine.text}
            </Text>
            {captainLine.working > 0 ? (
              <View className="flex-row items-center gap-1">
                <SymbolView name="robot" size={12} tintColorClassName={rowItemContent.tone.icon} />
                <Text className={cn("text-xs tabular-nums", rowItemContent.tone.text)}>
                  {captainLine.working}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null
      }
    />
  );

  // Not collapsable: without an opacity Android drops the native view, and a quick change back can
  // leave the row's old status text on screen under the new one.
  const dimmedCardContent = (
    <View collapsable={false} style={syncDimmed ? SYNC_DIMMED_STYLE : undefined}>
      {cardContent}
    </View>
  );
  const selectableCardContent =
    selectionMode && !grouped && !replacesProjectIcon ? (
      <View className="flex-row items-start gap-3">
        {selectionCheckbox}
        <View className="min-w-0 flex-1">{dimmedCardContent}</View>
      </View>
    ) : (
      dimmedCardContent
    );

  const selectionHint = multiSelected ? gt`Deselects this thread.` : gt`Selects this thread.`;
  const cardStyle =
    multiSelected && !selected
      ? { ...rowAppearance.cardStyle, backgroundColor: theme["--color-thread-hover"] }
      : rowAppearance.cardStyle;

  // Without a swipeable, Pressable treats a drag across the row as a tap.
  const pressStartX = useRef<number | null>(null);
  const rowPress = (close: () => void) => ({
    onPressIn:
      primaryAction === null
        ? (event: GestureResponderEvent) => {
            pressStartX.current = event.nativeEvent.pageX;
          }
        : undefined,
    onPress: (event: GestureResponderEvent) => {
      if (
        primaryAction === null &&
        pressStartX.current !== null &&
        Math.abs(event.nativeEvent.pageX - pressStartX.current) > 8
      )
        return;
      close();
      if (selectionMode) onToggleMultiSelect?.(thread);
      else onSelectThread(thread);
    },
  });
  // iOS exposes the menu around the row to VoiceOver, not the row, so both carry the actions.
  const rowAccessibility = (swipe?: ThreadSwipeAccessibility) => ({
    accessibilityActions: [...rowAccessibilityActions, ...(swipe?.accessibilityActions ?? [])],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
      if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
      if (event.nativeEvent.actionName === "hostPressure" && hostPressure) {
        showThreadHostPressureNote(hostPressure);
      }
      swipe?.onAccessibilityAction(event);
    },
  });
  const rowContent = (close: () => void, accessibility?: ReturnType<typeof rowAccessibility>) => (
    <RowPressable
      key={threadKey}
      interactionClassName={rowAppearance.interactionClassName}
      interactionOpacity={rowAppearance.interactionOpacity}
      className={cn(rowAppearance.className, (oneLine || grouped) && ONE_LINE_ROW_CLASS_NAME)}
      accessibilityHint={selectionMode ? selectionHint : gt`Opens the thread`}
      accessibilityLabel={rowAccessibilityLabel}
      accessibilityRole={selectionMode ? "checkbox" : "button"}
      accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
      {...accessibility}
      {...rowPress(close)}
      style={cardStyle}
    >
      {sidebarPane ? (
        selectableCardContent
      ) : (
        <View>
          <View className={THREAD_LIST_ROW_CONTENT_CLASS_NAME}>{selectableCardContent}</View>
        </View>
      )}
    </RowPressable>
  );

  if (selectionMode || !canUseMenu)
    return (
      <View style={swipeContainerStyle}>
        {rowContent(() => {}, selectionMode ? undefined : rowAccessibility())}
      </View>
    );

  const withMenu = (close: () => void, swipe?: ThreadSwipeAccessibility) => {
    const accessibility = rowAccessibility(swipe);
    return (
      <Menu
        {...accessibility}
        accessibilityLabel={rowAccessibilityLabel}
        actions={
          triageOnly
            ? menuActions.filter((action) => TRIAGE_MENU_ACTION_IDS.has(action.id ?? ""))
            : menuActions
        }
        onPressAction={handleMenuAction}
        shouldOpenOnLongPress
      >
        {rowContent(close, accessibility)}
      </Menu>
    );
  };
  return (
    <View collapsable={false} onTouchStart={refreshSnoozeMinute}>
      {customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      {!primaryAction ? (
        <View style={swipeContainerStyle}>{withMenu(() => {})}</View>
      ) : (
        <ThreadSwipeable
          activationKey={props.activationKey}
          threadKey={threadKey}
          backgroundColor={rowAppearance.swipeBackgroundColor}
          compactActions={variant === "slim"}
          containerStyle={swipeContainerStyle}
          enableTrackpadSwipe
          fullSwipeAction={buttons.primary === null ? "none" : "primary"}
          fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
          listAnimatesLayout
          onDelete={handleDelete}
          onSwipeableClose={props.onSwipeableClose}
          onSwipeableWillOpen={(methods) => {
            refreshSnoozeMinute();
            props.onSwipeableWillOpen(methods);
          }}
          primaryAction={primaryAction}
          secondaryAction={secondaryAction}
          resetKey={`${threadKey}:${variant}:${snoozedRow}:${thread.doneAt}:${thread.reopenedAt}:${thread.snoozedUntil}:${thread.pinnedAt}:${buttons.primary}:${buttons.secondary}`}
          simultaneousWith={props.simultaneousSwipeGesture}
          threadTitle={thread.title}
        >
          {withMenu}
        </ThreadSwipeable>
      )}
    </View>
  );
}, rowPropsEqual);

export type ThreadRowMetrics = ReturnType<typeof useThreadRowMetrics>;

export function useThreadRowMetrics() {
  const { fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  return {
    titleLineHeight,
    metadataLineHeight: metadataTypography.lineHeight * fontScale,
    projectIconSize: titleTypography.fontSize * 1.25 * fontScale,
    machineIconSize: metadataTypography.fontSize * fontScale,
    onTitleTextLayout:
      Platform.OS === "android"
        ? ({ nativeEvent }: TextLayoutEvent) => {
            const firstLine = nativeEvent.lines[0];
            if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
              setTitleLineHeight(firstLine.height);
            }
          }
        : undefined,
  };
}

/** What a thread row shows for each layout item, so the list and the settings preview match. */
export interface ThreadRowItemContent {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly titleClassName: string;
  readonly project:
    | (Pick<
        ComponentProps<typeof ProjectFavicon>,
        "faviconPath" | "projectIcon" | "workspaceRoot"
      > & {
        readonly title: string;
      })
    | null;
  readonly projectDisplayName: string | null;
  readonly projectIconFallbacks?: ComponentProps<typeof ProjectFavicon>["fallbackProjects"];
  /** Under a project heading, titles line up with the heading's name instead of its icon. */
  readonly keepsIconSpace?: boolean;
  /** Dims the icon while the thread does not want the user. */
  readonly projectIconClassName?: string | undefined;
  readonly branch: string | null;
  readonly issues: ReadonlyArray<{ readonly displayKey: string }> | undefined;
  readonly pr: ThreadPrPresentation | null;
  /** Makes the pull request badge a button; the settings preview leaves it inert. */
  readonly pullRequestAction?: { readonly label: string; readonly onPress: () => void } | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind | undefined;
  readonly agents: {
    readonly instance: ThreadRowProviderInstance;
    readonly iconUrl: string | null | undefined;
    readonly nameLabel: string | null;
    readonly handoffCount?: number;
  } | null;
  /** Subagents the thread is running. */
  readonly subagents: number;
  readonly timeLabel: string;
  readonly metrics: ThreadRowMetrics;
  readonly tone: {
    readonly text: string;
    readonly icon: string;
    readonly mutedIcon: string;
    readonly time: string;
    readonly providerSurfaceColor: string | undefined;
  };
}

/** Null when the thread has nothing to show for the item. */
export function threadRowItemNode(
  token: SidebarRowToken,
  content: ThreadRowItemContent,
): ReactNode {
  const { metrics, tone, project, pr, agents } = content;
  switch (token.id) {
    case "title":
      return (
        <Text
          className={content.titleClassName}
          numberOfLines={token.form === "truncate" ? 1 : 2}
          onTextLayout={metrics.onTitleTextLayout}
        >
          {content.title}
        </Text>
      );
    case "projectIcon":
      return project ? (
        <View className={content.projectIconClassName}>
          <ProjectFavicon
            environmentId={content.environmentId}
            faviconPath={project.faviconPath}
            projectIcon={project.projectIcon}
            size={metrics.projectIconSize}
            projectTitle={project.title}
            workspaceRoot={project.workspaceRoot}
            fallbackProjects={content.projectIconFallbacks ?? []}
          />
        </View>
      ) : content.keepsIconSpace ? (
        <View style={{ width: metrics.projectIconSize }} />
      ) : null;
    case "projectName":
      return content.projectDisplayName ? (
        <Text className={cn("text-xs", tone.text)} numberOfLines={1}>
          {content.projectDisplayName}
        </Text>
      ) : null;
    case "environment":
      return content.environmentLabel ? (
        <View className="min-w-0 flex-row items-center gap-1">
          {content.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={content.environmentMachine}
              size={metrics.machineIconSize}
              tintColorClassName={tone.icon}
            />
          ) : null}
          {/* Icon only needs an icon: a machine of unknown kind shows its name instead. */}
          {token.form === "compact" && content.environmentMachine ? null : (
            <Text className={cn("shrink text-xs", tone.text)} numberOfLines={1}>
              {content.environmentLabel}
            </Text>
          )}
        </View>
      ) : null;
    case "branch": {
      const branchLabel = content.branch;
      return branchLabel ? (
        <View className="min-w-0 flex-row items-center gap-1">
          {token.form === "name" ? null : (
            <SymbolView
              name="arrow.triangle.branch"
              size={metrics.machineIconSize}
              tintColorClassName={tone.icon}
            />
          )}
          {token.form === "compact" ? null : (
            <Text
              className={cn("shrink text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {branchLabel}
            </Text>
          )}
        </View>
      ) : null;
    }
    case "issues":
      return content.issues?.[0] ? (
        <View className="flex-row items-center gap-1">
          <SymbolView name="git.issue" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>
            {content.issues.length === 1
              ? content.issues[0].displayKey.replace(/^#/, "")
              : `+${content.issues.length}`}
          </Text>
        </View>
      ) : null;
    case "pullRequest": {
      if (!pr) return null;
      const badge = (
        <>
          <SymbolView
            name={
              pr.kind === "stack"
                ? PullRequestGlyph.stack
                : pr.state === null
                  ? PullRequestGlyph.pullRequest
                  : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
            }
            size={12}
            tintColorClassName={
              pr.state === null || pr.isDraft
                ? tone.mutedIcon
                : pr.state === "open"
                  ? "accent-adaptive-emerald-600-400"
                  : pr.state === "closed"
                    ? "accent-adaptive-rose-600-400"
                    : "accent-adaptive-violet-600-400"
            }
          />
          <Text
            accessibilityLabel={pr.accessibilityLabel}
            className={cn("font-mono text-xs", pr.textClassName)}
          >
            {pr.label}
          </Text>
        </>
      );
      return content.pullRequestAction ? (
        <Pressable
          // Padding cancelled by negative margin grows the touch target into
          // the row padding without moving the badge.
          className="-m-2.5 flex-row items-center gap-1 p-2.5"
          accessibilityRole="button"
          accessibilityLabel={content.pullRequestAction.label}
          onPress={content.pullRequestAction.onPress}
          // Handle long-press so opening the iOS row menu cannot also open the PR on release.
          onLongPress={() => undefined}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {badge}
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-1">{badge}</View>
      );
    }
    case "agents":
      return agents ? (
        <View className="flex-row items-center">
          <ProviderInstanceIcon
            iconUrl={agents.iconUrl}
            provider={agents.instance.driverKind}
            size={14}
            displayName={agents.instance.displayName}
            accentColor={agents.instance.accentColor}
            badgeText={agents.instance.initials}
            showBadge={agents.instance.showBadge}
            surfaceColor={tone.providerSurfaceColor}
            handoffCount={agents.handoffCount}
          />
          {agents.nameLabel ? (
            <Text
              className={cn("ml-1.5 text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
              style={{ maxWidth: 140 }}
            >
              {agents.nameLabel}
            </Text>
          ) : null}
        </View>
      ) : null;
    case "subagents":
      return content.subagents > 0 ? (
        <View className="flex-row items-center gap-1">
          <SymbolView name="robot" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>{content.subagents}</Text>
        </View>
      ) : null;
    case "time":
      return content.timeLabel ? (
        <Text className={cn("text-xs tabular-nums", tone.time)}>{content.timeLabel}</Text>
      ) : null;
    case "spacer":
      return <View className="flex-1" />;
    case "terminals":
      return null;
  }
}

const isTextItem = (token: SidebarRowToken) =>
  token.id === "title" ||
  token.id === "projectName" ||
  ((token.id === "branch" || token.id === "environment") && token.form !== "compact");

const VISIBLE_ROW_LINES = ["top", "middle", "bottom"] as const;

/** The lines of a thread card, laid out as `layout` says. */
export function ThreadRowLines(props: {
  readonly content: ThreadRowItemContent;
  readonly layout: SidebarRowLayout;
  readonly groupRail?: (ThreadGroupRailStyle & { readonly end: boolean }) | undefined;
  readonly titleLeading?: ReactNode;
  /** Replaces the project icon in place (e.g. multi-select checkbox without shifting titles). */
  readonly projectIconReplacement?: ReactNode;
  /** A failed run's error, shown on the line under the title. */
  readonly error?: { readonly text: string; readonly className: string } | null;
  /** The run status. It takes the Time item's place, or ends the top line when Time is hidden. */
  readonly status?: ReactNode;
  readonly topTrailing?: ReactNode;
  readonly belowTitle?: ReactNode;
}) {
  const { content, layout, groupRail } = props;
  const { metrics } = content;
  const status = props.status ?? null;
  const nodes = new Map<SidebarRowToken, ReactNode>();
  const itemNode = (token: SidebarRowToken) => {
    if (nodes.has(token)) return nodes.get(token);
    const node =
      token.id === "time" && status !== null
        ? status
        : token.id === "projectIcon" && props.projectIconReplacement !== undefined
          ? props.projectIconReplacement
          : threadRowItemNode(token, content);
    nodes.set(token, node);
    return node;
  };
  const titleLine =
    (["top", "middle", "bottom"] as const).find((line) =>
      layout[line].some((token) => token.id === "title"),
    ) ?? "top";
  // A failed run's error takes the line under the title, as it always has, even when that line
  // would fold. It replaces the line's text items and keeps its badges.
  const errorLine = props.error ? (titleLine === "bottom" ? "middle" : "bottom") : null;
  const resolvedLines = resolveSidebarRowLines({
    lines: layout,
    titleLine,
    keepLines: errorLine ? [...layout.keepLines, errorLine] : layout.keepLines,
    hasContent: (token) => itemNode(token) !== null,
  });
  // A line with no items still folds, so the error gets an empty one.
  const lines =
    errorLine && resolvedLines[errorLine] === null
      ? { ...resolvedLines, [errorLine]: [] }
      : resolvedLines;
  // A time that ends the top line sits in the trailing slot. Agents from a folded line join
  // after it, so the slot reads the layout, not the resolved line.
  const slotTime = layout.top.at(-1)?.id === "time" ? layout.top.at(-1) : undefined;
  // A hidden time leaves the status in the trailing slot, so a status is never lost.
  const timeShown = (["top", "middle", "bottom"] as const).some((line) =>
    layout[line].some((token) => token.id === "time"),
  );
  const trailing = slotTime ? itemNode(slotTime) : timeShown ? null : status;
  // Lines under the title start where the title text does.
  const titleTextInset = props.titleLeading
    ? SELECTION_CHECKBOX_SIZE + 8
    : layout[titleLine]
          .slice(
            0,
            layout[titleLine].findIndex((token) => token.id === "title"),
          )
          .some(
            (token) => token.id === "projectIcon" && (content.project || content.keepsIconSpace),
          )
      ? metrics.projectIconSize + 8
      : 0;
  const lastLine = lines.bottom ? "bottom" : lines.middle ? "middle" : "top";
  const renderItems = (tokens: ReadonlyArray<SidebarRowToken>, onTitleLine: boolean) =>
    tokens.map((token) => {
      const node = itemNode(token);
      if (node === null) return null;
      const grows =
        token.id === "spacer" ||
        (token.id === "title" && !tokens.some((other) => other.id === "spacer"));
      // Title lines use items-start so wrapped titles stay anchored; center sibling items on line 1.
      const alignToTitleFirstLine = onTitleLine && token.id !== "title" && token.id !== "spacer";
      return (
        <View
          key={token.key}
          className={cn(
            "min-w-0",
            grows ? "flex-1" : isTextItem(token) ? "shrink" : "shrink-0",
            alignToTitleFirstLine && "justify-center",
          )}
          style={alignToTitleFirstLine ? { minHeight: metrics.titleLineHeight } : undefined}
        >
          {node}
        </View>
      );
    });
  return (
    <>
      {VISIBLE_ROW_LINES.map((line, index) => {
        const tokens = lines[line];
        if (tokens === null) return null;
        const isTitleLine = line === titleLine;
        const shown =
          line === "top" && slotTime ? tokens.filter((token) => token !== slotTime) : tokens;
        return (
          <View key={line} style={groupRail ? { paddingLeft: metrics.projectIconSize } : undefined}>
            {groupRail && (!groupRail.end || index <= VISIBLE_ROW_LINES.indexOf(titleLine)) ? (
              <ThreadGroupRail
                active={groupRail.active}
                sidebarPane={groupRail.sidebarPane}
                metrics={metrics}
                first={line === "top"}
                last={line === lastLine}
                segment={isTitleLine ? (groupRail.end ? "end" : "branch") : "through"}
              />
            ) : null}
            <View
              className={cn(
                "flex-row gap-2",
                groupRail && "ml-2",
                isTitleLine ? "items-start" : "mt-1 items-center",
              )}
              style={{
                // A kept line holds one line of metadata even when it has nothing to show.
                minHeight: isTitleLine ? metrics.titleLineHeight : metrics.metadataLineHeight,
                paddingLeft: isTitleLine ? 0 : titleTextInset,
              }}
            >
              {isTitleLine ? props.titleLeading : null}
              {line === errorLine && props.error ? (
                <>
                  <Text className={cn("flex-1 text-xs", props.error.className)} numberOfLines={1}>
                    {props.error.text}
                  </Text>
                  {renderItems(
                    shown.filter((token) => !isTextItem(token) && token.id !== "spacer"),
                    isTitleLine,
                  )}
                </>
              ) : (
                renderItems(shown, isTitleLine)
              )}
              {line === "top" && (props.topTrailing || trailing) ? (
                <View
                  className="ml-auto shrink-0 flex-row items-center gap-1.5"
                  style={{ minHeight: metrics.titleLineHeight }}
                >
                  {props.topTrailing}
                  {trailing}
                </View>
              ) : null}
            </View>
            {isTitleLine && props.belowTitle ? (
              <View
                className={cn("mt-1", groupRail && "ml-2")}
                style={{ paddingLeft: titleTextInset }}
              >
                {props.belowTitle}
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
