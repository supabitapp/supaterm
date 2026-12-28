import { useMcpServerIcon } from "./McpServerIconsContext";
import { serverEnvironment } from "../../state/server";
import { isAgentMcpServerOff } from "@supaterm/shared/agentTools";
import { ProviderIcon } from "../../components/ProviderIcon";
import { Button } from "../../components/ui/Button";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { MotionPresence } from "../../components/ui/MotionPresence";
import { useNoticeMotion } from "../../lib/useNoticeMotion";
import { useForegroundMotion } from "../../lib/useForegroundMotion";
import { ThreadWorkLogDetail, type ViewedImageRenderer } from "./thread-work-log-detail";
import { threadWorkRowNeedsMeasurement } from "./thread-feed-item-size";
import {
  WorkLogLabel,
  WorkLogBlock,
  WorkLogRows,
  WorkLogIconSlot,
  WorkLogPressable,
} from "./work-log-layout";
import { McpSignInSheet, type McpSignInTarget } from "./McpSignInSheet";
import {
  getQuestionAnswerHistory,
  userInputRequestQuestions,
} from "@supaterm/client-runtime/work-log/user-input";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { MaskedView } from "@expo/ui/community/masked-view";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Animated as NativeAnimated,
  type ColorValue,
  Pressable,
  StyleSheet,
  useAnimatedValue,
  View,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import {
  type EnvironmentId,
  type RunId,
  type ThreadId,
  type TurnItemId,
  MessageId,
} from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE } from "@supaterm/contracts/orchestrationV2";
import type { ToolActivityIcon } from "@supaterm/contracts/providerRuntime";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as DateTime from "effect/DateTime";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { workspacePreparationRetryRunIds } from "@supaterm/client-runtime/state/turn-item-presentation";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { commandNotificationLabel } from "@supaterm/shared/toolActivity";
import { toolActivityFaviconUrl } from "@supaterm/shared/favicon";

import { AppText as Text } from "../../components/ui/AppText";
import { SupatermIcon } from "../../components/SupatermIcon";
import { BrowserAppIcon } from "./BrowserAppIcon";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";
import {
  formatLiveThoughtPreview,
  type ThreadFeedActivity,
  type ThreadFeedStreamingTextSource,
  type WorkRowCopyRequest,
  workEntryRowDisplay,
  workEntryRowLabel,
} from "../../lib/threadActivity";
import { threadReadTarget } from "@supaterm/client-runtime/work-log/item-detail";
import {
  resolveThreadWorkGroupInitialScroll,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-scroll-position";
import {
  resolveWorkEntryToolPresentation,
  type ToolGroupSummaryKind,
  toolGroupAction,
} from "@supaterm/client-runtime/work-log/presentation";
import { notificationChildThreadId } from "@supaterm/client-runtime/state/thread-execution";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useAssetUrl } from "../../state/assets";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";
import { environmentThreadShells } from "../../state/threads";
import { environmentPresentations } from "../../state/presentation";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useTurnItemDetail } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { startShimmerSteps } from "./work-shimmer-steps";
import { T, useGT, useMessages, plural, part } from "gt-react-native";
const WORK_LOG_LAYOUT_TRANSITION = LinearTransition.duration(THREAD_DISCLOSURE_TRANSITION_MS);

const SHIMMER_WIDTH = 72;
const SHIMMER_ICON_AND_GAP_WIDTH = 30;
const THINKING_ICON = "ellipsis";
type WorkContentIcon =
  | AppSymbolName
  | "browser"
  | "computer"
  | "device"
  | "supaterm"
  | "pull-request";

function WorkLogIcon(props: {
  readonly icon: WorkContentIcon;
  readonly color: ColorValue;
  readonly colorClassName?: string;
  readonly highlighted?: boolean;
}) {
  const colorClassName = props.highlighted ? "accent-foreground" : props.colorClassName;
  if (props.icon === "supaterm") {
    return <SupatermIcon size={14} />;
  }
  if (props.icon === "computer") {
    return (
      <BrowserAppIcon
        size={14}
        {...(colorClassName ? { colorClassName } : { color: props.color })}
      />
    );
  }
  return (
    <SymbolView
      name={
        props.icon === "pull-request"
          ? PullRequestGlyph.pullRequest
          : props.icon === "browser"
            ? { ios: "globe", android: "public" }
            : props.icon === "device"
              ? { ios: "iphone", android: "smartphone" }
              : props.icon
      }
      size={14}
      weight="medium"
      {...(colorClassName ? { tintColorClassName: colorClassName } : { tintColor: props.color })}
      type="monochrome"
    />
  );
}

export function ThreadDisclosureChevron(props: {
  readonly expanded: boolean;
  readonly collapsedDirection: "right" | "down";
  readonly size: number;
  readonly tintColor: ColorValue;
}) {
  return <DisclosureChevron {...props} />;
}

function ShimmerWorkContent(props: {
  readonly textClassName?: string;
  readonly compact?: boolean;
  readonly environmentId?: EnvironmentId;
  readonly highlighted: boolean;
  readonly icon: WorkContentIcon;
  readonly iconNode?: ReactNode;
  readonly iconSubtleColor: ColorValue;
  readonly label: string;
  readonly onTextLayout?: ComponentProps<typeof Text>["onTextLayout"];
  readonly showIcon: boolean;
  readonly themeAppearance?: "light" | "dark";
  readonly toolIcon?: ToolActivityIcon;
}) {
  return (
    <View className="flex-row items-center gap-1.5">
      {props.showIcon ? (
        <View className="h-6 w-6 shrink-0 items-center justify-center">
          {props.iconNode !== undefined ? (
            props.iconNode
          ) : props.toolIcon && props.environmentId ? (
            <ToolActivityIconView
              environmentId={props.environmentId}
              icon={props.toolIcon}
              fallback={props.icon}
              fallbackColor={props.iconSubtleColor}
              themeAppearance={props.themeAppearance ?? "light"}
            />
          ) : (
            <WorkLogIcon
              icon={props.icon}
              color={props.iconSubtleColor}
              highlighted={props.highlighted}
            />
          )}
        </View>
      ) : null}
      <Text
        className={cn(
          "min-w-0 shrink",
          props.compact ? "text-xs" : "text-sm",
          props.highlighted ? "text-foreground" : "text-foreground-muted",
          props.textClassName,
        )}
        numberOfLines={1}
        onTextLayout={props.onTextLayout}
      >
        {props.label}
      </Text>
    </View>
  );
}

interface ShimmeringWorkContentProps {
  readonly className?: string;
  readonly textClassName?: string;
  readonly compact?: boolean;
  readonly environmentId?: EnvironmentId;
  readonly icon: WorkContentIcon;
  readonly iconNode?: ReactNode;
  readonly iconSubtleColor: ColorValue;
  readonly label: string;
  readonly showIcon: boolean;
  readonly themeAppearance?: "light" | "dark";
  readonly toolIcon?: ToolActivityIcon;
}

export function ShimmeringWorkContent(props: ShimmeringWorkContentProps) {
  const [availableWidth, setAvailableWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const motionEnabled = useForegroundMotion();
  // Native from creation, so each setValue updates the view without a React render.
  const progress = useAnimatedValue(0, { useNativeDriver: true });
  const gradientId = `work-shimmer-${useId().replaceAll(":", "")}`;
  const contentWidth = Math.min(
    availableWidth,
    (props.showIcon ? SHIMMER_ICON_AND_GAP_WIDTH : 0) + Math.ceil(textWidth),
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- steps the native shimmer value on timers while visible and active, and stops them on cleanup
  useEffect(() => {
    progress.setValue(0);
    if (contentWidth <= 0 || !motionEnabled) return;
    return startShimmerSteps(progress);
  }, [contentWidth, progress, motionEnabled]);

  // The React Compiler memoizes these, so re-renders don't rebuild the native
  // animation nodes.
  const sweepTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-SHIMMER_WIDTH, contentWidth],
  });
  const counterSweepTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [SHIMMER_WIDTH, -contentWidth],
  });

  return (
    <View
      className={cn("min-w-0 flex-1 overflow-hidden", props.className)}
      onLayout={(event) => setAvailableWidth(event.nativeEvent.layout.width)}
    >
      <ShimmerWorkContent
        textClassName={props.textClassName}
        compact={props.compact}
        environmentId={props.environmentId}
        highlighted={false}
        icon={props.icon}
        iconNode={props.iconNode}
        iconSubtleColor={props.iconSubtleColor}
        label={props.label}
        showIcon={props.showIcon}
        themeAppearance={props.themeAppearance}
        toolIcon={props.toolIcon}
        onTextLayout={(event) => setTextWidth(event.nativeEvent.lines[0]?.width ?? 0)}
      />
      {motionEnabled && contentWidth > 0 ? (
        <NativeAnimated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            overflow: "hidden",
            width: SHIMMER_WIDTH,
            transform: [{ translateX: sweepTranslateX }],
          }}
        >
          <MaskedView
            style={StyleSheet.absoluteFill}
            maskElement={
              <Svg width="100%" height="100%">
                <Defs>
                  <LinearGradient id={gradientId} x1="0%" x2="100%" y1="0%" y2="0%">
                    <Stop offset="0" stopColor="white" stopOpacity={0} />
                    <Stop offset="0.15" stopColor="white" stopOpacity={0.12} />
                    <Stop offset="0.35" stopColor="white" stopOpacity={0.55} />
                    <Stop offset="0.5" stopColor="white" stopOpacity={1} />
                    <Stop offset="0.65" stopColor="white" stopOpacity={0.55} />
                    <Stop offset="0.85" stopColor="white" stopOpacity={0.12} />
                    <Stop offset="1" stopColor="white" stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
              </Svg>
            }
          >
            <NativeAnimated.View
              style={{ width: availableWidth, transform: [{ translateX: counterSweepTranslateX }] }}
            >
              <ShimmerWorkContent
                textClassName={props.textClassName}
                compact={props.compact}
                environmentId={props.environmentId}
                highlighted
                icon={props.icon}
                iconNode={props.iconNode}
                iconSubtleColor={props.iconSubtleColor}
                label={props.label}
                showIcon={props.showIcon}
                themeAppearance={props.themeAppearance}
                toolIcon={props.toolIcon}
              />
            </NativeAnimated.View>
          </MaskedView>
        </NativeAnimated.View>
      ) : null}
    </View>
  );
}

interface LiveStepContentProps extends ShimmeringWorkContentProps {
  readonly stepId: string | undefined;
  readonly threadId: ThreadId | undefined;
}

interface LiveStep {
  readonly stepId: string | undefined;
  readonly label: string;
  readonly startedAt: number;
  readonly fade: number;
}

const STEP_FADE_MIN_AGE_MS = 500;
const STEP_ENTER = FadeInDown.duration(180)
  .delay(50)
  .easing(Easing.bezier(0.32, 0.72, 0, 1))
  .withInitialValues({ opacity: 0, transform: [{ translateY: 4 }] });

const liveSteps = new Map<ThreadId, LiveStep>();

function startStep(stepId: string | undefined, label: string, fade: number): LiveStep {
  return { stepId, label, startedAt: Date.now(), fade };
}

function isSettled(startedAt: number) {
  "worklet";
  return Date.now() - startedAt >= STEP_FADE_MIN_AGE_MS;
}

function stepExit(startedAt: number) {
  return () => {
    "worklet";
    return {
      initialValues: { opacity: isSettled(startedAt) ? 1 : 0 },
      animations: {
        opacity: withTiming(0, { duration: 175, easing: (t) => Math.min(1, t * 2.5) }),
      },
    };
  };
}

function LiveStepContent({ stepId, threadId, ...content }: LiveStepContentProps) {
  const { label } = content;
  const motionEnabled = useForegroundMotion();
  const [first] = useState(
    () => (threadId && liveSteps.get(threadId)) ?? startStep(stepId, label, 0),
  );
  const [step, setStep] = useState(first);
  if (step.stepId !== stepId || step.label !== label) {
    if (step.stepId === stepId || label.startsWith(step.label)) {
      setStep({ ...step, stepId, label });
    } else {
      setStep(
        startStep(stepId, label, step.fade + (motionEnabled && isSettled(step.startedAt) ? 1 : 0)),
      );
    }
  }
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed step for the component that replaces this one
  useLayoutEffect(() => {
    if (!threadId) return;
    liveSteps.set(threadId, step);
    return () => {
      if (liveSteps.get(threadId) === step) liveSteps.delete(threadId);
    };
  }, [threadId, step]);
  return (
    <View className="min-w-0 flex-1">
      <Animated.View
        key={step.fade}
        className="flex-row"
        entering={step.fade === first.fade ? undefined : STEP_ENTER}
        exiting={motionEnabled ? stepExit(step.startedAt) : undefined}
      >
        <ShimmeringWorkContent {...content} />
      </Animated.View>
    </View>
  );
}

function workRowSymbolName(icon: ThreadFeedActivity["icon"]): WorkContentIcon {
  switch (icon) {
    case "agent":
      return "robot";
    case "alert":
      return { ios: "exclamationmark.triangle", android: "error" };
    case "browser":
      return { ios: "safari", android: "public" };
    case "check":
      return { ios: "checkmark", android: "check" };
    case "command":
      return { ios: "terminal", android: "terminal" };
    case "computer":
      return "computer";
    case "code":
      return "chevron.left.forwardslash.chevron.right";
    case "edit":
      return { ios: "square.and.pencil", android: "edit" };
    case "eye":
      return { ios: "eye", android: "visibility" };
    case "globe":
      return { ios: "globe", android: "public" };
    case "search":
      return "magnifyingglass";
    case "stop":
      return "stop.fill";
    case "hammer":
      return { ios: "hammer", android: "construction" };
    case "lock":
      return { ios: "lock", android: "lock" };
    case "message":
      return { ios: "bubble.left", android: "chat_bubble" };
    case "warning":
      return { ios: "xmark", android: "close" };
    case "wrench":
      return { ios: "wrench", android: "build" };
    case "zap":
      return { ios: "bolt", android: "bolt" };
  }
}

// Entering fades only for rows created moments ago: rows remount whenever the
// list scrolls them back into view, and old rows must not replay an entrance.
const FRESH_ROW_WINDOW_MS = 3_000;
function isFreshRow(createdAt: string): boolean {
  const timestamp = Date.parse(createdAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ROW_WINDOW_MS;
}

// The minimum matches min-h-8 below. Exact sizing is disabled when native
// accessibility scaling can make the single-line text taller than that minimum.
const WORK_ROW_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;
const WORK_ROW_GAP = 1;
const WORK_LOG_BOTTOM_MARGIN = 3.5;
const WORK_GROUP_MAX_HEIGHT = 256;
const WORK_GROUP_EDGE_FADE_HEIGHT = 12;

export const WORK_GROUP_TOGGLE_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

function workLogRowsHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  rowHeight = WORK_ROW_HEIGHT,
): number {
  return activities.length * rowHeight + Math.max(0, activities.length - 1) * WORK_ROW_GAP;
}

export function collapsedWorkLogHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  continues = false,
): number {
  const bottomMargin = continues ? 0 : WORK_LOG_BOTTOM_MARGIN;
  if (activities.length === 0) {
    return 0;
  }
  if (activities[0]?.projectedItem.item.type === "subagent") {
    return bottomMargin + WORK_ROW_HEIGHT;
  }
  return bottomMargin + workLogRowsHeight(activities);
}

function workGroupContentHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  expandedRows: Readonly<Record<string, boolean>>,
  expandedRowHeights: ReadonlyMap<string, number>,
  rowHeight: number,
): number {
  return activities.reduce(
    (total, row) =>
      total + ((expandedRows[row.id] ? expandedRowHeights.get(row.id) : undefined) ?? rowHeight),
    Math.max(0, activities.length - 1) * WORK_ROW_GAP,
  );
}

/** The first height of a group forming around an open command; undefined once the group is measured. */
export function joinedWorkGroupHeight(
  activities: ReadonlyArray<ThreadFeedActivity>,
  expandedRows: Readonly<Record<string, boolean>>,
  expandedRowHeights: ReadonlyMap<string, number>,
  rowHeight: number,
  continues = false,
): number | undefined {
  if (!activities.some((row) => expandedRows[row.id] && expandedRowHeights.has(row.id))) {
    return undefined;
  }
  return (
    Math.min(
      workGroupContentHeight(activities, expandedRows, expandedRowHeights, rowHeight),
      WORK_GROUP_MAX_HEIGHT,
    ) + (continues ? 0 : WORK_LOG_BOTTOM_MARGIN)
  );
}

export type RenderReasoning = (
  text: string,
  options?: { readonly sourceId?: MessageId; readonly copyThought?: boolean },
) => ReactNode;

interface ThreadWorkLogProps {
  readonly onGroupResize: (key: string, height: number) => void;
  readonly continuesWorkLog?: boolean | undefined;
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly anchorKey: string;
  readonly detailRef?: ScopedThreadRef | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly copiedRowId: string | null;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly scrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly expandedRowHeights: Map<string, number>;
  readonly iconSubtleColor: ColorValue;
  readonly edgeFadeColor: string;
  readonly themeAppearance: "light" | "dark";
  readonly onCopyRow: (request: WorkRowCopyRequest) => void;
  readonly onToggleRow: (rowId: string, anchorKey: string, groupId?: string) => void;
  readonly renderImage: ViewedImageRenderer;
  readonly renderReasoning: RenderReasoning;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}

export function ThreadWorkLog(props: ThreadWorkLogProps) {
  const fetchTurnItem = useAtomQueryRunner(orchestrationEnvironment.turnItem, {
    reportFailure: false,
  });
  const handleCopyRow = (request: Omit<WorkRowCopyRequest, "fetchTurnItem">) => {
    props.onCopyRow({
      ...request,
      fetchTurnItem: async (input, signal) => {
        const result = await fetchTurnItem(
          { environmentId: props.environmentId, input },
          { signal },
        );
        return result._tag === "Success" ? result.value.item : null;
      },
    });
  };
  const renderRow = (row: ThreadFeedActivity) => (
    <ThreadWorkLogRow
      key={row.id}
      row={row}
      anchorKey={props.anchorKey}
      copied={props.copiedRowId === row.id}
      detailRef={props.detailRef}
      expanded={props.expandedRows[row.id] ?? false}
      environmentId={props.environmentId}
      iconSubtleColor={props.iconSubtleColor}
      onCopyRow={handleCopyRow}
      onToggleRow={props.onToggleRow}
      renderImage={props.renderImage}
      renderReasoning={props.renderReasoning}
      onPressPreview={props.onPressPreview}
      themeAppearance={props.themeAppearance}
    />
  );

  if (props.activities.length === 0) {
    return null;
  }

  if (
    props.activities[0]?.groupedToolDetail &&
    props.activities.every((row) => row.projectedItem.item.type === "reasoning")
  ) {
    return (
      <WorkLogBlock continues={props.continuesWorkLog}>
        <ThreadReasoningGroup
          activities={props.activities}
          detailRef={props.detailRef}
          environmentId={props.environmentId}
          edgeFadeColor={props.edgeFadeColor}
          renderReasoning={props.renderReasoning}
        />
      </WorkLogBlock>
    );
  }

  return (
    <WorkLogBlock continues={props.continuesWorkLog}>
      {props.activities[0]?.groupedToolDetail ? (
        <ThreadWorkGroupList
          onResize={(height) =>
            props.onGroupResize(
              props.anchorKey,
              height + (props.continuesWorkLog ? 0 : WORK_LOG_BOTTOM_MARGIN),
            )
          }
          activities={props.activities}
          edgeFadeColor={props.edgeFadeColor}
          expandedRows={props.expandedRows}
          groupId={props.anchorKey}
          rowSizing={props.rowSizing}
          scrollPositions={props.scrollPositions}
          expandedRowHeights={props.expandedRowHeights}
          renderRow={renderRow}
        />
      ) : (
        <WorkLogRows
          onLayout={({ nativeEvent: { layout } }) => {
            const [row] = props.activities;
            if (row?.groupStandIn && props.expandedRows[row.id]) {
              props.expandedRowHeights.set(row.id, layout.height);
            }
          }}
        >
          {props.activities.map(renderRow)}
        </WorkLogRows>
      )}
    </WorkLogBlock>
  );
}

function ThreadReasoningGroupEntry(props: {
  readonly row: ThreadFeedActivity;
  readonly detailRef?: ScopedThreadRef | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly renderReasoning: RenderReasoning;
}) {
  const gt = useGT();
  const reasoning =
    props.row.projectedItem.item.type === "reasoning" ? props.row.projectedItem.item : null;
  const liveReasoningText = useAtomValue(
    props.row.lifecycleStatus === "inProgress" && reasoning?.streaming && props.detailRef != null
      ? environmentThreadDetails.reasoningTextAtom(props.detailRef, reasoning.id)
      : NO_STREAMING_TEXT,
  );
  const fetchedDetail = useTurnItemDetail(
    props.row.fetchesDetail
      ? { environmentId: props.environmentId, row: props.row.projectedItem }
      : null,
  );
  const fetchedItem = fetchedDetail.data?.item;
  const fetchedReasoning = fetchedItem?.type === "reasoning" ? fetchedItem : null;
  const text =
    fetchedReasoning !== null
      ? fetchedReasoning.text
      : (liveReasoningText ?? props.row.workEntry.detail ?? "");
  const status =
    !props.row.fetchesDetail || fetchedReasoning !== null
      ? null
      : fetchedDetail.error
        ? gt`Couldn't load output: ${{ error: fetchedDetail.error }}`
        : fetchedDetail.data
          ? gt`Output is no longer available.`
          : gt`Loading output…`;
  return (
    <View>
      {text ? props.renderReasoning(text, { copyThought: status === null }) : null}
      {status ? (
        <Text className="mt-1 font-mono text-2xs leading-normal text-foreground-muted">
          {status}
        </Text>
      ) : null}
    </View>
  );
}

function ThreadReasoningGroup(props: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly detailRef?: ScopedThreadRef | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly edgeFadeColor: string;
  readonly renderReasoning: RenderReasoning;
}) {
  const scrollOffset = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffset.set(event.contentOffset.y);
  });
  const bottomFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(
      1,
      Math.max(0, contentHeight.value - viewportHeight.value - scrollOffset.value) /
        WORK_GROUP_EDGE_FADE_HEIGHT,
    ),
  }));

  return (
    <View className="ml-7">
      <Animated.ScrollView
        nestedScrollEnabled
        className="max-h-96"
        contentContainerClassName="py-1"
        scrollEventThrottle={16}
        onScroll={onScroll}
        onLayout={(event) => {
          viewportHeight.set(event.nativeEvent.layout.height);
        }}
        onContentSizeChange={(_width, height) => {
          contentHeight.set(height);
        }}
      >
        {props.activities.map((row) => (
          <ThreadReasoningGroupEntry
            key={row.id}
            row={row}
            detailRef={props.detailRef}
            environmentId={props.environmentId}
            renderReasoning={props.renderReasoning}
          />
        ))}
      </Animated.ScrollView>
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0"
        style={[{ height: WORK_GROUP_EDGE_FADE_HEIGHT }, bottomFadeStyle]}
      >
        <EdgeFade color={props.edgeFadeColor} direction="up" />
      </Animated.View>
    </View>
  );
}

const WORK_GROUP_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataAppend: true },
} as const;

// Clip new output to the allocated space until the list moves the rows below it.
function WorkGroupRow(props: {
  readonly expanded: boolean;
  readonly initialHeight: number | undefined;
  readonly onGrow: (size: { width: number; height: number }) => void;
  readonly children: ReactNode;
}) {
  const [height, setHeight] = useState(props.initialHeight);
  const clip = props.expanded && height !== undefined;
  return (
    <View style={clip ? { height, overflow: "hidden" } : undefined}>
      <View
        className={clip ? "absolute inset-x-0 top-0" : undefined}
        onLayout={({ nativeEvent: { layout } }) => {
          if (clip && layout.height > height) props.onGrow(layout);
          setHeight(layout.height);
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

function ThreadWorkGroupList(props: {
  readonly onResize: (height: number) => void;
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly edgeFadeColor: string;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly groupId: string;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly scrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly expandedRowHeights: Map<string, number>;
  readonly renderRow: (row: ThreadFeedActivity) => ReactNode;
}) {
  // A command opened on its own keeps its height when a second one turns it into a group.
  const [initialHeights] = useState(
    () =>
      new Map(
        props.activities.flatMap((row, index) => {
          const height = props.expandedRows[row.id]
            ? props.expandedRowHeights.get(row.id)
            : undefined;
          return height === undefined
            ? []
            : [
                [
                  row.id,
                  height + (index < props.activities.length - 1 ? WORK_ROW_GAP : 0),
                ] as const,
              ];
        }),
      ),
  );
  const savedPosition = props.scrollPositions.get(props.groupId);
  const initialPosition = props.activities.some((row) => row.id === savedPosition?.rowId)
    ? savedPosition
    : undefined;
  const initialScrollIndex = resolveThreadWorkGroupInitialScroll(props.activities, initialPosition);
  const listRef = useRef<LegendListRef>(null);
  const previousTextSize = useRef(props.rowSizing.textSizeKey);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the list's cached row sizes when the text size changes
  useLayoutEffect(() => {
    if (previousTextSize.current === props.rowSizing.textSizeKey) return;
    previousTextSize.current = props.rowSizing.textSizeKey;
    listRef.current?.clearCaches({ mode: "sizes" });
  }, [props.rowSizing.textSizeKey]);
  const loadedRef = useRef(false);
  // The list paints before effects run, so it needs the known heights in its first render. It
  // ignores measurements of fixed rows, so they go back to being measured once it is ready.
  const [heightsFixed, setHeightsFixed] = useState(initialHeights.size > 0);
  const [contentHeight, setContentHeight] = useState(() =>
    workGroupContentHeight(
      props.activities,
      props.expandedRows,
      props.expandedRowHeights,
      props.rowSizing.estimatedRowHeight,
    ),
  );
  const height = Math.min(contentHeight, WORK_GROUP_MAX_HEIGHT);
  const scrollOffset = useSharedValue(initialPosition?.scrollOffset ?? 0);
  const sharedValues = { scrollOffset };

  // Each edge fades only while content continues past it. Scroll offset stays
  // on the UI thread; only content-size changes update React state.
  const topFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, scrollOffset.value) / WORK_GROUP_EDGE_FADE_HEIGHT),
  }));
  const bottomFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(
      1,
      Math.max(0, contentHeight - height - scrollOffset.value) / WORK_GROUP_EDGE_FADE_HEIGHT,
    ),
  }));
  const rememberPosition = (scroll: number) => {
    if (!loadedRef.current) return;
    const position = listRef.current?.anchorVisibleContent({ hold: false });
    if (!position) return;
    props.scrollPositions.set(props.groupId, {
      rowId: position.key,
      offsetWithinRow: position.offset,
      scrollOffset: scroll,
    });
  };
  const handleMetricsChange = () => {
    const metrics = listRef.current?.getState();
    // Before its first layout the list reports no content; collapsing to that would move the feed.
    if (!metrics || metrics.contentLength <= 0) return;
    const nextHeight = metrics.contentLength;
    const nextViewport = Math.min(nextHeight, WORK_GROUP_MAX_HEIGHT);
    if (nextViewport > height) props.onResize(nextViewport);
    setContentHeight(nextHeight);
    rememberPosition(metrics.scroll);
  };
  const handleReady = () => {
    loadedRef.current = true;
    setHeightsFixed(false);
    // Only the join can use these; the output may have another height when the group mounts again.
    for (const row of props.activities) props.expandedRowHeights.delete(row.id);
    handleMetricsChange();
  };
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- tells the list these rows are measured now, or it drops their heights on the next change
  useLayoutEffect(() => {
    if (heightsFixed) return;
    for (const [id, height] of initialHeights) {
      const known = listRef.current?.getState().sizes.get(id) ?? height;
      listRef.current?.setItemSize(id, { width: 0, height: known });
    }
  }, [heightsFixed, initialHeights]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to LegendList's totalSize state to report content height in the same commit
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("totalSize", handleMetricsChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleMetricsChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [handleMetricsChange]);
  const getFixedItemSize = (row: ThreadFeedActivity, index: number) =>
    threadWorkRowNeedsMeasurement(row.id, props.expandedRows) ||
    props.rowSizing.fixedRowHeight === undefined
      ? heightsFixed
        ? initialHeights.get(row.id)
        : undefined
      : props.rowSizing.fixedRowHeight + (index < props.activities.length - 1 ? WORK_ROW_GAP : 0);
  const { renderRow } = props;
  const renderItem = ({ item, index }: { item: ThreadFeedActivity; index: number }) => (
    <WorkGroupRow
      expanded={!!props.expandedRows[item.id]}
      initialHeight={heightsFixed ? initialHeights.get(item.id) : undefined}
      onGrow={(size) => listRef.current?.setItemSize(item.id, size)}
    >
      <View className={index < props.activities.length - 1 ? "pb-px" : undefined}>
        {renderRow(item)}
      </View>
    </WorkGroupRow>
  );

  return (
    <View style={{ height, overflow: "hidden" }}>
      {/* oxlint-disable-next-line supaterm/require-registered-list-scroll -- Nested in a fixed-height card inside the thread feed, which owns the header's scroll view. */}
      <AnimatedLegendList
        ref={listRef}
        data={props.activities}
        dataKey={props.groupId}
        keyExtractor={workLogRowKey}
        estimatedItemSize={props.rowSizing.estimatedRowHeight + WORK_ROW_GAP}
        estimatedListSize={{ height, width: 0 }}
        showImmediately={
          initialScrollIndex === undefined &&
          props.rowSizing.fixedRowHeight !== undefined &&
          !props.activities.some((row) => props.expandedRows[row.id] && !initialHeights.has(row.id))
        }
        getFixedItemSize={getFixedItemSize}
        initialScrollIndex={initialScrollIndex}
        recycleItems={false}
        extraData={props.renderRow}
        renderItem={renderItem}
        sharedValues={sharedValues}
        onReady={handleReady}
        onScroll={handleMetricsChange}
        onLayout={handleMetricsChange}
        maintainScrollAtEnd={WORK_GROUP_MAINTAIN_SCROLL_AT_END}
        maintainScrollAtEndThreshold={1 / Math.max(1, height)}
        maintainVisibleContentPosition
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator
        scrollsToTop={false}
        bounces={false}
        keyboardShouldPersistTaps="handled"
        style={{ height }}
      />
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 top-0"
        style={[{ height: WORK_GROUP_EDGE_FADE_HEIGHT }, topFadeStyle]}
      >
        <EdgeFade color={props.edgeFadeColor} direction="down" />
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        className="absolute inset-x-0 bottom-0"
        style={[{ height: WORK_GROUP_EDGE_FADE_HEIGHT }, bottomFadeStyle]}
      >
        <EdgeFade color={props.edgeFadeColor} direction="up" />
      </Animated.View>
    </View>
  );
}

/** A screen-colored gradient painted over the list edge that still has content past it. */
function EdgeFade(props: { readonly color: string; readonly direction: "up" | "down" }) {
  const gradientId = `work-group-fade-${useId().replaceAll(":", "")}`;
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
          <Stop
            offset={0}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 1 : 0}
          />
          <Stop
            offset={1}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 0 : 1}
          />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

function workLogRowKey(row: ThreadFeedActivity): string {
  return row.id;
}

function WorkspacePreparationRetryButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly inline?: boolean;
}) {
  const gt = useGT();
  const retryable = useAtomValue(
    environmentThreadDetails.quietThreadAtom(scopeThreadRef(props.environmentId, props.threadId)),
    (thread) => {
      const projection = thread?.projection;
      const run = projection?.runs.find((candidate) => candidate.id === props.runId);
      return (
        projection !== undefined &&
        run !== undefined &&
        workspacePreparationRetryRunIds([run], projection.turnItems).has(run.id)
      );
    },
  );
  const retry = useAtomCommand(threadEnvironment.retryWorkspacePreparation, "retry setup");
  const [busy, setBusy] = useState(false);
  if (!retryable) return null;
  return (
    <View className={props.inline ? "shrink-0" : "ml-7 mt-2"}>
      <Button
        label={gt`Retry`}
        tone="secondary"
        accessibilityLabel={gt`Retry workspace preparation`}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void Haptics.selectionAsync();
          void retry({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, runId: props.runId },
          }).finally(() => setBusy(false));
        }}
        icon="arrow.clockwise"
      />
    </View>
  );
}

// Rows that aren't sign-in notices read this, so every row reads an atom.
const NO_SETTINGS = Atom.make<ServerSettings | null>(null);
const NOT_SIGNED_IN = Atom.make(false);
const NO_STREAMING_TEXT = Atom.make<string | null>(null);
const NO_TARGET = Atom.make(null);
const selectShellTitle = (shell: { readonly title: string } | null) =>
  shell === null ? null : shell.title.trim();

function ThreadReadWorkLogLink(props: {
  readonly target: ScopedThreadRef;
  readonly sourceEnvironmentId: EnvironmentId;
  readonly title: string;
  readonly linked: boolean;
  readonly checkLinked: boolean;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const open = useOpenLinkedThread();
  const openLinked = useOpenLinkedThreadRead();
  const links = useLinkedEnvironments(
    props.checkLinked ? props.sourceEnvironmentId : null,
    props.checkLinked ? [props.target.environmentId] : [],
  );
  const label = links.get(props.target.environmentId);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={gt`Open thread ${{ title: props.title }}`}
      hitSlop={6}
      className="size-7 shrink-0 items-center justify-center rounded-md active:bg-subtle"
      onPress={() => {
        if (props.linked || label !== undefined) {
          openLinked(
            props.target,
            {
              viaEnvironmentId: props.sourceEnvironmentId,
              label: label ?? props.target.environmentId,
            },
            props.title,
          );
        } else {
          open(props.target);
        }
      }}
    >
      <SymbolView name="arrow.up.right" size={12} tintColor={props.iconColor} type="monochrome" />
    </Pressable>
  );
}

const ThreadWorkLogRow = function ThreadWorkLogRow(
  props: Omit<
    ThreadWorkLogProps,
    | "onGroupResize"
    | "expandedRowHeights"
    | "continuesWorkLog"
    | "activities"
    | "copiedRowId"
    | "edgeFadeColor"
    | "expandedRows"
    | "onCopyRow"
    | "rowSizing"
    | "scrollPositions"
  > & {
    readonly row: ThreadFeedActivity;
    readonly copied: boolean;
    readonly expanded: boolean;
    readonly onCopyRow: (request: Omit<WorkRowCopyRequest, "fetchTurnItem">) => void;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const { row, expanded } = props;
  const openLinkedThread = useOpenLinkedThread();
  const motion = useNoticeMotion();
  const readTarget = threadReadTarget(row.projectedItem.item, props.environmentId);
  const readRef = readTarget?.ref ?? null;
  const remoteRead = readRef !== null && readRef.environmentId !== props.environmentId;
  const targetConnectionPhase = useAtomValue(
    remoteRead ? environmentPresentations.presentationAtom(readRef.environmentId) : NO_TARGET,
    (environment) => environment?.connection.phase ?? null,
  );
  const targetConnected = targetConnectionPhase === "connected";
  const readShellTitle = useAtomValue(
    readRef === null ? NO_TARGET : environmentThreadShells.quietThreadShellAtom(readRef),
    selectShellTitle,
  );
  const readTitleLookup = useEnvironmentQuery(
    readRef && readShellTitle === null && (!remoteRead || targetConnected)
      ? orchestrationEnvironment.threadTitles({
          environmentId: readRef.environmentId,
          input: { threadIds: [readRef.threadId] },
        })
      : null,
  );
  const lookedUpTitle = readRef ? readTitleLookup.data?.[readRef.threadId] : undefined;
  const readTitle =
    readShellTitle ||
    (typeof lookedUpTitle === "string" ? lookedUpTitle.trim() : "") ||
    readTarget?.title;
  const canSignInToMcp = useAtomValue(
    threadEnvironment.mcpSignInStart.permissionAtom(props.environmentId),
  );
  const [mcpSignInOpen, setMcpSignInOpen] = useState(false);
  const signInNotice = row.projectedItem.item;
  const serverIcon = useMcpServerIcon(row.workEntry.toolSource?.key);
  const noticeSettings = useAtomValue(
    signInNotice.type === "system_notice" && signInNotice.mcpSignIn !== undefined
      ? serverEnvironment.settingsValueAtom(props.environmentId)
      : NO_SETTINGS,
  );
  const noticeProjectId = useAtomValue(
    noticeSettings === null || signInNotice.type !== "system_notice"
      ? NO_TARGET
      : environmentThreadShells.quietThreadShellAtom(
          scopeThreadRef(props.environmentId, signInNotice.threadId),
        ),
    (thread) => thread?.projectId ?? null,
  );
  const mcpTurnedOff =
    noticeSettings !== null &&
    signInNotice.type === "system_notice" &&
    signInNotice.mcpSignIn !== undefined &&
    isAgentMcpServerOff(noticeSettings, signInNotice.mcpSignIn.server, noticeProjectId);
  const mcpSignedIn = useAtomValue(
    signInNotice.type === "system_notice" && signInNotice.mcpSignIn !== undefined
      ? threadEnvironment.mcpSignedInAtom(props.environmentId, {
          threadId: signInNotice.threadId,
          server: signInNotice.mcpSignIn.server,
          noticeAt: DateTime.toEpochMillis(signInNotice.updatedAt),
        })
      : NOT_SIGNED_IN,
  );
  const reasoning = row.projectedItem.item.type === "reasoning" ? row.projectedItem.item : null;
  const liveReasoningText = useAtomValue(
    row.lifecycleStatus === "inProgress" && reasoning?.streaming && props.detailRef != null
      ? environmentThreadDetails.reasoningTextAtom(props.detailRef, reasoning.id)
      : NO_STREAMING_TEXT,
  );
  const failureItem = row.projectedItem.item;
  if (failureItem.type === "error" && failureItem.status === "failed") {
    const warning = failureItem.failure.class === "usage_limit";
    const timestamp = new Date(row.createdAt);
    const resetAt = failureItem.failure.resetAt;
    // The reset time is the viewer's local time; naming the zone keeps it unambiguous.
    const resetTime = resetAt
      ? `${new Date(resetAt).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })} (${new Intl.DateTimeFormat().resolvedOptions().timeZone})`
      : null;
    const label = warning
      ? resetTime
        ? gt`Usage limit reached. Retry after ${{ resetTime }}.`
        : gt`Usage limit reached.`
      : row.summary;
    const errorRow = (
      <WorkLogPressable
        accessibilityLabel={
          warning
            ? label
            : gt`${{ summary: row.summary }}: ${{ message: failureItem.failure.message }}`
        }
        accessibilityHint={gt`Long press to copy.`}
        onLongPress={() => props.onCopyRow({ row, fetchedItem: null, isRead: false })}
      >
        <View className="flex-1 py-1">
          <View className="flex-row items-center gap-1.5">
            <WorkLogIconSlot>
              <WorkLogIcon
                icon="exclamationmark.circle"
                color={props.iconSubtleColor}
                colorClassName={warning ? "accent-warning-foreground" : "accent-danger-foreground"}
              />
            </WorkLogIconSlot>
            <Text
              className={
                warning
                  ? "min-w-0 flex-1 font-supaterm-medium text-sm text-warning-foreground"
                  : "min-w-0 flex-1 font-supaterm-medium text-sm text-adaptive-rose-600-400"
              }
            >
              {label}
            </Text>
            {props.copied ? (
              <Text className="pr-1 font-supaterm-medium text-3xs text-adaptive-emerald-600-400">
                <T>Copied</T>
              </Text>
            ) : null}
            <Text
              accessibilityLabel={timestamp.toLocaleString()}
              className="shrink-0 text-xs text-foreground-muted"
            >
              {timestamp.toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </Text>
          </View>
          {!warning ? (
            <Text selectable className="ml-7 text-sm text-foreground">
              {failureItem.failure.message}
            </Text>
          ) : null}
          {failureItem.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE &&
          failureItem.runId !== null ? (
            <WorkspacePreparationRetryButton
              environmentId={props.environmentId}
              threadId={failureItem.threadId}
              runId={failureItem.runId}
            />
          ) : null}
        </View>
      </WorkLogPressable>
    );
    const verificationUrl = failureItem.failure.verificationUrl;
    return verificationUrl === undefined ? (
      errorRow
    ) : (
      <View>
        {errorRow}
        <View className="ml-7 mt-1.5 pb-1">
          <Button
            label={gt`Verify Google account`}
            size="compact"
            tone="secondary"
            onPress={() => void tryOpenExternalUrl(verificationUrl, "provider-auth")}
          />
        </View>
      </View>
    );
  }
  const notifiedSubagentThreadId =
    row.projectedItem.item.type === "notification"
      ? notificationChildThreadId(row.projectedItem.item.source)
      : undefined;
  const notice = row.projectedItem.item;
  const mcpSignInTarget: McpSignInTarget | null =
    canSignInToMcp &&
    notice.type === "system_notice" &&
    notice.mcpSignIn !== undefined &&
    notice.providerThreadId !== null
      ? {
          threadId: notice.threadId,
          providerThreadId: notice.providerThreadId,
          server: notice.mcpSignIn.server,
        }
      : null;
  // Signed in or turned off, the notice is an ordinary row again.
  const opensMcpSignIn = mcpSignInTarget !== null && !mcpSignedIn && !mcpTurnedOff;
  // A sign-in notice opens its sheet instead; a nested button would be out of VoiceOver's reach.
  const canExpand = row.canExpand && notifiedSubagentThreadId === undefined && !opensMcpSignIn;
  const workEntry =
    liveReasoningText !== null && liveReasoningText !== row.workEntry.detail
      ? { ...row.workEntry, detail: liveReasoningText }
      : row.workEntry;
  const toolPresentation = resolveWorkEntryToolPresentation(workEntry, undefined, messages);
  const answer = workEntry.questionAnswer;
  const previewText =
    readTitle ?? row.groupStandIn?.label ?? workEntryRowLabel(workEntry, false, messages);
  const history = answer
    ? getQuestionAnswerHistory(answer, userInputRequestQuestions(row.projectedItem.item), messages)
    : null;
  const answerPreview = history?.preview;
  const display = readTitle
    ? { text: readTitle }
    : row.groupStandIn
      ? { text: row.groupStandIn.label }
      : workEntryRowDisplay(workEntry, expanded, messages);
  const displayText = display.text;
  const expandedRetry = expanded && notice.type === "error" && notice.retry !== undefined;
  const accessiblePreview = [previewText, expandedRetry ? displayText : answerPreview]
    .filter(Boolean)
    .join(": ");
  const commandNotice =
    notice.type === "notification" && notice.summary === displayText
      ? commandNotificationLabel(notice)
      : undefined;
  const isSystemNotice = row.projectedItem.item.type === "system_notice";
  const isUsageLimit =
    row.projectedItem.item.type === "error" &&
    row.projectedItem.item.failure.class === "usage_limit" &&
    row.projectedItem.item.status !== "completed";
  const iconIsDestructive =
    !isSystemNotice && !isUsageLimit && (row.icon === "alert" || row.icon === "warning");
  const failed = row.status === "failure";
  const toolIcon = row.workEntry.toolIcon ?? row.workEntry.toolSource?.icon ?? serverIcon;
  const icon = reasoning ? THINKING_ICON : (toolPresentation?.icon ?? workRowSymbolName(row.icon));
  const isLiveStep = row.live && !expanded && row.groupStandIn !== undefined;
  const takesOverStep =
    isLiveStep && props.detailRef != null && liveSteps.has(props.detailRef.threadId);

  // The nested list repositions its siblings as soon as the row changes size.
  const layout = row.groupedToolDetail ? undefined : WORK_LOG_LAYOUT_TRANSITION;
  return (
    <Animated.View
      className="overflow-hidden"
      {...(!takesOverStep && !row.groupedToolDetail && isFreshRow(row.createdAt)
        ? { entering: motion.entering }
        : {})}
    >
      <WorkLogPressable
        trailing={
          readRef && readTitle ? (
            <ThreadReadWorkLogLink
              target={readRef}
              sourceEnvironmentId={props.environmentId}
              title={readTitle}
              linked={remoteRead && targetConnectionPhase === null}
              checkLinked={remoteRead && !targetConnected}
              iconColor={props.iconSubtleColor}
            />
          ) : row.projectedItem.visibility === "local" &&
            notice.type === "run_interrupt_result" &&
            notice.runId !== null ? (
            <WorkspacePreparationRetryButton
              inline
              environmentId={props.environmentId}
              threadId={notice.threadId}
              runId={notice.runId}
            />
          ) : null
        }
        accessibilityRole={
          notifiedSubagentThreadId !== undefined
            ? "link"
            : canExpand || opensMcpSignIn
              ? "button"
              : undefined
        }
        accessibilityLabel={
          failed
            ? gt`${{ preview: accessiblePreview }}, tool call failed`
            : mcpSignInTarget !== null && mcpSignedIn
              ? gt`${{ preview: accessiblePreview }}, signed in`
              : mcpSignInTarget !== null && mcpTurnedOff
                ? gt`${{ preview: accessiblePreview }}, turned off`
                : accessiblePreview
        }
        accessibilityHint={
          notifiedSubagentThreadId !== undefined
            ? gt`Opens this agent's thread. Long press to copy.`
            : opensMcpSignIn
              ? gt`Opens the sign-in. Long press to copy.`
              : canExpand
                ? expanded
                  ? gt`Double tap to hide full details. Long press to copy.`
                  : gt`Double tap to show full details. Long press to copy.`
                : gt`Long press to copy.`
        }
        accessibilityState={canExpand ? { expanded } : undefined}
        onPress={() => {
          if (notifiedSubagentThreadId !== undefined) {
            openLinkedThread({
              environmentId: String(props.environmentId),
              threadId: String(notifiedSubagentThreadId),
            });
            return;
          }
          if (opensMcpSignIn) {
            void Haptics.selectionAsync();
            setMcpSignInOpen(true);
            return;
          }
          if (canExpand) {
            void Haptics.selectionAsync();
            props.onToggleRow(row.id, props.anchorKey, row.groupStandIn?.groupId);
          }
        }}
        onLongPress={() =>
          props.onCopyRow({
            row,
            fetchedItem:
              reasoning !== null &&
              liveReasoningText !== null &&
              liveReasoningText !== reasoning.text
                ? { ...reasoning, text: liveReasoningText }
                : null,
            isRead: toolGroupAction(row.workEntry) === "read",
          })
        }
      >
        {isLiveStep ? (
          <LiveStepContent
            stepId={row.id}
            threadId={props.detailRef?.threadId}
            environmentId={props.environmentId}
            icon={icon}
            iconSubtleColor={props.iconSubtleColor}
            label={displayText}
            showIcon
            themeAppearance={props.themeAppearance}
            toolIcon={toolIcon}
          />
        ) : row.live && !expanded ? (
          <ShimmeringWorkContent
            environmentId={props.environmentId}
            icon={icon}
            iconSubtleColor={props.iconSubtleColor}
            label={displayText}
            showIcon
            themeAppearance={props.themeAppearance}
            toolIcon={toolIcon}
          />
        ) : (
          <>
            <WorkLogIconSlot>
              {toolIcon ? (
                <ToolActivityIconView
                  environmentId={props.environmentId}
                  icon={toolIcon}
                  fallback={icon}
                  fallbackColor={props.iconSubtleColor}
                  themeAppearance={props.themeAppearance}
                />
              ) : (
                <WorkLogIcon
                  icon={icon}
                  color={props.iconSubtleColor}
                  colorClassName={
                    isUsageLimit
                      ? "accent-warning-foreground"
                      : iconIsDestructive
                        ? "accent-adaptive-rose-600-400"
                        : failed
                          ? "accent-danger-foreground/40"
                          : undefined
                  }
                />
              )}
            </WorkLogIconSlot>
            {commandNotice ? (
              <View className="min-w-0 flex-1 flex-row items-baseline">
                <Text numberOfLines={1} className="shrink text-sm text-foreground-muted">
                  {commandNotice.label}
                </Text>
                <Text numberOfLines={1} className="text-sm text-foreground-muted">
                  {commandNotice.suffix}
                </Text>
              </View>
            ) : answerPreview ? (
              <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
                <Text numberOfLines={1} className="shrink text-sm text-foreground-muted">
                  {displayText}
                </Text>
                <Text
                  numberOfLines={1}
                  className={cn(
                    "max-w-[50%] text-sm",
                    expanded ? "text-foreground-muted" : "text-foreground",
                  )}
                >
                  {answerPreview}
                </Text>
              </View>
            ) : (
              <WorkLogLabel
                tone={isUsageLimit ? "warning" : iconIsDestructive ? "danger" : "default"}
                ellipsizeMode={"path" in display ? "middle" : "tail"}
                wrap={expandedRetry}
              >
                {displayText}
              </WorkLogLabel>
            )}
          </>
        )}

        <View className="shrink-0 flex-row items-center gap-px">
          {props.copied ? (
            <Text className="pr-1 font-supaterm-medium text-3xs text-adaptive-emerald-600-400">
              <T>Copied</T>
            </Text>
          ) : mcpSignInTarget !== null ? (
            <Text
              className={cn(
                "pr-1 font-supaterm-medium text-sm",
                mcpSignedIn
                  ? "text-adaptive-emerald-600-400"
                  : mcpTurnedOff
                    ? "text-foreground-muted"
                    : "text-primary",
              )}
            >
              {mcpSignedIn ? <T>Signed in</T> : mcpTurnedOff ? <T>Turned off</T> : <T>Sign in</T>}
            </Text>
          ) : null}
          {failed && (toolIcon !== undefined || icon === "supaterm") ? (
            <View
              className="h-4 w-4 items-center justify-center"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <SymbolView
                name="xmark"
                size={11}
                tintColorClassName="accent-danger-foreground/40"
                type="monochrome"
              />
            </View>
          ) : null}
          <View className="h-4 w-4 items-center justify-center">
            {canExpand ? (
              <ThreadDisclosureChevron
                expanded={expanded}
                collapsedDirection="down"
                size={11}
                tintColor={props.iconSubtleColor}
              />
            ) : null}
          </View>
        </View>
      </WorkLogPressable>
      {mcpSignInOpen && mcpSignInTarget !== null ? (
        <McpSignInSheet
          environmentId={props.environmentId}
          target={mcpSignInTarget}
          dismissible
          onClose={() => setMcpSignInOpen(false)}
        />
      ) : null}

      <MotionPresence visible={expanded && canExpand && !expandedRetry}>
        {() => (
          <ThreadWorkLogDetail
            answerEntries={history?.entries}
            row={row}
            environmentId={props.environmentId}
            renderImage={props.renderImage}
            renderReasoning={props.renderReasoning}
            onPressPreview={props.onPressPreview}
            themeAppearance={props.themeAppearance}
          />
        )}
      </MotionPresence>
    </Animated.View>
  );
};

export function ThreadWorkGroupToggle(props: {
  readonly detailRef?: ScopedThreadRef | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly expanded: boolean;
  readonly hiddenCount: number;
  readonly iconSubtleColor: import("react-native").ColorValue;
  readonly summary: string;
  readonly summaryKind: ToolGroupSummaryKind;
  readonly summaryToolIcon?: "browser" | "device" | "supaterm" | "pull-request";
  readonly themeAppearance: "light" | "dark";
  readonly toolSurface?: import("@supaterm/contracts/providerRuntime").ToolActivitySurface;
  readonly toolSourceKey?: string | undefined;
  readonly toolIcon?: ToolActivityIcon;
  readonly hasFailure: boolean;
  readonly shimmer: boolean;
  readonly stepId: string;
  readonly thought?: string | undefined;
  readonly streamingThoughtItemId?: TurnItemId | undefined;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const liveReasoningText = useAtomValue(
    props.detailRef != null && props.streamingThoughtItemId !== undefined
      ? environmentThreadDetails.reasoningTextAtom(props.detailRef, props.streamingThoughtItemId)
      : NO_STREAMING_TEXT,
  );
  const serverIcon = useMcpServerIcon(props.toolSourceKey);
  const toolIcon = props.toolIcon ?? serverIcon;
  const thought =
    liveReasoningText !== null
      ? formatLiveThoughtPreview(liveReasoningText) || props.thought
      : props.thought;
  const statusLabel = props.hasFailure
    ? gt`${{ preview: props.summary }}, tool call failed`
    : props.summary;
  const accessibilityLabel = thought ? `${thought} ${statusLabel}` : statusLabel;
  const icon =
    props.summaryToolIcon ??
    (props.toolSurface
      ? workRowSymbolName(props.toolSurface)
      : toolGroupSummarySymbolName(props.summaryKind));

  return (
    <WorkLogBlock layout="group-header">
      {thought ? (
        <Pressable
          accessible={false}
          onPress={props.onToggle}
          className="flex-row items-start gap-1.5 rounded-md px-0.5 active:bg-subtle"
        >
          <WorkLogIconSlot>
            <WorkLogIcon icon={THINKING_ICON} color={props.iconSubtleColor} />
          </WorkLogIconSlot>
          <Text
            selectable={false}
            numberOfLines={4}
            ellipsizeMode="tail"
            className="min-w-0 flex-1 py-0.5 text-sm text-foreground-muted"
          >
            {thought}
          </Text>
        </Pressable>
      ) : null}
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1">
          <WorkLogPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: props.expanded }}
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={
              props.expanded
                ? gt`${plural(
                    { count: props.hiddenCount },
                    {
                      one: part`Double tap to hide ${{ count: props.hiddenCount }} tool call.`,
                      other: part`Double tap to hide ${{ count: props.hiddenCount }} tool calls.`,
                    },
                  )}`
                : gt`${plural(
                    { count: props.hiddenCount },
                    {
                      one: part`Double tap to show ${{ count: props.hiddenCount }} tool call.`,
                      other: part`Double tap to show ${{ count: props.hiddenCount }} tool calls.`,
                    },
                  )}`
            }
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggle();
            }}
            rowSizing={props.rowSizing}
          >
            {props.shimmer ? (
              <LiveStepContent
                stepId={props.stepId}
                threadId={props.detailRef?.threadId}
                environmentId={props.environmentId}
                icon={icon}
                iconSubtleColor={props.iconSubtleColor}
                label={props.summary}
                showIcon
                themeAppearance={props.themeAppearance}
                toolIcon={toolIcon}
              />
            ) : (
              <>
                <WorkLogIconSlot>
                  <ToolActivityIconView
                    environmentId={props.environmentId}
                    icon={toolIcon}
                    fallback={icon}
                    fallbackColor={props.iconSubtleColor}
                    themeAppearance={props.themeAppearance}
                  />
                </WorkLogIconSlot>
                <WorkLogLabel>{props.summary}</WorkLogLabel>
              </>
            )}
            <ThreadDisclosureChevron
              expanded={props.expanded}
              collapsedDirection="down"
              size={11}
              tintColor={props.iconSubtleColor}
            />
          </WorkLogPressable>
        </View>
      </View>
    </WorkLogBlock>
  );
}

export function ThreadThinkingRow(props: {
  readonly detailRef?: ScopedThreadRef | null | undefined;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly iconSubtleColor: ColorValue;
  readonly label?: string | undefined;
  readonly waitingOnSubagents?: boolean | undefined;
  readonly providerStartingLabel?: string | undefined;
  /** The starting provider, whose logo replaces the thinking icon. */
  readonly providerStartingDriver?: string | undefined;
  readonly streamingSource?: ThreadFeedStreamingTextSource | undefined;
}) {
  const gt = useGT();
  const liveText = useAtomValue(
    props.detailRef != null && props.streamingSource !== undefined
      ? props.streamingSource.type === "reasoning"
        ? environmentThreadDetails.reasoningTextAtom(props.detailRef, props.streamingSource.itemId)
        : environmentThreadDetails.assistantMessageTextAtom(
            props.detailRef,
            props.streamingSource.itemId,
          )
      : NO_STREAMING_TEXT,
  );
  const liveLabel = liveText !== null ? formatLiveThoughtPreview(liveText) || undefined : undefined;
  const label = props.providerStartingLabel ?? liveLabel ?? props.label ?? gt`Thinking`;
  const driver = props.providerStartingDriver;
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="-mx-1 min-h-8 flex-row items-center px-1.5 py-0"
      style={{ minHeight: props.rowSizing.estimatedRowHeight }}
    >
      <LiveStepContent
        stepId={label === liveLabel ? props.streamingSource?.itemId : label}
        threadId={props.detailRef?.threadId}
        icon={props.waitingOnSubagents ? "robot" : THINKING_ICON}
        iconNode={
          driver === undefined ? undefined : (
            <ProviderIcon provider={driver} size={14} color={props.iconSubtleColor} />
          )
        }
        iconSubtleColor={props.iconSubtleColor}
        label={label}
        showIcon
      />
    </View>
  );
}

function ToolActivityIconView(props: {
  readonly environmentId: EnvironmentId;
  readonly icon?: ToolActivityIcon;
  readonly fallback: WorkContentIcon;
  readonly fallbackColor: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  if (!props.icon) {
    return <WorkLogIcon icon={props.fallback} color={props.fallbackColor} />;
  }
  if (props.icon._tag === "website") {
    const source = toolActivityFaviconUrl(props.icon, props.themeAppearance, 32);
    return source ? (
      <ToolActivityImage
        key={source}
        source={source}
        fallback={props.fallback}
        color={props.fallbackColor}
        themeAppearance={props.themeAppearance}
      />
    ) : (
      <WorkLogIcon icon={props.fallback} color={props.fallbackColor} />
    );
  }
  if (props.icon._tag === "themed-logo") {
    const source =
      props.themeAppearance === "dark"
        ? (props.icon.logoUrlDark ?? props.icon.logoUrl)
        : props.icon.logoUrl;
    return (
      <ToolActivityImage
        key={source}
        source={source}
        fallback={props.fallback}
        color={props.fallbackColor}
        themeAppearance={props.themeAppearance}
      />
    );
  }
  return (
    <NativeAppToolActivityIcon
      environmentId={props.environmentId}
      app={props.icon.app}
      fallback={props.fallback}
      color={props.fallbackColor}
      themeAppearance={props.themeAppearance}
    />
  );
}

function NativeAppToolActivityIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly app: Extract<ToolActivityIcon, { readonly _tag: "native-app" }>["app"];
  readonly fallback: WorkContentIcon;
  readonly color: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  const source = useAssetUrl(props.environmentId, {
    _tag: "native-app-icon",
    app: props.app,
  });
  return source ? (
    <ToolActivityImage
      key={source}
      source={source}
      fallback={props.fallback}
      color={props.color}
      themeAppearance={props.themeAppearance}
    />
  ) : (
    <WorkLogIcon icon={props.fallback} color={props.color} />
  );
}

function ToolActivityImage(props: {
  readonly source: string;
  readonly fallback: WorkContentIcon;
  readonly color: ColorValue;
  readonly themeAppearance: "light" | "dark";
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <View className="h-4 w-4 items-center justify-center overflow-hidden rounded-[3px] bg-screen">
      {!loaded || failed ? <WorkLogIcon icon={props.fallback} color={props.color} /> : null}
      {!failed ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            props.themeAppearance === "light" ? { filter: [{ brightness: 0.7 }] } : undefined,
          ]}
        >
          <Image
            source={props.source}
            cachePolicy="memory-disk"
            contentFit="contain"
            style={[
              StyleSheet.absoluteFill,
              { opacity: loaded ? (props.themeAppearance === "dark" ? 0.7 : 1) : 0 },
            ]}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </View>
      ) : null}
    </View>
  );
}

function toolGroupSummarySymbolName(kind: ToolGroupSummaryKind): AppSymbolName {
  switch (kind) {
    case "pull-request":
    case "link-pr":
    case "unlink-pr":
    case "list-prs":
    case "watch-pr":
    case "unwatch-pr":
      return PullRequestGlyph.pullRequest;
    case "read":
      return { ios: "eye", android: "visibility" };
    case "edit":
      return { ios: "square.and.pencil", android: "edit" };
    case "thread-create":
      return { ios: "bubble.left", android: "chat" };
    case "command":
      return { ios: "terminal", android: "terminal" };
    case "device":
      return { ios: "iphone", android: "smartphone" };
    case "browser":
    case "search":
      return { ios: "globe", android: "public" };
    case "file-search":
    case "code-search":
      return "magnifyingglass";
    case "other":
      return { ios: "wrench", android: "build" };
    case "reasoning":
      return THINKING_ICON;
    case "agent-tool":
      return "robot";
    case "tone-tool":
      return { ios: "bolt", android: "bolt" };
    case "dynamic-tool":
    case "update":
    case "mixed":
      return { ios: "hammer", android: "construction" };
  }
}
