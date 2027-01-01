import { formatDuration, formatLiveDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { Button } from "../../components/ui/Button";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  WORKTREE_SETUP_STAGE_ORDER,
  type WorktreeSetupStage,
} from "@supaterm/contracts/worktreeSetup";
import { worktreeSetupStageLabel } from "@supaterm/client-runtime/contract-labels";
import {
  worktreeSetupIsSummary,
  worktreeSetupRowKey,
  worktreeSetupSkip,
  worktreeSetupSlowAt,
  worktreeSetupStageAccessibleLabel,
  worktreeSetupStageDetail,
  worktreeSetupStageNote,
  worktreeSetupStageStartsOpen,
  worktreeSetupSummaryAccessibleLabel,
  worktreeSetupSummaryStatus,
  type WorktreeSetupStageDetail,
} from "@supaterm/client-runtime/worktree-setup";
import { useEffect, type ReactNode } from "react";
import { View, type ColorValue } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { MotionPresence } from "../../components/ui/MotionPresence";
import * as Haptics from "expo-haptics";
import { useDeadlinePassed } from "../../lib/clock";
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { deriveThreadWorkLogSizing } from "../../lib/layout";
import {
  WorkLogBlock,
  WorkLogDetailScroll,
  WorkLogDisclosureSlot,
  WorkLogIconSlot,
  WorkLogLabel,
  WorkLogPlainRow,
  WorkLogPressable,
  WorkLogRows,
} from "./work-log-layout";
import { ShimmeringWorkContent, WorkLogIcon } from "./thread-work-log";
import { CommandCodeText } from "./thread-work-log-detail";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { useGT, useMessages } from "gt-react-native";
import { useFormattingLocale } from "../../i18n/formattingLocale";

import type { WorktreeSetupCardProps } from "./worktree-setup-state";

function Elapsed({
  environmentId,
  startedAt,
  endedAt,
  live,
}: {
  environmentId: EnvironmentId;
  startedAt: string | null;
  endedAt: string | null;
  live: boolean;
}) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const start = Date.parse(startedAt ?? "");
  const running = live && !endedAt;
  const now = useVisibleElapsedClock(
    environmentId,
    running && Number.isFinite(start) ? start : null,
  );
  const duration = (running ? now : Date.parse(endedAt ?? "")) - start;
  if (!Number.isFinite(duration)) return null;
  return (
    <Text className="text-2xs text-foreground-muted" style={{ fontVariant: ["tabular-nums"] }}>
      {running ? formatLiveDuration(duration, m, locale) : formatDuration(Math.max(0, duration), m)}
    </Text>
  );
}

const icons: Record<WorktreeSetupStage["status"], AppSymbolName> = {
  pending: "circle",
  running: "clock",
  done: "checkmark",
  skipped: "minus",
  failed: "xmark",
  warning: "exclamationmark.triangle",
};

interface SetupRowProps {
  readonly iconSubtleColor: ColorValue;
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
}

interface SetupViewProps extends SetupRowProps {
  readonly environmentId: EnvironmentId;
  readonly themeAppearance: "light" | "dark";
  /** Shared with the feed's tool rows, so a row stays open after it scrolls away. */
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly onToggleRow: (rowId: string, expanded: boolean) => void;
}

export const WORKTREE_SETUP_EXIT_MS = 200;
const EXIT_EASING = Easing.bezier(0.32, 0.72, 0, 1);

export function WorktreeSetupCard({
  exiting,
  ...props
}: WorktreeSetupCardProps & SetupViewProps & { readonly exiting: boolean }) {
  const reduceMotion = useReduceMotion();
  const height = useSharedValue(0);
  const progress = useSharedValue(1);
  const collapseStyle = useAnimatedStyle(() => {
    const remaining = progress.get();
    return remaining < 1 ? { height: height.get() * remaining, opacity: remaining } : {};
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- hands the collapse to the UI thread once the setup leaves the feed
  useEffect(() => {
    if (!exiting) return;
    progress.set(
      withTiming(0, { duration: WORKTREE_SETUP_EXIT_MS, easing: EXIT_EASING, reduceMotion }),
    );
  }, [exiting, progress, reduceMotion]);
  return (
    <Animated.View
      style={collapseStyle}
      className="overflow-hidden"
      onLayout={exiting ? undefined : (event) => height.set(event.nativeEvent.layout.height)}
      pointerEvents={exiting ? "none" : "auto"}
      accessibilityElementsHidden={exiting}
      importantForAccessibility={exiting ? "no-hide-descendants" : "auto"}
    >
      {worktreeSetupIsSummary(props.snapshot, props.turnStarted) ? (
        <WorktreeSetupSummaryRow {...props} />
      ) : (
        <WorktreeSetupHeaderCard {...props} />
      )}
    </Animated.View>
  );
}

function WorktreeSetupHeaderCard(props: WorktreeSetupCardProps & SetupViewProps) {
  const gt = useGT();
  const { snapshot, turnStarted } = props;
  const skip = worktreeSetupSkip(snapshot);
  const onSkip = skip && (skip === "script" ? props.onSkipScript : props.onSkipWorktree);
  const slow = useDeadlinePassed(worktreeSetupSlowAt(props.environmentId, snapshot));
  const running = snapshot.phase === "running";
  const failed =
    snapshot.phase === "failed" || snapshot.stages.some((stage) => stage.status === "failed");
  const label = running
    ? gt`Setting up worktree…`
    : snapshot.phase === "cancelled"
      ? gt`Worktree setup cancelled`
      : snapshot.phase === "failed"
        ? gt`Worktree setup failed`
        : failed
          ? gt`Setup script failed`
          : gt`Worktree ready`;

  return (
    <View accessibilityLabel={gt`Worktree setup`} className="py-1">
      <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-1">
        <HeaderLabel label={label} active={running} failed={failed} />
        <Elapsed
          environmentId={props.environmentId}
          startedAt={snapshot.startedAt}
          endedAt={snapshot.endedAt}
          live={running}
        />
      </View>
      <View className="pt-1 pb-2">
        <SetupStages {...props} omitAgent />
        {slow && !turnStarted && onSkip ? (
          <Animated.View entering={FadeIn.duration(140)} className="ml-8 flex-row pt-2">
            <Button
              label={skip === "script" ? gt`Skip script` : gt`Skip worktree`}
              accessibilityHint={
                skip === "script"
                  ? gt`Stops the setup script and starts the agent`
                  : gt`Runs the agent in the project folder instead`
              }
              onPress={onSkip}
            />
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function SetupStages({
  snapshot,
  projectRoot,
  omitAgent = false,
  ...view
}: SetupViewProps &
  Pick<WorktreeSetupCardProps, "snapshot" | "projectRoot"> & { omitAgent?: boolean }) {
  return (
    <WorkLogRows>
      {snapshot.stages
        .filter((stage) => !omitAgent || stage.id !== "agent")
        .map((stage) => {
          const rowId = worktreeSetupRowKey(snapshot, stage.id);
          const detail = worktreeSetupStageDetail(snapshot, stage, projectRoot);
          const expanded = view.expandedRows[rowId] ?? worktreeSetupStageStartsOpen(stage);
          return (
            <View key={stage.id}>
              <StageRow
                environmentId={view.environmentId}
                iconSubtleColor={view.iconSubtleColor}
                rowSizing={view.rowSizing}
                stage={stage}
                scriptName={snapshot.setupScript?.name ?? null}
                setupEndedAt={snapshot.endedAt}
                expanded={detail ? expanded : null}
                onToggle={() => view.onToggleRow(rowId, !expanded)}
              />
              {detail ? (
                <MotionPresence visible={expanded}>
                  {() => (
                    <StageDetail
                      detail={detail}
                      status={stage.status}
                      themeAppearance={view.themeAppearance}
                    />
                  )}
                </MotionPresence>
              ) : null}
            </View>
          );
        })}
    </WorkLogRows>
  );
}

function WorktreeSetupSummaryRow(props: WorktreeSetupCardProps & SetupViewProps) {
  const gt = useGT();
  const m = useMessages();
  const { snapshot } = props;
  const rowId = worktreeSetupRowKey(snapshot, "summary");
  const expanded = props.expandedRows[rowId] ?? false;
  const running = snapshot.phase === "running";
  const status = running ? "running" : worktreeSetupSummaryStatus(snapshot);
  const label = running
    ? gt`Setting up worktree…`
    : snapshot.phase === "failed"
      ? gt`Worktree setup failed`
      : snapshot.phase === "cancelled"
        ? gt`Worktree setup cancelled`
        : status === "failed"
          ? gt`Worktree ready, setup script failed`
          : gt`Worktree ready`;
  return (
    <WorkLogBlock>
      <SetupRow
        label={label}
        accessibilityLabel={worktreeSetupSummaryAccessibleLabel(snapshot, label, m)}
        status={status}
        iconSubtleColor={props.iconSubtleColor}
        rowSizing={props.rowSizing}
        expanded={expanded}
        onToggle={() => props.onToggleRow(rowId, !expanded)}
      >
        <Elapsed
          environmentId={props.environmentId}
          startedAt={snapshot.startedAt}
          endedAt={snapshot.endedAt}
          live={running}
        />
      </SetupRow>
      <MotionPresence visible={expanded}>
        {() => (
          <>
            <SetupStages {...props} />
            {snapshot.phase === "failed" && snapshot.error ? (
              <Text
                selectable
                className="pb-1 pt-0.5 font-mono text-2xs leading-normal text-danger-foreground"
              >
                {snapshot.error}
              </Text>
            ) : null}
          </>
        )}
      </MotionPresence>
    </WorkLogBlock>
  );
}

// Same rows the first snapshot brings, so the card keeps its height when that snapshot lands.
const PREPARING_STAGES: ReadonlyArray<WorktreeSetupStage> = WORKTREE_SETUP_STAGE_ORDER.filter(
  (id) => id !== "agent",
).map((id) => ({
  id,
  status: "pending",
  startedAt: null,
  endedAt: null,
  percent: null,
  detail: null,
  tail: [],
}));

export function WorktreePreparingHeader(props: SetupRowProps) {
  const gt = useGT();
  return (
    <View className="py-1">
      <View className="min-h-11 flex-row items-center border-b border-border px-1">
        <HeaderLabel label={gt`Setting up worktree…`} active />
      </View>
      <View className="pt-1 pb-2">
        <WorkLogRows>
          {PREPARING_STAGES.map((stage) => (
            <StageRow
              key={stage.id}
              {...props}
              environmentId={null}
              stage={stage}
              scriptName={null}
              setupEndedAt={null}
              expanded={null}
            />
          ))}
        </WorkLogRows>
      </View>
    </View>
  );
}

function HeaderLabel({
  label,
  active,
  failed = false,
}: {
  label: string;
  active: boolean;
  failed?: boolean;
}) {
  return active ? (
    <ShimmeringWorkContent
      icon="clock"
      iconSubtleColor="transparent"
      label={label}
      showIcon={false}
    />
  ) : (
    <Text
      numberOfLines={1}
      className={
        failed
          ? "flex-1 text-sm text-danger-foreground"
          : "flex-1 text-sm text-foreground-secondary"
      }
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {label}
    </Text>
  );
}

/** A tool call's row, with a status icon and trailing text. */
function SetupRow({
  label,
  accessibilityLabel,
  status,
  iconSubtleColor,
  rowSizing,
  expanded,
  onToggle,
  children,
}: SetupRowProps & {
  label: string;
  accessibilityLabel: string;
  status: WorktreeSetupStage["status"];
  /** Null for a row with nothing to open. */
  expanded: boolean | null;
  onToggle?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const tone = status === "failed" ? "danger" : status === "warning" ? "warning" : "default";
  const content = (
    <>
      <View
        className="min-w-0 flex-1 flex-row items-center gap-1.5"
        style={status === "pending" ? { opacity: 0.4 } : undefined}
      >
        <WorkLogIconSlot>
          {status === "running" ? (
            <AppActivityIndicator
              size="small"
              colorClassName="accent-icon-muted"
              style={{ transform: [{ scale: 0.75 }] }}
            />
          ) : (
            <WorkLogIcon
              icon={icons[status]}
              color={iconSubtleColor}
              colorClassName={
                tone === "danger"
                  ? "accent-adaptive-rose-600-400"
                  : tone === "warning"
                    ? "accent-warning-foreground"
                    : undefined
              }
            />
          )}
        </WorkLogIconSlot>
        {status === "running" ? (
          <ShimmeringWorkContent
            icon="clock"
            iconSubtleColor="transparent"
            label={label}
            showIcon={false}
          />
        ) : (
          <WorkLogLabel tone={tone}>{label}</WorkLogLabel>
        )}
      </View>
      {children}
      <WorkLogDisclosureSlot expanded={expanded} color={iconSubtleColor} />
    </>
  );
  return expanded === null ? (
    <WorkLogPlainRow rowSizing={rowSizing} accessibilityLabel={accessibilityLabel}>
      {content}
    </WorkLogPlainRow>
  ) : (
    <WorkLogPressable
      rowSizing={rowSizing}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded }}
      onPress={() => {
        void Haptics.selectionAsync();
        onToggle?.();
      }}
    >
      {content}
    </WorkLogPressable>
  );
}

function StageRow({
  environmentId,
  stage,
  scriptName,
  setupEndedAt,
  ...row
}: SetupRowProps & {
  /** Null on a placeholder row, whose stage has no start to time from. */
  environmentId: EnvironmentId | null;
  stage: WorktreeSetupStage;
  scriptName: string | null;
  setupEndedAt: string | null;
  expanded: boolean | null;
  onToggle?: () => void;
}) {
  const m = useMessages();
  const label =
    stage.id === "setup-script"
      ? (scriptName ?? worktreeSetupStageLabel(stage.id, m))
      : worktreeSetupStageLabel(stage.id, m);
  const note = worktreeSetupStageNote(stage, m);
  return (
    <SetupRow
      {...row}
      label={label}
      accessibilityLabel={worktreeSetupStageAccessibleLabel({ stage, label, setupEndedAt }, m)}
      status={stage.status}
    >
      {note ? (
        <Text numberOfLines={1} className="max-w-[40%] shrink text-2xs text-foreground-muted">
          {note}
        </Text>
      ) : null}
      {environmentId !== null && stage.status !== "pending" && stage.status !== "skipped" ? (
        <Elapsed
          environmentId={environmentId}
          startedAt={stage.startedAt}
          endedAt={stage.endedAt ?? setupEndedAt}
          live={stage.status === "running"}
        />
      ) : null}
    </SetupRow>
  );
}

const LIVE_OUTPUT_SLOTS = [0, 1, 2, 3] as const;
const DETAIL_TEXT = "font-mono text-2xs leading-normal";

function StageDetail({
  detail,
  status,
  themeAppearance,
}: {
  detail: WorktreeSetupStageDetail;
  status: WorktreeSetupStage["status"];
  themeAppearance: "light" | "dark";
}) {
  const gt = useGT();
  const factLabels = {
    project: gt`Project`,
    branch: gt`Branch`,
    base: gt({ context: "git base branch" })`Base`,
    path: gt`Path`,
  };
  const { command, facts, message, output } = detail;
  return (
    <View className="pb-1 pt-0.5">
      <WorkLogDetailScroll>
        {facts.map(({ kind, value }) => (
          <Text key={kind} selectable className={`${DETAIL_TEXT} text-foreground`}>
            <Text className={`${DETAIL_TEXT} text-foreground-muted`}>{factLabels[kind]}</Text>{" "}
            {value}
          </Text>
        ))}
        {command ? (
          <View className={facts.length > 0 ? "mt-1.5" : undefined}>
            <CommandCodeText command={command} theme={themeAppearance} />
          </View>
        ) : null}
        {command !== null && status === "running" ? (
          // A fixed height keeps the rows below still while the script prints.
          <View accessibilityLabel={gt`Setup script output`} className="mt-1.5">
            {LIVE_OUTPUT_SLOTS.map((slot) => (
              <Text key={slot} numberOfLines={1} className={`${DETAIL_TEXT} text-foreground-muted`}>
                {output.slice(-LIVE_OUTPUT_SLOTS.length)[slot] || "\u00a0"}
              </Text>
            ))}
          </View>
        ) : output.length > 0 ? (
          <Text
            selectable
            accessibilityLabel={gt`Setup script output`}
            className={`mt-1.5 ${DETAIL_TEXT} text-foreground-muted`}
          >
            {output.join("\n")}
          </Text>
        ) : null}
        {message ? (
          <Text
            selectable
            className={`${command !== null || facts.length > 0 ? "mt-1.5 " : ""}${DETAIL_TEXT} ${
              status === "failed" ? "text-danger-foreground" : "text-foreground-muted"
            }`}
          >
            {message}
          </Text>
        ) : null}
      </WorkLogDetailScroll>
    </View>
  );
}
