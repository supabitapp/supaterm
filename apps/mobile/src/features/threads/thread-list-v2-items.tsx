import { useNavigation } from "@react-navigation/native";
import { threadCanStartHandoff } from "@supaterm/client-runtime/state/peerLinks";
import { formatModelSlugName } from "@supaterm/shared/model";
import type {
  GroupDifferences,
  ThreadGroupDot,
} from "@supaterm/client-runtime/state/thread-groups";

import * as Dialog from "../../components/ui/Dialog";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_GROUP_INSETS,
  THREAD_LIST_V2_GROUP_RAIL_LIGHT_OPACITY,
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDER_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  THREAD_LIST_V2_SCREEN_INSET_CLASS_NAME,
  THREAD_LIST_V2_SIDEBAR_INSET_CLASS_NAME,
  selectedThreadRowColors,
  getThreadListV2NewBranchMenuTitle,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { staleThreadRowEnvironmentIdsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { isEnvironmentConnected } from "@supaterm/client-runtime/connection";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@supaterm/client-runtime/state/thread-search";
import type { EnvironmentId, EnvironmentMachineKind, ThreadGroup } from "@supaterm/contracts";
import { resolveThreadListDurationStartedAt } from "@supaterm/client-runtime/state/thread-timing";
import {
  hasUnseenCompletion,
  isThreadRowConnectionStatus,
  resolveThreadRowShownStatus,
  resolveThreadRowStatus,
  type ThreadRowStatus as ThreadStatus,
} from "@supaterm/client-runtime/state/thread-row-status";
import {
  canSnooze,
  resolveSnoozePresets,
  type SnoozePreset,
} from "@supaterm/client-runtime/state/thread-snooze";
import type { SnoozePresetSetting } from "@supaterm/contracts/settings";
import { threadChipCopyTarget } from "@supaterm/client-runtime/thread-reference";
import type { MenuAction } from "@react-native-menu/menu";
import {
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
  type GestureResponderEvent,
  type TextLayoutEvent,
} from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { environmentPresentations } from "../../state/presentation";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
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
import { useThreadPr } from "../../state/use-thread-pr";
import { useThreadHasUnsentDraft } from "../../state/use-thread-has-unsent-draft";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { useCanMoveThreadWorkspace } from "./useThreadWorkspace";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import {
  addThreadToNewGroup,
  joinThreadGroup,
  removeThreadFromGroup,
  renameThreadGroup,
  ungroupThreadGroup,
} from "./threadGroupActions";
import { threadCanArchive } from "../home/threadArchive";
import {
  type ThreadListV2GroupHeading,
  threadListV2ShowMoreAccessibilityLabel,
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2ProviderStack,
  resolveThreadListV2SwipeActions,
  resolveThreadSwipeButtons,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
} from "./threadListV2";
import type { ThreadSwipePreferences } from "../../lib/threadSwipePreferences";
import { QueuedMessageIcon } from "./queued-message-icon";
import { UnsentDraftIcon } from "./unsent-draft-icon";
import { shouldRecedeThreadRow } from "./thread-row-emphasis";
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
import { ThreadListWorkingStatus } from "./thread-list-working-status";
import { resolveThreadListV2RowStatusLabel } from "./thread-list-row-status";
import { msg, T, useGT, useMessages, plural, part, type Msg } from "gt-react-native";

/**
 * Thread List v2 renders one flat native list: rich edge-to-edge rows for
 * active work and a receded done tail, all with native swipe and
 * long-press actions. State reads through colored status labels and text
 * hierarchy rather than card fills.
 */

interface StatusLabel {
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
}
const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadStatus, StatusLabel>> = {
  approval: {
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
  input: {
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
  },
  working: {
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
  },
  waiting: {
    icon: "circle.dashed.inset.filled",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
  },
  failed: {
    icon: "exclamationmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
  },
  limited: {
    icon: "exclamationmark.circle",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
  },
};
/** A row whose environment is checking in, so its content can be out of date. */
const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;
const FADED_CARD_STYLE = { opacity: 0.55 } as const;
const READY_STATUS_LABEL: StatusLabel = {
  icon: "checkmark.circle",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
};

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

const SIDEBAR_V2_ROW_RADIUS = 12;

export function threadRowStatusLabel(
  status: ThreadStatus,
  options: { readonly goalActive: boolean; readonly unread: boolean },
  resolve: Parameters<typeof resolveThreadListV2RowStatusLabel>[1],
) {
  const appearance =
    STATUS_LABEL_BY_STATUS[status] ?? (options.unread ? READY_STATUS_LABEL : undefined);
  const value = resolveThreadListV2RowStatusLabel(
    {
      status,
      isUnread: options.unread,
      goalActive: options.goalActive,
      mutedClassName: "text-foreground-muted",
    },
    resolve,
  );
  return appearance && value ? { ...appearance, ...value } : undefined;
}

export type ThreadRowStatusValue =
  | { readonly kind: "woke"; readonly onDismiss: () => void }
  | {
      readonly kind: "run";
      readonly label: StatusLabel & { readonly label: string };
      /** When the timer after the label started, or null for no timer. */
      readonly timerStartedAt: string | null;
    };

/** A thread row's run status, shared by the thread list and the Thread rows preview. */
export function ThreadRowStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly selected: boolean;
  readonly value: ThreadRowStatusValue;
}) {
  const gt = useGT();
  const { selected, value } = props;
  if (value.kind === "woke") {
    return (
      <Pressable
        className="-m-2.5 flex-row items-center gap-1 p-2.5"
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss Woke notification`}
        onPress={value.onDismiss}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="bell.badge"
          size={13}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
          }
          type="monochrome"
          weight="semibold"
        />
        <Text
          className={cn(
            "text-xs font-supaterm-bold",
            selected ? selectedThreadRowColors.foregroundClassName : "text-warning-foreground",
          )}
        >
          {gt({ context: "thread came back from snooze" })`Woke`}
        </Text>
      </Pressable>
    );
  }
  const { label } = value;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={label.icon}
        size={13}
        tintColorClassName={
          selected ? selectedThreadRowColors.iconTintClassName : label.iconTintClassName
        }
        type="monochrome"
        weight="semibold"
      />
      <ThreadListWorkingStatus
        className={cn(
          "text-xs font-supaterm-bold",
          selected ? selectedThreadRowColors.foregroundClassName : label.className,
        )}
        environmentId={props.environmentId}
        label={label.label}
        startedAt={value.timerStartedAt}
      />
    </View>
  );
}

function ThreadListV2Section(props: {
  readonly label: string;
  readonly count?: number;
  readonly icon?: ReactNode;
  readonly pane: "screen" | "sidebar";
  readonly disclosure?: {
    readonly expanded: boolean;
    readonly disabled?: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    readonly accessibilityHint: string;
  };
}) {
  const sidebarPane = props.pane === "sidebar";
  const textColorClassName = sidebarPane
    ? "text-drawer-foreground-muted"
    : "text-foreground-tertiary";
  const className = cn(
    "flex-row items-center gap-2.5",
    !props.disclosure && "mb-1.5 mt-4",
    sidebarPane ? THREAD_LIST_V2_SIDEBAR_INSET_CLASS_NAME : THREAD_LIST_V2_SCREEN_INSET_CLASS_NAME,
  );
  const content = (
    <>
      {props.icon}
      <View className="shrink flex-row items-center gap-1">
        <Text className={cn("shrink text-xs", textColorClassName)} numberOfLines={1}>
          {props.label}
        </Text>
        {props.count === undefined ? null : (
          <Text className={cn("shrink-0 text-xs tabular-nums", textColorClassName)}>
            ({props.count.toLocaleString()})
          </Text>
        )}
      </View>
      <View className={cn("h-px min-w-2 flex-1", sidebarPane ? "bg-drawer-border" : "bg-border")} />
      {props.disclosure ? (
        <DisclosureChevron
          expanded={props.disclosure.expanded}
          collapsedDirection="right"
          duration={THREAD_LIST_MOTION_DURATION}
          size={10}
          tintColorClassName={
            sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
          }
        />
      ) : null}
    </>
  );

  return props.disclosure ? (
    <Pressable
      accessibilityHint={props.disclosure.accessibilityHint}
      accessibilityLabel={props.disclosure.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{
        disabled: props.disclosure.disabled,
        expanded: props.disclosure.expanded,
      }}
      className={className}
      disabled={props.disclosure.disabled}
      onPress={props.disclosure.onToggle}
      style={({ pressed }) => ({ minHeight: 36, opacity: pressed ? 0.6 : 1 })}
    >
      {content}
    </Pressable>
  ) : (
    <View className={className}>{content}</View>
  );
}

const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane: "screen" | "sidebar";
}) {
  return <ThreadListV2Section {...props} />;
});

type ThreadListV2ShelfHeaderProps = {
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane: "screen" | "sidebar";
};

const TRIAGE_MENU_ACTION_IDS = new Set(["select", "mark-done", "snooze", "reopen", "unsnooze"]);

const SHELF_COPY = {
  active: {
    label: msg({ context: "thread list section" })`Active`,
    count: ({ count }: { count: number }) =>
      msg`${plural({ count }, { one: part`${{ count }} active thread`, other: part`${{ count }} active threads` })}`,
    collapse: msg("Collapses the active threads."),
    expand: msg("Expands the active threads."),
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

function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = m(copy.label);
  return (
    <ThreadListV2Section
      label={label}
      count={props.expanded ? undefined : props.count}
      pane={props.pane}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: props.onToggle,
        accessibilityLabel: m(copy.count({ count: props.count })),
        accessibilityHint: m(props.expanded ? copy.collapse : copy.expand),
      }}
    />
  );
}

export const ThreadListV2GroupHeader = memo(function ThreadListV2GroupHeader(props: {
  readonly groupKey: string;
  readonly label: string;
  readonly project?: EnvironmentProject | null;
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled?: boolean;
  readonly onToggle: (groupKey: string) => void;
  readonly pane: "screen" | "sidebar";
}) {
  const gt = useGT();
  const { groupKey, onToggle, project } = props;
  return (
    <ThreadListV2Section
      label={props.label}
      count={props.expanded ? undefined : props.count}
      icon={
        project ? (
          <ProjectFavicon
            environmentId={project.environmentId}
            faviconPath={project.faviconPath}
            projectIcon={project.projectIcon}
            size={15}
            projectTitle={project.title}
            workspaceRoot={project.workspaceRoot}
          />
        ) : undefined
      }
      pane={props.pane}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: () => onToggle(groupKey),
        accessibilityLabel: gt`${{ label: props.label }}, ${plural({ count: props.count }, { one: part`${{ count: props.count }} thread`, other: part`${{ count: props.count }} threads` })}`,
        accessibilityHint: props.expanded
          ? gt`Collapses the ${{ label: props.label }} threads.`
          : gt`Expands the ${{ label: props.label }} threads.`,
      }}
    />
  );
});

const GROUP_DOT_CLASS_NAME: Record<ThreadGroupDot, string> = {
  attention: "bg-warning-foreground",
  failed: "bg-danger-foreground",
  unread: "bg-adaptive-emerald-600-400",
  working: "bg-adaptive-sky-600-400",
};

const GROUP_RAIL_ELBOW_WIDTH = 8;
const GROUP_RAIL_RADIUS = 4;

function ThreadGroupRail(props: {
  readonly end: boolean;
  readonly active: boolean;
  readonly sidebarPane: boolean;
}) {
  const color = props.sidebarPane ? "border-drawer-foreground" : "border-foreground";
  const opacity =
    useControlTheme().colorScheme === "dark"
      ? { idle: 0.2, active: 0.4 }
      : THREAD_LIST_V2_GROUP_RAIL_LIGHT_OPACITY;
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      className={props.sidebarPane ? undefined : THREAD_LIST_V2_GROUP_INSETS.railClassName}
      style={{
        position: "absolute",
        ...(props.sidebarPane ? { left: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.paddingHorizontal } : {}),
        marginLeft: 6,
        top: 0,
        bottom: 0,
        width: GROUP_RAIL_ELBOW_WIDTH,
        opacity: props.active ? opacity.active : opacity.idle,
      }}
    >
      {props.end ? null : (
        <View
          className={color}
          style={{
            position: "absolute",
            left: 0,
            top: "50%",
            marginTop: -GROUP_RAIL_RADIUS,
            bottom: 0,
            borderLeftWidth: 1,
          }}
        />
      )}
      <View
        className={color}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: GROUP_RAIL_ELBOW_WIDTH,
          height: "50%",
          borderLeftWidth: 1,
          borderBottomWidth: 1,
          borderBottomLeftRadius: GROUP_RAIL_RADIUS,
        }}
      />
    </View>
  );
}

const GROUP_MENU_ACTION_IDS = { rename: "group:rename", ungroup: "group:ungroup" } as const;

export const ThreadListV2ThreadGroupHeader = memo(function ThreadListV2ThreadGroupHeader(props: {
  readonly heading: ThreadListV2GroupHeading;
  readonly sharedWakeLabelText: string | undefined;
  readonly canEdit: boolean;
  readonly pane?: "screen" | "sidebar";
  readonly onToggle: (heading: ThreadListV2GroupHeading) => void;
}) {
  const gt = useGT();
  const { heading } = props;
  const { fontScale } = useWindowDimensions();
  const projectIconSize = useScaledTextRole("body").fontSize * 1.25 * fontScale;
  const sidebarPane = props.pane === "sidebar";
  const mutedText = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const mutedTint = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";
  const { colors: theme } = useControlTheme();
  const inactiveNameColor = flattenThemeColor(
    themeColorWithAlpha(
      theme[sidebarPane ? "--color-drawer-foreground" : "--color-foreground"],
      0.25,
    ),
    theme[sidebarPane ? "--color-drawer-foreground-muted" : "--color-foreground-muted"],
  );
  const countLabel = `${heading.count}${heading.partial ? "+" : ""}`;
  const pullRequestLabel = `${heading.pullRequestCount}${heading.partial ? "+" : ""}`;
  const menuActions: MenuAction[] = [
    {
      id: GROUP_MENU_ACTION_IDS.rename,
      title: gt`Rename group`,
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
  const onMenuAction = ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
    if (!props.canEdit) return;
    if (nativeEvent.event === GROUP_MENU_ACTION_IDS.rename) renameThreadGroup(heading.group);
    if (nativeEvent.event === GROUP_MENU_ACTION_IDS.ungroup) ungroupThreadGroup(heading.group);
  };
  const accessibilityLabel = [
    heading.group.name,
    gt`${plural(
      { count: heading.count },
      {
        one: part`${{ shown: countLabel }} thread`,
        other: part`${{ shown: countLabel }} threads`,
      },
    )}`,
    ...(props.sharedWakeLabelText ? [props.sharedWakeLabelText] : []),
    ...(heading.pullRequestCount > 0
      ? [
          gt`${plural(
            { count: heading.pullRequestCount },
            {
              one: part`${{ shown: pullRequestLabel }} thread with a pull request`,
              other: part`${{ shown: pullRequestLabel }} threads with a pull request`,
            },
          )}`,
        ]
      : []),
  ].join(", ");
  return (
    <View
      className={cn(
        "mt-1 flex-row items-center pr-1",
        !sidebarPane && THREAD_LIST_V2_GROUP_INSETS.headingClassName,
      )}
      style={{
        marginLeft: THREAD_LIST_V2_GROUP_INSETS.marginLeft,
        ...(sidebarPane ? { paddingLeft: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.paddingHorizontal } : {}),
      }}
    >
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
          <View style={{ width: projectIconSize, alignItems: "flex-start" }}>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName={mutedTint}
              type="monochrome"
              style={{ transform: [{ rotate: heading.collapsed ? "-90deg" : "0deg" }] }}
            />
          </View>
          <Text
            className={cn(
              "min-w-0 flex-1 text-sm font-supaterm-medium",
              heading.active && (sidebarPane ? "text-drawer-foreground" : "text-foreground"),
            )}
            style={heading.active ? undefined : { color: inactiveNameColor }}
            numberOfLines={1}
          >
            {heading.group.name}
          </Text>
          {heading.dot ? (
            <View className={cn("h-1.5 w-1.5 rounded-full", GROUP_DOT_CLASS_NAME[heading.dot])} />
          ) : null}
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
    </View>
  );
});

export const ThreadListV2PinnedShelfHeader = memo(function ThreadListV2PinnedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="pinned" />;
});

export const ThreadListV2ActiveShelfHeader = memo(function ThreadListV2ActiveShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="active" />;
});

export const ThreadListV2WorkingShelfHeader = memo(function ThreadListV2WorkingShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="working" />;
});

export const ThreadListV2SnoozedShelfHeader = memo(function ThreadListV2SnoozedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="snoozed" />;
});

export const ThreadListV2DoneShelfHeader = memo(function ThreadListV2DoneShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="done" />;
});

export const ThreadListV2ShowMoreRow = memo(function ThreadListV2ShowMoreRow(props: {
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
          ? threadListV2ShowMoreAccessibilityLabel(props.hiddenCount, messages)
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

/**
 * Unsent work reads like the thread card it will become. "Sends on reconnect" stays uncolored
 * because nothing is asked of the user; "Draft" uses the web sidebar's amber pen for work waiting
 * on the user.
 */
export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly selected?: boolean;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane: "screen" | "sidebar";
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider?: boolean;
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
  const { pendingTask, onSelectPendingTask, onDeletePendingTask } = props;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const projectIconSize = titleTypography.fontSize * 1.25 * fontScale;
  const machineIconSize = metadataTypography.fontSize * fontScale;
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  const theme = useUniwindTheme();
  const dormant = useSwipeRowDormant(props.activationKey);
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected ?? false;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  const isDraft = pendingTask.kind === "draft";
  const projectCwd = props.project?.workspaceRoot || null;
  // Drafts only; the reads are shared per-project atoms, and queued rows skip them.
  const projectDefaults = useNewTaskProjectDefaults(isDraft ? props.project : null);
  const draftDefaults = {
    canChooseWorkspace: !projectDefaults.isScratch,
    defaultMode: projectDefaults.defaultWorkspaceMode,
    defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
  };
  const draftBranchRefs = useBranches({
    environmentId: pendingTask.environmentId,
    cwd:
      isDraft && pendingDraftBranchNeedsRefs(pendingTask.draft, draftDefaults) ? projectCwd : null,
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

  const titleTextInset = props.project ? projectIconSize + 8 : 0;
  const rowContent = (
    <>
      <View className="flex-row items-start gap-2">
        {props.project ? (
          <View className="justify-center" style={{ height: titleLineHeight }}>
            <ProjectFavicon
              environmentId={pendingTask.environmentId}
              faviconPath={props.project.faviconPath}
              projectIcon={props.project.projectIcon}
              size={projectIconSize}
              projectTitle={props.project.title}
              workspaceRoot={props.project.workspaceRoot}
              fallbackProjects={props.projectIconFallbacks ?? []}
            />
          </View>
        ) : null}
        <Text
          className={cn(
            "flex-1 text-base font-supaterm-medium",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
          )}
          numberOfLines={2}
          onTextLayout={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  const firstLine = nativeEvent.lines[0];
                  if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
                    setTitleLineHeight(firstLine.height);
                  }
                }
              : undefined
          }
        >
          {pendingTask.title}
        </Text>
        {isDraft ? (
          <View className="flex-row items-center gap-1" style={{ minHeight: titleLineHeight }}>
            <SymbolView
              name="square.and.pencil"
              size={13}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.iconTintClassName
                  : "accent-adaptive-amber-700-300"
              }
              type="monochrome"
              weight="semibold"
            />
            <Text
              className={cn(
                "text-xs font-supaterm-bold",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : "text-adaptive-amber-700-300",
              )}
            >
              <T>Draft</T>
            </Text>
          </View>
        ) : null}
      </View>
      {!isDraft ? (
        <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
          <Text
            className={cn(
              "text-xs",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.tertiaryForegroundClassName,
            )}
          >
            <T>Sends on reconnect</T>
          </Text>
        </View>
      ) : null}
      {branch || props.environmentLabel ? (
        <View className="mt-1 flex-row items-center gap-1" style={{ paddingLeft: titleTextInset }}>
          {props.environmentLabel && props.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={props.environmentMachine}
              size={machineIconSize}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.mutedIconTintClassName
                  : rowAppearance.tertiaryIconTintClassName
              }
            />
          ) : null}
          <Text
            className={cn(
              "shrink text-xs",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName,
            )}
            numberOfLines={1}
          >
            {branch ? (
              <Text
                className={cn(
                  "font-mono text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
              >
                {branch}
              </Text>
            ) : null}
            {branch && props.environmentLabel ? "  ·  " : null}
            {props.environmentLabel ? (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {props.environmentLabel}
              </Text>
            ) : null}
          </Text>
        </View>
      ) : null}
    </>
  );

  const renderRow = (close: () => void) => (
    <Menu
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
        accessibilityHint={
          isDraft
            ? gt`Opens the draft in the new task composer. Swipe left to discard.`
            : gt`Sends when the environment reconnects. Opens the task for editing. Swipe left to delete.`
        }
        accessibilityLabel={pendingTask.title}
        accessibilityRole="button"
        accessibilityState={{ selected: props.selected ?? false }}
        key={pendingTask.key}
        className={rowAppearance.className}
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
            <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
            {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
              <View className={THREAD_LIST_V2_ROW_DIVIDER_CLASS_NAME} />
            ) : null}
          </View>
        )}
      </RowPressable>
    </Menu>
  );
  const pendingDivider = props.showPendingDivider ? (
    <ThreadListV2SectionDivider
      label={
        isDraft
          ? gt({ context: "section of unsent drafts" })`Drafts`
          : gt({ context: "section of tasks not yet sent" })`Unsent`
      }
      pane={props.pane}
    />
  ) : null;

  return (
    <View key={pendingTask.key}>
      {pendingDivider}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={pendingTask.key}
        backgroundColor={theme[sidebarPane ? "--color-drawer" : "--color-screen"]}
        containerStyle={
          sidebarPane ? { borderRadius: SIDEBAR_V2_ROW_RADIUS, overflow: "hidden" } : undefined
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
});

export const ThreadListV2Row = memo(function ThreadListV2Row(props: {
  readonly outline?: GroupDifferences | undefined;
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
  readonly snoozePresetMinute: string | undefined;
  readonly resolvedSnoozePresets: ReadonlyArray<SnoozePreset> | undefined;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly showProjectIcon?: boolean;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly threadSwipes?: ThreadSwipePreferences;
  readonly pane: "screen" | "sidebar";
  readonly showTrailingDivider?: boolean;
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
  readonly canMoveThreads: boolean;
  readonly canGroupThreads?: boolean;
  readonly threadGroups?: ReadonlyArray<ThreadGroup>;
  /** Server supports the Arrange threads sheet (pin reordering). */
  readonly arrangeSupported?: boolean;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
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
  const iconProject = props.showProjectIcon === false ? null : props.project;
  const environmentConnected = useAtomValue(
    environmentPresentations.presentationAtom(thread.environmentId),
    isEnvironmentConnected,
  );
  const selectionMode = props.selectionMode === true;
  const multiSelected = selectionMode && props.multiSelected === true;
  const dormant = useSwipeRowDormant(props.activationKey);

  const { providerStack, providerIconUrl } = useMemo(() => {
    const provider = props.providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return {
      providerStack: resolveThreadListV2ProviderStack(thread, props.providers),
      providerIconUrl: provider?.iconUrl,
    };
  }, [thread, props.providers]);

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
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  const grouped = props.outline !== undefined;
  const swipeContainerStyle =
    grouped && rowAppearance.swipeContainerStyle
      ? { ...rowAppearance.swipeContainerStyle, marginVertical: 0 }
      : rowAppearance.swipeContainerStyle;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  // The selected thread shows its own composer in the detail pane.
  const hasUnsentDraft = useThreadHasUnsentDraft(threadKey) && !selected;
  const isRegeneratingTitle = thread.titleRegeneration != null;

  const rawStatus = resolveThreadRowStatus(thread);
  const status = resolveThreadRowShownStatus(thread);
  const showsConnection = isThreadRowConnectionStatus(status);
  const isUnread = status === "ready" && hasUnseenCompletion(thread);
  const showsWoke = status === "ready" && props.wokeAt !== null;
  const syncing = useAtomValue(staleThreadRowEnvironmentIdsAtom, (ids) =>
    ids.has(thread.environmentId),
  );
  // A completion read from rows that are still checking in can be old news.
  const showsUnread = isUnread && !syncing;
  const rowStatusLabel = resolveThreadListV2RowStatusLabel(
    {
      status,
      isUnread: showsUnread,
      goalActive: thread.goal?.status === "active",
      mutedClassName: selected
        ? selectedThreadRowColors.mutedForegroundClassName
        : rowAppearance.mutedForegroundClassName,
    },
    m,
  );
  const durationStartedAt =
    status === "working" || status === "waiting"
      ? resolveThreadListDurationStartedAt(thread)
      : null;
  const statusAppearance =
    STATUS_LABEL_BY_STATUS[status] ?? (showsUnread ? READY_STATUS_LABEL : undefined);
  const statusLabel =
    rowStatusLabel === undefined || statusAppearance === undefined
      ? undefined
      : {
          ...rowStatusLabel,
          icon: statusAppearance.icon,
          iconTintClassName:
            status === "waiting"
              ? rowAppearance.mutedIconTintClassName
              : statusAppearance.iconTintClassName,
        };
  const recede = shouldRecedeThreadRow({ status, selected });
  const pendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  // Busy rows already fade, and rows that ask for something or wait to send stay clear.
  const syncDimmed = syncing && status === "ready" && !pendingSync;
  // The timestamp is precomputed on the list item (same stamps the done
  // tail sorts by) so a minute tick only re-renders rows that draw it.
  // List items keep marked text so they stay the same objects across a language switch.
  const timeLabel = pendingSync ? gt`Waiting to sync` : props.timeLabel && m(props.timeLabel);
  const snoozeWakeLabelText =
    props.snoozeWakeLabelText === undefined ? undefined : m(props.snoozeWakeLabelText);
  const hostPressure = useThreadHostPressureNote(thread.environmentId, thread.id);
  const baseAccessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: thread.title,
      variant,
      woke: showsWoke,
      statusLabel: statusLabel?.label,
      // Work whose environment is not connected shows that state where its time would be.
      timeLabel: !showsConnection || pendingSync ? timeLabel : (rowStatusLabel?.label ?? timeLabel),
      snoozeWakeLabel:
        !showsConnection && snoozedRow && !pendingSync ? snoozeWakeLabelText : undefined,
      providerNameLabel,
      hasUnsentDraft,
      hasQueuedMessages: props.hasQueuedMessages === true,
      regeneratingTitle: isRegeneratingTitle,
    },
    m,
  );
  const rowAccessibilityLabel =
    hostPressure === null
      ? baseAccessibilityLabel
      : `${baseAccessibilityLabel}, ${hostPressure.title}`;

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
  const { canOperateThread, triageOnly } = props;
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
    ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListV2SwipeActions({
    variant,
    markDoneSupported: props.markDoneSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  const [snoozePresetClock, setSnoozePresetClock] = useState(() => ({
    minute: props.snoozePresetMinute,
    now: new Date(),
  }));
  if (snoozePresetClock.minute !== props.snoozePresetMinute) {
    // oxlint-disable-next-line react/purity -- Resamples the preset clock only when the preset minute changes.
    setSnoozePresetClock({ minute: props.snoozePresetMinute, now: new Date() });
  }
  const snoozePresets = useMemo(
    () =>
      swipeActions.secondary !== "snooze"
        ? ([] as const)
        : props.snoozePresetMinute && props.resolvedSnoozePresets
          ? props.resolvedSnoozePresets
          : resolveSnoozePresets(snoozePresetClock.now, {
              ...(props.snoozePresets ? { presets: props.snoozePresets } : {}),
              resolve: m,
            }),
    [
      m,
      props.resolvedSnoozePresets,
      props.snoozePresetMinute,
      props.snoozePresets,
      snoozePresetClock.now,
      swipeActions.secondary,
    ],
  );
  const snoozePresetActions = useMemo(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…`, subtitle: "" },
    ],
    [gt, snoozePresets],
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
    thread.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(thread.handoff) &&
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
  const secondaryMetaItems = useMemo<MenuAction[]>(
    () => [
      ...(thread.latestRun?.completedAt != null && threadCanArchive(thread.runtime)
        ? [{ id: "mark-unread", title: gt`Mark unread`, image: "envelope.badge" }]
        : []),
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: props.titleRegenerationSupported,
          isRegenerating: isRegeneratingTitle,
        },
        m,
      ),
    ],
    [
      props.titleRegenerationSupported,
      thread.latestRun,
      thread.runtime,
      isRegeneratingTitle,
      gt,
      m,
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
              title: getThreadListV2NewBranchMenuTitle(thread.branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
    ];
    const trailingActions: MenuAction[] = [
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
      { id: "copy-thread", title: gt`Copy thread`, image: "text.bubble" },
      { id: "copy-thread-id", title: gt`Copy thread ID`, image: "doc.on.doc" },
    ];
    const archiveAction = localized(LEGACY_MENU_ACTIONS[0]!);
    const trailingWithArchive = [...trailingActions, ...autoMarkDoneMenuItems, archiveAction];
    if (snoozedRow) {
      return layoutThreadListV2RowMenuActions(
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
      return layoutThreadListV2RowMenuActions(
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
      return layoutThreadListV2RowMenuActions(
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
    return layoutThreadListV2RowMenuActions(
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
    canReopen,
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
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "select") {
        onStartMultiSelect?.(thread);
        return;
      }
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "group:new") addThreadToNewGroup(thread);
      if (nativeEvent.event === "group:remove") removeThreadFromGroup(thread);
      if (nativeEvent.event.startsWith("group:join:")) {
        const id = nativeEvent.event.slice("group:join:".length);
        const group = props.threadGroups?.find((candidate) => candidate.id === id);
        if (group) joinThreadGroup(thread, group);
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
      if (nativeEvent.event === "mark-unread") {
        void markThreadUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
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
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListV2SnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets: snoozePresets,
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
      props.threadGroups,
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
        swipeHint: gt`Opens the thread. Swipe left for the archive action.`,
        secondarySwipeHint: gt`Opens the thread. Swipe left for archive and snooze actions.`,
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt`Wake ${{ title: thread.title }} now`,
        icon: "clock" as const,
        label: gt({ context: "verb, thread action" })`Wake`,
        swipeHint: gt`Opens the thread. Swipe left for the wake action.`,
        secondarySwipeHint: gt`Opens the thread. Swipe left for wake and done actions.`,
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "reopen"
      ? {
          accessibilityLabel: gt`Reopen ${{ title: thread.title }}`,
          icon: "arrow.uturn.backward" as const,
          label: gt({ context: "verb, thread action" })`Reopen`,
          swipeHint: gt`Opens the thread. Swipe left for the reopen action.`,
          secondarySwipeHint: gt`Opens the thread. Swipe left for reopen and snooze actions.`,
          onPress: handleReopen,
        }
      : {
          accessibilityLabel: gt`Mark as Done ${{ title: thread.title }}`,
          icon: "checkmark" as const,
          label: gt({ context: "verb, marks the thread as Done" })`Done`,
          swipeHint: gt`Opens the thread. Swipe left for the done action.`,
          secondarySwipeHint: gt`Opens the thread. Swipe left for done and snooze actions.`,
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
        onPress: () =>
          Dialog.choose(
            title,
            snoozePresetActions.map((item) => ({
              text: [item.title, item.subtitle].filter(Boolean).join(" · "),
              onPress: () => handleMenuAction({ nativeEvent: { event: item.id } }),
            })),
          ),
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
  const swipeAccessibilityHint =
    !canUseMenu || !primaryAction
      ? gt`Opens the thread`
      : primaryAction === defaultAction &&
          (secondaryAction === null || buttons.secondary === swipeActions.secondary)
        ? secondaryAction === null
          ? defaultAction.swipeHint
          : defaultAction.secondarySwipeHint
        : gt`Opens the thread. Swipe left for ${{ actions: [primaryAction.label, secondaryAction?.label].filter(Boolean).join(", ") }}.`;

  const projectIconFallbacks = props.projectIconFallbacks ?? [];
  const muteTitle =
    status === "ready" &&
    !selected &&
    !isUnread &&
    !showsWoke &&
    !multiSelected &&
    !syncing &&
    !pendingSync &&
    !isRegeneratingTitle;
  const titleColor = selected
    ? selectedThreadRowColors.foregroundClassName
    : muteTitle
      ? rowAppearance.mutedForegroundClassName
      : rowAppearance.foregroundClassName;
  const rowItemContent: ThreadRowItemContent = {
    environmentId: thread.environmentId,
    title: thread.title,
    titleClassName: cn(
      "text-base",
      !recede && "font-supaterm-medium",
      titleColor,
      isRegeneratingTitle && "opacity-55",
    ),
    project: iconProject,
    projectIconFallbacks,
    branch: thread.branch,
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
          nameLabel: props.outline?.model
            ? formatModelSlugName(thread.modelSelection.model)
            : providerNameLabel,
          earlier: props.outline ? [] : providerStack.slice(0, -1),
        }
      : null,
    subagents: thread.runningSubagentCount ?? 0,
    timeLabel: !showsConnection || pendingSync ? timeLabel : (rowStatusLabel?.label ?? timeLabel),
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
    (rawStatus === "failed" || rawStatus === "limited") && Boolean(thread.runtime?.lastError);
  const cardContent = (
    <ThreadRowLines
      content={rowItemContent}
      layout={props.outline?.layout ?? props.rowLayout}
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
      topTrailing={
        <>
          {hasUnsentDraft ? <UnsentDraftIcon /> : null}
          {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
          {pinnedRow ? (
            <SymbolView
              name="pin"
              size={11}
              tintColorClassName={rowAppearance.mutedIconTintClassName}
              type="monochrome"
            />
          ) : null}
          {hostPressure ? (
            <ThreadHostPressureIcon
              note={hostPressure}
              tintColorClassName={
                selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
              }
            />
          ) : null}
        </>
      }
      status={
        showsWoke ? (
          <ThreadRowStatus
            selected={selected}
            environmentId={thread.environmentId}
            value={{ kind: "woke", onDismiss: handleAcknowledgeWoke }}
          />
        ) : statusLabel ? (
          <ThreadRowStatus
            selected={selected}
            environmentId={thread.environmentId}
            value={{ kind: "run", label: statusLabel, timerStartedAt: durationStartedAt }}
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
        ) : null
      }
    />
  );

  const dimmedCardContent = (
    <View style={recede ? FADED_CARD_STYLE : syncDimmed ? SYNC_DIMMED_STYLE : undefined}>
      {cardContent}
    </View>
  );
  const fadedCardContent = grouped ? (
    <View className="pl-2" style={{ marginLeft: metrics.projectIconSize }}>
      {dimmedCardContent}
      {snoozedRow && snoozeWakeLabelText ? (
        <Text className={cn("text-xs", rowItemContent.tone.text)}>{snoozeWakeLabelText}</Text>
      ) : null}
    </View>
  ) : (
    dimmedCardContent
  );

  const selectionCheckbox = selectionMode ? (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      className="justify-center"
      style={variant === "card" ? { height: metrics.titleLineHeight } : undefined}
    >
      <View
        className={cn(
          "items-center justify-center",
          multiSelected ? "border-primary bg-primary" : "border-secondary-border bg-transparent",
        )}
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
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

  const selectableCardContent = selectionMode ? (
    <View className="flex-row items-start gap-3">
      {selectionCheckbox}
      <View className="min-w-0 flex-1">{fadedCardContent}</View>
    </View>
  ) : (
    fadedCardContent
  );

  const selectionHint = multiSelected ? gt`Deselects this thread.` : gt`Selects this thread.`;
  const cardStyle =
    multiSelected && !selected
      ? { ...rowAppearance.cardStyle, backgroundColor: theme["--color-thread-hover"] }
      : rowAppearance.cardStyle;
  const slimStyle =
    multiSelected && !selected
      ? { ...rowAppearance.style, backgroundColor: theme["--color-thread-hover"] }
      : rowAppearance.style;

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
  const rowContent = (close: () => void) =>
    variant === "card" || props.outline ? (
      <RowPressable
        key={threadKey}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        className={cn(
          rowAppearance.className,
          grouped && "min-h-[44px] justify-center android:min-h-[48px]",
        )}
        accessibilityHint={selectionMode ? selectionHint : swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        accessibilityActions={selectionMode ? undefined : rowAccessibilityActions}
        onAccessibilityAction={
          selectionMode
            ? undefined
            : (event) => {
                if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
                if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
                if (event.nativeEvent.actionName === "hostPressure" && hostPressure) {
                  showThreadHostPressureNote(hostPressure);
                }
              }
        }
        {...rowPress(close)}
        style={cardStyle}
      >
        {grouped ? (
          <ThreadGroupRail
            end={props.groupEnd === true}
            active={props.groupActive === true}
            sidebarPane={sidebarPane}
          />
        ) : null}
        {sidebarPane ? (
          <View className={cn(!environmentConnected && "opacity-50")}>{selectableCardContent}</View>
        ) : (
          <View>
            <View
              className={cn(
                THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
                !environmentConnected && "opacity-50",
              )}
            >
              {selectableCardContent}
            </View>
            {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
              grouped && !props.groupEnd ? (
                <View className="ml-[28px]">
                  <View
                    className="h-px bg-border-subtle"
                    style={{ marginLeft: metrics.projectIconSize }}
                  />
                </View>
              ) : (
                <View className={THREAD_LIST_V2_ROW_DIVIDER_CLASS_NAME} />
              )
            ) : null}
          </View>
        )}
      </RowPressable>
    ) : (
      <RowPressable
        key={threadKey}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        accessibilityHint={selectionMode ? selectionHint : swipeAccessibilityHint}
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        className={rowAppearance.className}
        {...rowPress(close)}
        style={slimStyle}
      >
        {/* Done history recedes: dimmed favicon + muted title. */}
        <View
          style={syncDimmed ? SYNC_DIMMED_STYLE : undefined}
          className={cn(
            THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
            "min-h-[44px] flex-row items-center gap-2 py-2",
            sidebarPane && THREAD_LIST_V2_SIDEBAR_INSET_CLASS_NAME,
            !environmentConnected && "opacity-50",
          )}
        >
          {selectionCheckbox}
          {iconProject ? (
            <View className="opacity-40">
              <ProjectFavicon
                environmentId={thread.environmentId}
                faviconPath={iconProject.faviconPath}
                projectIcon={iconProject.projectIcon}
                size={projectIconSize}
                projectTitle={iconProject.title}
                workspaceRoot={iconProject.workspaceRoot}
                fallbackProjects={projectIconFallbacks}
              />
            </View>
          ) : null}
          <View className="min-w-0 flex-1">
            <Text
              className={cn(
                "text-base",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : rowAppearance.mutedForegroundClassName,
                isRegeneratingTitle && "opacity-55",
              )}
              numberOfLines={1}
            >
              {thread.title}
            </Text>
            {providerNameLabel ? (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                ellipsizeMode="middle"
                numberOfLines={1}
              >
                {providerNameLabel}
              </Text>
            ) : null}
            {props.searchMatch ? (
              <ThreadSearchMatchExcerpt
                sidebar={sidebarPane}
                match={props.searchMatch}
                query={props.searchQuery ?? ""}
                selected={selected}
              />
            ) : null}
          </View>
          {hasUnsentDraft ? <UnsentDraftIcon /> : null}
          {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
          <Text
            className={cn(
              "font-mono text-sm tabular-nums",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.tertiaryForegroundClassName,
            )}
          >
            {pendingSync
              ? timeLabel
              : showsConnection
                ? rowStatusLabel?.label
                : snoozedRow && snoozeWakeLabelText !== undefined
                  ? snoozeWakeLabelText
                  : timeLabel}
          </Text>
        </View>
      </RowPressable>
    );

  if (selectionMode || !canUseMenu)
    return <View style={swipeContainerStyle}>{rowContent(() => {})}</View>;

  const withMenu = (close: () => void) => (
    <Menu
      accessibilityLabel={rowAccessibilityLabel}
      actions={
        triageOnly
          ? menuActions.filter((action) => TRIAGE_MENU_ACTION_IDS.has(action.id ?? ""))
          : menuActions
      }
      onPressAction={handleMenuAction}
      shouldOpenOnLongPress
    >
      {rowContent(close)}
    </Menu>
  );
  return (
    <View collapsable={false}>
      {customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      {!primaryAction ? (
        <View style={swipeContainerStyle}>{withMenu(() => {})}</View>
      ) : (
        <ThreadSwipeable
          dormant={dormant}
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
          onSwipeableWillOpen={props.onSwipeableWillOpen}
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
});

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
  readonly projectIconFallbacks?: ComponentProps<typeof ProjectFavicon>["fallbackProjects"];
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
    /** Providers the thread was handed off from, oldest first. */
    readonly earlier?: ReadonlyArray<ThreadListProvider>;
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
        <ProjectFavicon
          environmentId={content.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          size={metrics.projectIconSize}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          fallbackProjects={content.projectIconFallbacks ?? []}
        />
      ) : null;
    case "projectName":
      return project ? (
        <Text className={cn("text-xs", tone.text)} numberOfLines={1}>
          {project.title}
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
    case "branch":
      return content.branch ? (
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
              {content.branch}
            </Text>
          )}
        </View>
      ) : null;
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
          {agents.earlier?.map((provider) => (
            // Clipped, not covered: the next logo starts 6px in, and a clip holds on any row
            // background, including the hover one.
            <View key={provider.instanceId} className="mr-px w-[5px] overflow-hidden opacity-30">
              <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={12} />
            </View>
          ))}
          <ProviderInstanceIcon
            iconUrl={agents.iconUrl}
            provider={agents.instance.driverKind}
            size={14}
            displayName={agents.instance.displayName}
            accentColor={agents.instance.accentColor}
            showBadge={agents.instance.showBadge}
            surfaceColor={tone.providerSurfaceColor}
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

/** The lines of a thread card, laid out as `layout` says. */
export function ThreadRowLines(props: {
  readonly content: ThreadRowItemContent;
  readonly layout: SidebarRowLayout;
  /** A failed run's error, shown on the line under the title. */
  readonly error?: { readonly text: string; readonly className: string } | null;
  /** The run status. It takes the Time item's place, or ends the top line when Time is hidden. */
  readonly status?: ReactNode;
  readonly topTrailing?: ReactNode;
  readonly belowTitle?: ReactNode;
}) {
  const { content, layout } = props;
  const { metrics } = content;
  const status = props.status ?? null;
  const nodes = new Map<SidebarRowToken, ReactNode>();
  const itemNode = (token: SidebarRowToken) => {
    if (nodes.has(token)) return nodes.get(token);
    const node =
      token.id === "time" && status !== null ? status : threadRowItemNode(token, content);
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
  const titleTextInset = layout[titleLine]
    .slice(
      0,
      layout[titleLine].findIndex((token) => token.id === "title"),
    )
    .some((token) => token.id === "projectIcon" && content.project)
    ? metrics.projectIconSize + 8
    : 0;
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
      {(["top", "middle", "bottom"] as const).map((line) => {
        const tokens = lines[line];
        if (tokens === null) return null;
        const isTitleLine = line === titleLine;
        const shown =
          line === "top" && slotTime ? tokens.filter((token) => token !== slotTime) : tokens;
        return (
          <View key={line}>
            <View
              className={cn("flex-row gap-2", isTitleLine ? "items-start" : "mt-1 items-center")}
              style={{
                // A kept line holds one line of metadata even when it has nothing to show.
                minHeight: isTitleLine ? metrics.titleLineHeight : metrics.metadataLineHeight,
                paddingLeft: isTitleLine ? 0 : titleTextInset,
              }}
            >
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
              {line === "top" ? (
                <View
                  className="ml-auto flex-row items-center gap-1.5"
                  style={{ minHeight: metrics.titleLineHeight }}
                >
                  {props.topTrailing}
                  {trailing}
                </View>
              ) : null}
            </View>
            {isTitleLine && props.belowTitle ? (
              <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
                {props.belowTitle}
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
