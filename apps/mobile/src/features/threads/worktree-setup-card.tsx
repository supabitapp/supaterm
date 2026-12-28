import { formatDuration, formatLiveDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { Button } from "../../components/ui/Button";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  WORKTREE_SETUP_STAGE_ORDER,
  type WorktreeSetupSnapshot,
  type WorktreeSetupStage,
} from "@supaterm/contracts/worktreeSetup";
import { worktreeSetupStageLabel } from "@supaterm/client-runtime/contract-labels";
import {
  worktreeSetupAgentStarted,
  worktreeSetupSkip,
  worktreeSetupSlowAt,
} from "@supaterm/client-runtime/worktree-setup";
import { useEffect } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDeadlinePassed } from "../../lib/clock";
import { useReduceMotion } from "../../lib/useReducedMotionPreference";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { Sheet } from "../../components/ui/Sheet";
import { ShimmeringWorkContent } from "./thread-work-log";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { T, useGT, useMessages } from "gt-react-native";
import { useFormattingLocale } from "../../i18n/formattingLocale";

import { worktreeSetupCardMode, type WorktreeSetupCardProps } from "./worktree-setup-state";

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
    <Text className="text-2xs text-foreground-secondary" style={{ fontVariant: ["tabular-nums"] }}>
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

interface SetupDetailsControl {
  readonly onOpenDetails: () => void;
}

export const WORKTREE_SETUP_EXIT_MS = 200;
const EXIT_EASING = Easing.bezier(0.32, 0.72, 0, 1);

export function WorktreeSetupCard({
  exiting,
  ...props
}: WorktreeSetupCardProps &
  SetupDetailsControl & {
    readonly environmentId: EnvironmentId;
    readonly exiting: boolean;
    readonly chipCarried: boolean;
  }) {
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
      <SetupCard {...props} />
    </Animated.View>
  );
}

function SetupCard(
  props: WorktreeSetupCardProps &
    SetupDetailsControl & { readonly environmentId: EnvironmentId; readonly chipCarried: boolean },
) {
  const mode = worktreeSetupCardMode(
    props.snapshot,
    worktreeSetupHandedOff(props),
    props.chipCarried,
  );
  if (mode === "summary") return <WorktreeSetupSummaryRow {...props} />;
  return mode === "card" ? <WorktreeSetupHeaderCard {...props} /> : null;
}

function WorktreeSetupHeaderCard(
  props: WorktreeSetupCardProps & { readonly environmentId: EnvironmentId },
) {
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
        <SetupStages environmentId={props.environmentId} snapshot={snapshot} compact />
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
  environmentId,
  snapshot,
  compact = false,
}: {
  environmentId: EnvironmentId;
  snapshot: WorktreeSetupSnapshot;
  compact?: boolean;
}) {
  return snapshot.stages
    .filter((stage) => stage.id !== "agent")
    .map((stage) => (
      <View key={stage.id}>
        <StageRow
          environmentId={environmentId}
          stage={stage}
          scriptName={snapshot.setupScript?.name ?? null}
          setupEndedAt={snapshot.endedAt}
          compact={compact}
        />
        {stage.id === "setup-script" &&
        (stage.status === "running" ||
          stage.status === "failed" ||
          (!compact && stage.tail.length > 0)) ? (
          <OutputTail lines={stage.tail} failed={stage.status === "failed"} />
        ) : null}
      </View>
    ));
}

/** True once the agent has the turn; the turn's fold row then carries the setup instead of the card. */
export function worktreeSetupHandedOff(props: WorktreeSetupCardProps): boolean {
  return props.turnStarted && worktreeSetupAgentStarted(props.snapshot);
}

/** The card's state on the turn's fold row: setup still running, or a failure to look at. */
export function WorktreeSetupFoldChip(props: WorktreeSetupCardProps & SetupDetailsControl) {
  const gt = useGT();
  const scriptName = props.snapshot.setupScript?.name ?? gt`Setup script`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Background setup is still running: ${{ scriptName }}. Show setup progress.`}
      onPress={props.onOpenDetails}
      hitSlop={8}
      className="ml-2 min-w-0 max-w-[55%] flex-row items-center gap-1 rounded-full border border-border px-2 py-1 active:opacity-70"
    >
      <AppActivityIndicator
        size={Platform.OS === "android" ? 12 : "small"}
        colorClassName="accent-icon-muted"
        style={{
          width: 12,
          height: 12,
          transform: Platform.OS === "android" ? undefined : [{ scale: 0.65 }],
        }}
      />
      <Text numberOfLines={1} className="shrink text-2xs text-foreground-secondary">
        <T>Background setup</T>
      </Text>
    </Pressable>
  );
}

/**
 * Setup that ended after the agent took the turn, as one row under the prompt, like web's
 * collapsed summary. Tapping it opens the details.
 */
function WorktreeSetupSummaryRow(
  props: WorktreeSetupCardProps & SetupDetailsControl & { readonly environmentId: EnvironmentId },
) {
  const gt = useGT();
  const { snapshot } = props;
  const label =
    snapshot.phase === "failed"
      ? gt`Worktree setup failed`
      : snapshot.phase === "cancelled"
        ? gt`Worktree setup cancelled`
        : gt`Worktree ready, setup script failed`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label }}. Show setup details.`}
      onPress={props.onOpenDetails}
      className="mb-1 min-h-8 flex-row items-center px-1 active:opacity-70"
      style={{ columnGap: 8 }}
    >
      <View className="w-6 items-center">
        <SymbolView name="xmark" size={14} tintColorClassName="accent-danger-foreground" />
      </View>
      <Text numberOfLines={1} className="flex-1 text-sm text-danger-foreground">
        {label}
      </Text>
      <Elapsed
        environmentId={props.environmentId}
        startedAt={snapshot.startedAt}
        endedAt={snapshot.endedAt}
        live={false}
      />
      <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
    </Pressable>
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

export function WorktreePreparingHeader() {
  const gt = useGT();
  return (
    <View className="py-1">
      <View className="min-h-11 flex-row items-center border-b border-border px-1">
        <HeaderLabel label={gt`Setting up worktree…`} active />
      </View>
      <View className="pt-1 pb-2">
        {PREPARING_STAGES.map((stage) => (
          <StageRow
            key={stage.id}
            environmentId={null}
            stage={stage}
            scriptName={null}
            setupEndedAt={null}
            compact
          />
        ))}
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

export function WorktreeSetupDetails({
  environmentId,
  snapshot,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: WorktreeSetupSnapshot;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <Sheet title={gt`Worktree setup`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        bounces={false}
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: Math.max(20, insets.bottom),
        }}
      >
        {snapshot.stages
          .filter((stage) => stage.id !== "agent")
          .map((stage) => (
            <View key={stage.id}>
              <StageRow
                environmentId={environmentId}
                stage={stage}
                scriptName={snapshot.setupScript?.name ?? null}
                setupEndedAt={snapshot.endedAt}
              />
              {stage.id === "setup-script" &&
              (stage.status === "running" || stage.status === "failed" || stage.tail.length > 0) ? (
                <OutputTail lines={stage.tail} failed={stage.status === "failed"} />
              ) : null}
            </View>
          ))}
        {snapshot.phase === "failed" && snapshot.error ? (
          <Text selectable className="ml-8 mt-2 text-xs text-danger-foreground">
            {snapshot.error}
          </Text>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

function StageRow({
  environmentId,
  stage,
  scriptName,
  setupEndedAt,
  compact = false,
}: {
  /** Null on a placeholder row, whose stage has no start to time from. */
  environmentId: EnvironmentId | null;
  stage: WorktreeSetupStage;
  scriptName: string | null;
  setupEndedAt: string | null;
  compact?: boolean;
}) {
  const m = useMessages();
  const label =
    stage.id === "setup-script"
      ? (scriptName ?? worktreeSetupStageLabel(stage.id, m))
      : worktreeSetupStageLabel(stage.id, m);
  const detail =
    stage.status === "pending"
      ? null
      : stage.status === "skipped"
        ? (stage.detail ?? "skipped")
        : stage.id === "checkout" && stage.status === "running" && stage.percent !== null
          ? `${stage.percent}%`
          : stage.detail;
  return (
    <View
      accessibilityLabel={`${label}, ${stage.status}`}
      className={compact ? "min-h-8 flex-row items-center" : "min-h-11 flex-row items-center"}
      style={{ columnGap: 8, opacity: stage.status === "pending" ? 0.4 : 1 }}
    >
      <View className="w-6 items-center">
        {stage.status === "running" ? (
          <AppActivityIndicator
            size="small"
            colorClassName="accent-icon-muted"
            style={{ transform: [{ scale: 0.75 }] }}
          />
        ) : (
          <SymbolView
            name={icons[stage.status]}
            size={14}
            tintColorClassName={
              stage.status === "failed"
                ? "accent-danger-foreground"
                : stage.status === "warning"
                  ? "accent-warning-foreground"
                  : "accent-icon-muted"
            }
          />
        )}
      </View>
      {stage.status === "running" ? (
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
            stage.status === "failed"
              ? "flex-1 text-sm text-danger-foreground"
              : "flex-1 text-sm text-foreground-secondary"
          }
        >
          {label}
        </Text>
      )}
      {detail ? (
        <Text numberOfLines={1} className="max-w-[25%] shrink text-2xs text-foreground-secondary">
          {detail}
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
    </View>
  );
}

const OUTPUT_TAIL_SLOTS = [0, 1, 2, 3] as const;

function OutputTail({ lines, failed }: { lines: ReadonlyArray<string>; failed: boolean }) {
  const gt = useGT();
  return (
    <View
      accessibilityLabel={gt`Setup script output`}
      className={
        failed
          ? "mb-2 ml-8 rounded-md border border-danger-border bg-danger px-3 py-2"
          : "mb-2 ml-8 rounded-md border border-border bg-card-alt px-3 py-2"
      }
    >
      {OUTPUT_TAIL_SLOTS.map((slot) => (
        <Text
          key={slot}
          selectable={failed}
          numberOfLines={failed ? undefined : 1}
          className={
            failed
              ? "text-2xs leading-5 text-danger-foreground font-mono"
              : "text-2xs leading-5 text-foreground-secondary font-mono"
          }
        >
          {lines[lines.length - OUTPUT_TAIL_SLOTS.length + slot] || "\u00a0"}
        </Text>
      ))}
    </View>
  );
}
