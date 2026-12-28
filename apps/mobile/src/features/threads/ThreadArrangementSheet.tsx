import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import { effectiveSnoozed } from "@supaterm/client-runtime/state/thread-snooze";
import { adjacentGroupMembers } from "@supaterm/client-runtime/state/thread-groups";
import { sortInboxThreadsByReturn } from "@supaterm/client-runtime/state/thread-inbox";
import {
  placePinnedGroups,
  threadArrangementPreviewTops,
} from "@supaterm/client-runtime/state/thread-groups";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Haptics from "expo-haptics";
import { Animated, Modal, Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { threadDragGapOffset } from "./threadDragGap";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { deriveThreadArrangementSizing } from "../../lib/layout";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  steadyNavigationThreadShellsAtom,
  steadyShellsHoldingEnvironmentIdsAtom,
  useLiveThreadRows,
} from "../../state/threads";
import { sortDoneThreads } from "@supaterm/client-runtime/state/thread-sort";
import {
  showMoreOlderDone,
  useOlderDoneShelf,
  useOlderDoneShelfGrowth,
} from "../../state/olderDoneShelf";
import {
  pendingThreadOrderAtom,
  threadDropBusyAtom,
  threadArrangementOpenAtom,
} from "../../state/thread-order";
import { queuedThreadKeysAtom } from "../../state/use-thread-outbox";
import { useThreadListActions } from "../home/useThreadListActions";
import {
  canMoveThreadToActive,
  createThreadMovePlanner,
  threadDragAction,
  type ThreadMoveDestination,
} from "./threadOrder";
import {
  getThreadListOrderedSection,
  THREAD_LIST_DONE_INITIAL_COUNT,
  THREAD_LIST_DONE_PAGE_COUNT,
  threadListInboxReturns,
} from "./threadList";
import { useThreadListNow } from "./use-thread-list-now";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { T, useGT, useMessages } from "gt-react-native";

const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);
type Section = "pinned" | "active" | "snoozed" | "done";
type Destination = Exclude<ThreadMoveDestination, string>;
type Row = {
  key: string;
  section: Section;
  thread?: EnvironmentThreadShell;
  /** The Done section's "Show more" row. */
  more?: true;
  offset: number;
  height: number;
};
type Drag = {
  orderVersion: string;
  sourceSection: Section;
  thread: EnvironmentThreadShell;
  startY: number;
  translation: number;
  destination: Destination | null;
  orderKeys?: ReadonlyMap<string, string> | undefined;
};

function ArrangementRow(props: {
  height: number;
  offset: number;
  lifted: boolean;
  dragging: boolean;
  children: ReactNode;
}) {
  const { dragging, offset, lifted } = props;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: dragging
          ? withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System })
          : offset,
      },
    ],
    opacity: lifted ? 0 : 1,
  }));
  return (
    <Reanimated.View
      style={[{ height: props.height }, style]}
      className="flex-row items-center border-b border-border-subtle px-5"
    >
      {props.children}
    </Reanimated.View>
  );
}

type DragHandleProps = {
  title: string;
  disabled: boolean;
  row: Row;
  onStart: (row: Row) => void;
  onMove: (translation: number) => void;
  onEnd: (cancelled: boolean) => void;
  onStep: (direction: "up" | "down") => void;
  sectionActions: readonly { name: "pinned" | "active" | "done"; label: string }[];
  onSectionMove: (section: "pinned" | "active" | "done") => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
};

function createDragHandlePan(latest: RefObject<DragHandleProps>, disabled: boolean) {
  return Gesture.Pan()
    .enabled(!disabled)
    .minDistance(0)
    .shouldCancelWhenOutside(false)
    .runOnJS(true)
    .onStart(() => latest.current.onStart(latest.current.row))
    .onUpdate((event) => latest.current.onMove(event.translationY))
    .onEnd((event) => latest.current.onMove(event.translationY))
    .onFinalize((_, success) => latest.current.onEnd(!success));
}

function useDragHandlePan(latest: RefObject<DragHandleProps>, disabled: boolean) {
  return useMemo(() => createDragHandlePan(latest, disabled), [disabled, latest]);
}

function DragHandle(props: DragHandleProps) {
  const gt = useGT();
  const latest = useRef(props);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed props to the ref the memoized pan gesture's JS callbacks read
  useLayoutEffect(() => {
    latest.current = props;
  });
  const gesture = useDragHandlePan(latest, props.disabled);
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Reorder ${{ title: props.title }}`}
        accessibilityHint={gt`Move up and Move down reorder within this section. Other actions move between sections.`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          ...props.sectionActions,
          ...(props.canMoveUp ? [{ name: "decrement", label: gt`Move up` }] : []),
          ...(props.canMoveDown ? [{ name: "increment", label: gt`Move down` }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          const sectionAction = props.sectionActions.find(
            (action) => action.name === nativeEvent.actionName,
          );
          if (sectionAction) props.onSectionMove(sectionAction.name);
          if (nativeEvent.actionName === "decrement" && props.canMoveUp) props.onStep("up");
          if (nativeEvent.actionName === "increment" && props.canMoveDown) props.onStep("down");
        }}
        style={{
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.3 : 1,
        }}
      >
        <SymbolView
          name="line.3.horizontal"
          size={22}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
    </GestureDetector>
  );
}

function ThreadArrangementSheet(props: { onClose: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { appearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const { rowHeight, headerHeight } = deriveThreadArrangementSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const queuedThreadKeys = useAtomValue(queuedThreadKeysAtom);
  const pendingOrder = useAtomValue(pendingThreadOrderAtom);
  const dropBusy = useAtomValue(threadDropBusyAtom);
  // Moves plan from the server's rows, so the sheet lists them as they come.
  useLiveThreadRows();
  const holdingEnvironmentIds = useAtomValue(steadyShellsHoldingEnvironmentIdsAtom);
  const { moveThread } = useThreadListActions();
  const now = useThreadListNow(threads);
  const [expanded, setExpanded] = useState({ snoozed: false, done: false });
  const [doneVisibleCount, setDoneVisibleCount] = useState(THREAD_LIST_DONE_INITIAL_COUNT);
  // Older done threads load in pages, as in the thread list.
  const olderDoneShelf = useOlderDoneShelf({
    scopes: [...configs.keys()].map((environmentId) => ({ environmentId, projectIds: null })),
    expanded: expanded.done,
    visibleCount: doneVisibleCount,
  });
  const sections = useMemo(() => {
    const shared = {
      threads,
      now,
      queuedThreadKeys,
      pendingOrder,
    };
    const pinned = getThreadListOrderedSection({ ...shared, section: "pinned" });
    const active = getThreadListOrderedSection({ ...shared, section: "active" });
    // Unpinned members of a pinned group list under it, as in the thread list, with no place to arrange.
    const placed = [...pinned];
    placePinnedGroups(placed, active);
    const followers = placed.slice(pinned.length);
    const visible = new Set([...pinned, ...active, ...followers].map(keyOf));
    const parked = threads.filter(
      (thread) => thread.archivedAt === null && !visible.has(keyOf(thread)),
    );
    return {
      pinned: adjacentGroupMembers([...pinned, ...followers]),
      arrangeablePinned: pinned,
      followers,
      // The inbox is ordered by time; show that order here too.
      active: adjacentGroupMembers(
        sortInboxThreadsByReturn(active, threadListInboxReturns.returnedAt, threads),
        true,
      ),
      snoozed: adjacentGroupMembers(
        parked.filter((thread) => effectiveSnoozed(thread, { now })),
        true,
      ),
      done: sortDoneThreads(parked.filter((thread) => !effectiveSnoozed(thread, { now }))),
    };
  }, [threads, now, queuedThreadKeys, pendingOrder]);
  // Only Pinned has slots. The inbox is time-ordered, so a drop into it
  // only changes lifecycle (see canMoveThreadToActive).
  const pinnedPlanner = useMemo(
    () =>
      createThreadMovePlanner({
        ordered: sections.arrangeablePinned,
        allThreads: threads,
        section: "pinned",
        reorderableEnvironmentIds: new Set(
          [...listEnvironments.reorderEnvironmentIds].filter(
            (environmentId) => !holdingEnvironmentIds.has(environmentId),
          ),
        ),
      }),
    [sections, threads, listEnvironments, holdingEnvironmentIds],
  );
  const listedDone = sections.done.filter(olderDoneShelf.isListed);
  const olderDoneFailed = useOlderDoneShelfGrowth(olderDoneShelf, listedDone);
  const visibleDone = listedDone.slice(0, doneVisibleCount);
  const doneCount = sections.done.length + olderDoneShelf.unloadedCount(threads);
  const rows = useMemo(() => {
    const result: Row[] = [];
    let offset = 0;
    for (const section of ["pinned", "active", "snoozed", "done"] as const) {
      if (section === "snoozed" && sections[section].length === 0) continue;
      result.push({ key: section, section, offset, height: headerHeight });
      offset += headerHeight;
      if ((section === "snoozed" || section === "done") && !expanded[section]) continue;
      for (const thread of section === "done" ? visibleDone : sections[section]) {
        result.push({ key: keyOf(thread), section, thread, offset, height: rowHeight });
        offset += rowHeight;
      }
      if (section === "done" && doneCount > visibleDone.length) {
        result.push({ key: "done-more", section, more: true, offset, height: rowHeight });
        offset += rowHeight;
      }
    }
    return result;
  }, [sections, expanded, visibleDone, doneCount, rowHeight, headerHeight]);
  const list = useRef<LegendListRef>(null);
  const geometry = useRef({ height: 0, offset: 0 });
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const lastFrameTime = useRef(0);
  const [preview, setPreview] = useState<Drag | null>(null);
  const [translateY] = useState(() => new Animated.Value(0));
  const latest = useRef({ rows, pinnedPlanner, moveThread });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed rows and move handlers to the ref the drag gesture and frame callbacks read
  useLayoutEffect(() => {
    latest.current = { rows, pinnedPlanner, moveThread };
  });

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    setPreview(null);
  }
  const orderVersion = rows
    .map((row) => `${row.key}:${row.height}:${row.thread?.pinOrderKey}`)
    .join("|");
  const [stoppedOrderVersion, setStoppedOrderVersion] = useState(orderVersion);
  if (stoppedOrderVersion !== orderVersion) {
    setStoppedOrderVersion(orderVersion);
    setPreview(null);
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the in-progress drag gesture when the thread order changes underneath it
  useEffect(() => {
    if (drag.current?.orderVersion === orderVersion) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
  }, [orderVersion]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancels the pending drag animation frame on unmount
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  function update(translation: number, rearm = true) {
    const current = drag.current;
    if (current === null) return;
    current.translation = translation;
    const { height, offset } = geometry.current;
    const y = current.startY + translation;
    translateY.setValue(Math.max(0, Math.min(height - rowHeight, y - rowHeight / 2)));
    const contentY = Math.max(0, y + offset);
    const target =
      latest.current.rows.find((row) => contentY < row.offset + row.height) ??
      latest.current.rows.at(-1);
    let destination: Destination | null = null;
    let assignments: ReturnType<typeof pinnedPlanner> = null;
    if (
      target &&
      y >= 0 &&
      y <= height &&
      (target.section === "pinned" || target.section === "active" || target.section === "done")
    ) {
      const loaded = configs.has(current.thread.environmentId);
      let candidate: Destination = {
        section: target.section,
        targetId: target.thread ? target.key : null,
        placement:
          !target.thread || contentY < target.offset + target.height / 2 ? "before" : "after",
      };
      if (target.section === "done") {
        if (current.sourceSection !== "done" && loaded)
          destination = { section: "done", targetId: null, placement: "before" };
      } else if (target.section === "active") {
        if (canMoveThreadToActive(current.sourceSection, loaded))
          destination = { section: "active", targetId: null, placement: "before" };
      } else {
        if (target.thread && target.thread.pinnedAt == null) {
          const groupId = target.thread.group?.id;
          const lastPin = sections.arrangeablePinned.findLast((pin) => pin.group?.id === groupId);
          if (lastPin) {
            candidate = { ...candidate, targetId: keyOf(lastPin), placement: "after" };
          }
        }
        assignments = latest.current.pinnedPlanner(keyOf(current.thread), candidate);
        if (assignments !== null) destination = candidate;
      }
    }
    if (
      current.destination?.targetId !== destination?.targetId ||
      current.destination?.section !== destination?.section ||
      current.destination?.placement !== destination?.placement
    ) {
      current.destination = destination;
      const orderKeys = assignments
        ? new Map(assignments.map(({ id, orderKey }) => [id, orderKey]))
        : undefined;
      setPreview({ ...current, orderKeys });
    }
    if (rearm) armAutoscroll();
  }
  function nextScrollOffset(dt: number) {
    const bounds = geometry.current;
    const current = drag.current;
    if (!current) return bounds.offset;
    const y = current.startY + current.translation;
    const speed =
      y < 48
        ? -Math.min(1, (48 - y) / 48)
        : y > bounds.height - 48
          ? Math.min(1, (y - bounds.height + 48) / 48)
          : 0;
    const tail = latest.current.rows.at(-1);
    const maximum = Math.max(0, (tail ? tail.offset + tail.height : 0) - bounds.height);
    return Math.max(0, Math.min(maximum, bounds.offset + speed * dt * 0.5));
  }
  function armAutoscroll() {
    // Geometry can also leave an offset out of range with a neutral finger.
    if (frame.current !== null || nextScrollOffset(1) === geometry.current.offset) return;
    lastFrameTime.current = performance.now();
    frame.current = requestAnimationFrame(tick);
  }
  function tick() {
    frame.current = null;
    const current = drag.current;
    if (!current) return;
    const timestamp = performance.now();
    const dt = Math.min(timestamp - lastFrameTime.current, 32);
    lastFrameTime.current = timestamp;
    const bounds = geometry.current;
    const offset = nextScrollOffset(dt);
    if (offset !== bounds.offset) {
      bounds.offset = offset;
      list.current?.scrollToOffset({ offset, animated: false });
      update(current.translation, false);
    }
    if (frame.current === null && nextScrollOffset(1) !== bounds.offset)
      frame.current = requestAnimationFrame(tick);
  }
  function start(row: Row) {
    if (!row.thread || preview !== null) return;
    drag.current = {
      orderVersion,
      sourceSection: row.section,
      thread: row.thread,
      startY: row.offset + row.height / 2 - geometry.current.offset,
      translation: 0,
      destination: null,
    };
    setPreview({ ...drag.current });
    void Haptics.selectionAsync();
    update(0);
  }
  const visiblePreview = preview?.orderVersion === orderVersion ? preview : null;
  const sourceRow = visiblePreview
    ? rows.find((row) => row.key === keyOf(visiblePreview.thread))
    : undefined;
  const destination = visiblePreview?.destination;
  const targetRow = destination
    ? rows.find(
        (row) =>
          row.section === destination.section &&
          row.key === (destination.targetId ?? destination.section),
      )
    : undefined;
  const previewTops =
    sourceRow?.thread && destination?.section
      ? threadArrangementPreviewTops({
          sections,
          threads,
          source: sourceRow.thread,
          section: destination.section,
          keys: visiblePreview?.orderKeys ?? new Map(),
          now,
          returnedAt: threadListInboxReturns.returnedAt,
          headerHeight,
          rowHeight,
        })
      : undefined;
  const insertionOffset = targetRow
    ? targetRow.offset +
      (!targetRow.thread || destination?.placement === "after" ? targetRow.height : 0)
    : sourceRow?.offset;
  const sectionLabels: Record<Section, string> = {
    pinned: gt({ context: "thread list section" })`Pinned`,
    active: gt`Needs you and Working`,
    snoozed: gt({ context: "thread status" })`Snoozed`,
    done: gt({ context: "thread list section" })`Done`,
  };
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A Modal is its own native hierarchy, so measure its own safe area, including side
            insets for the camera, instead of the presenting screen's. */}
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <SheetHeader
                presentation="inline"
                title={gt`Arrange threads`}
                onClose={props.onClose}
                accessibilityLabel={gt`Close arrange threads`}
              />
              <Text className="px-5 pb-3 text-sm text-foreground-muted">
                <T>Drag to reorder, pin, or mark as Done. Changes save when you drop.</T>
              </Text>
              <View
                onLayout={(event) => {
                  geometry.current.height = event.nativeEvent.layout.height;
                  armAutoscroll();
                }}
                className="flex-1"
                style={{ overflow: "hidden" }}
              >
                {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- A full-screen Modal with an inline header; there is no navigation header to register with. */}
                <LegendList
                  ref={list}
                  data={rows}
                  keyExtractor={(row) => row.key}
                  extraData={{
                    visiblePreview,
                    insertionOffset,
                    previewTops,
                    dropBusy,
                    pendingOrder,
                    listEnvironments,
                    pinnedPlanner,
                    configs,
                    olderDoneLoading: olderDoneShelf.loading,
                    olderDoneFailed,
                  }}
                  // Rows hold their drag gesture, so each keeps its own view.
                  recycleItems={false}
                  scrollEnabled={visiblePreview === null}
                  onScroll={(event) => {
                    geometry.current.offset = event.nativeEvent.contentOffset.y;
                    armAutoscroll();
                  }}
                  scrollEventThrottle={16}
                  getFixedItemSize={(row) => row.height}
                  renderItem={({ item }) => {
                    const thread = item.thread;
                    const previewTop =
                      item.key === sourceRow?.key ? undefined : previewTops?.get(item.key);
                    const planner = item.section === "pinned" ? pinnedPlanner : null;
                    const loaded = thread != null && configs.has(thread.environmentId);
                    const sectionActions = thread
                      ? (["pinned", "active", "done"] as const).flatMap<{
                          name: "pinned" | "active" | "done";
                          label: string;
                        }>((section) => {
                          if (section === item.section) return [];
                          const label = threadDragAction(item.section, section, m);
                          if (!label) return [];
                          if (section === "done") return loaded ? [{ name: section, label }] : [];
                          if (section === "active")
                            return canMoveThreadToActive(item.section, loaded)
                              ? [{ name: section, label }]
                              : [];
                          if (!loaded) return [];
                          return pinnedPlanner(item.key, {
                            section,
                            targetId: null,
                            placement: "before",
                          })
                            ? [{ name: section, label }]
                            : [];
                        })
                      : [];
                    return (
                      // A translated row must not carry its old transform into its new list slot.
                      <ArrangementRow
                        key={item.offset}
                        height={item.height}
                        dragging={visiblePreview !== null}
                        lifted={item.key === sourceRow?.key}
                        offset={
                          previewTop !== undefined
                            ? previewTop - item.offset
                            : sourceRow && insertionOffset !== undefined
                              ? threadDragGapOffset(
                                  item.offset,
                                  sourceRow.offset,
                                  sourceRow.height,
                                  insertionOffset,
                                )
                              : 0
                        }
                      >
                        {thread ? (
                          <>
                            <Text numberOfLines={2} className="flex-1 text-base">
                              {thread.title}
                            </Text>
                            <DragHandle
                              title={thread.title}
                              disabled={
                                dropBusy ||
                                pendingOrder !== null ||
                                holdingEnvironmentIds.has(thread.environmentId) ||
                                (item.section === "pinned" && thread.pinnedAt == null) ||
                                !loaded ||
                                !listEnvironments.reorderEnvironmentIds.has(thread.environmentId)
                              }
                              sectionActions={sectionActions}
                              onSectionMove={(section) => {
                                void moveThread(thread, {
                                  section,
                                  targetId: null,
                                  placement: "before",
                                });
                              }}
                              canMoveUp={planner?.(item.key, "up") != null}
                              canMoveDown={planner?.(item.key, "down") != null}
                              onStep={(direction) => {
                                void moveThread(thread, direction);
                              }}
                              row={item}
                              onStart={start}
                              onMove={update}
                              onEnd={(cancelled) => {
                                const current = drag.current;
                                if (cancelled || !current?.destination) {
                                  stop();
                                  return;
                                }
                                if (frame.current !== null) cancelAnimationFrame(frame.current);
                                frame.current = null;
                                drag.current = null;
                                void moveThread(current.thread, current.destination).finally(stop);
                              }}
                            />
                          </>
                        ) : item.more ? (
                          <Pressable
                            disabled={olderDoneShelf.loading}
                            className="flex-1 justify-center self-stretch"
                            onPress={() =>
                              showMoreOlderDone(olderDoneShelf, olderDoneFailed, () =>
                                setDoneVisibleCount((count) => count + THREAD_LIST_DONE_PAGE_COUNT),
                              )
                            }
                          >
                            <Text className="text-sm text-foreground-muted">
                              {olderDoneShelf.loading
                                ? gt({ context: "older threads are loading" })`Loading`
                                : olderDoneFailed
                                  ? gt`Could not load older threads. Retry`
                                  : gt`Show more (${{ count: doneCount - visibleDone.length }} Done hidden)`}
                            </Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            disabled={item.section === "pinned" || item.section === "active"}
                            className="flex-1 justify-center self-stretch"
                            onPress={() => {
                              const section = item.section;
                              if (section === "snoozed" || section === "done")
                                setExpanded((value) => ({ ...value, [section]: !value[section] }));
                            }}
                          >
                            <Text className="text-sm font-supaterm-semibold text-foreground-muted">
                              {sectionLabels[item.section]} (
                              {item.section === "done" ? doneCount : sections[item.section].length})
                            </Text>
                          </Pressable>
                        )}
                      </ArrangementRow>
                    );
                  }}
                />
                {visiblePreview ? (
                  <Animated.View
                    pointerEvents="none"
                    className="absolute left-5 right-5 justify-center rounded-xl border border-border bg-screen px-4"
                    style={{ top: 0, height: rowHeight, transform: [{ translateY }] }}
                  >
                    <Text
                      numberOfLines={visiblePreview.destination?.section ? 1 : 2}
                      className="text-base font-supaterm-medium"
                    >
                      {visiblePreview.thread.title}
                    </Text>
                    {visiblePreview.destination?.section ? (
                      <Text className="text-xs text-foreground-muted">
                        {threadDragAction(
                          visiblePreview.sourceSection,
                          visiblePreview.destination.section,
                          m,
                        )}
                      </Text>
                    ) : null}
                  </Animated.View>
                ) : null}
              </View>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function ThreadArrangementHost() {
  const open = useAtomValue(threadArrangementOpenAtom);
  return open ? (
    <ThreadArrangementSheet onClose={() => appAtomRegistry.set(threadArrangementOpenAtom, false)} />
  ) : null;
}
